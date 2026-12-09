#include <SPI.h>
#include <esp_now.h>
#include <WiFi.h>
#include <esp_wifi.h>
#include <esp_system.h>
#include <esp_task_wdt.h>
#include <esp_idf_version.h>
#include <Preferences.h>
#include <Wire.h>
#include <Adafruit_Sensor.h>
#include <Adafruit_BNO055.h>
#include <utility/imumaths.h>

// --- CENTRALIZED DWM3000 UWB DRIVER HEADER ---
#include "../../DWM3000.h"

// ==========================================
// ESP-NOW CONFIGURATION & TYPED PROTOCOL
// ==========================================
uint8_t shoreStationAddress[] = {0x10, 0x51, 0xDB, 0x5E, 0xE0, 0xDC};
esp_now_peer_info_t peerInfo;

enum MsgType : uint8_t {
    MSG_TELEMETRY      = 1, // Tag -> Shore Station
    MSG_CONTROL        = 2, // Shore Station -> Tag (NAV / ESTOP + 5Hz heartbeat)
    MSG_CONFIG_ANCHORS = 3, // Shore Station -> Tag (dynamic A1/A2/A3 in meters)
    MSG_COMMAND        = 4  // Shore Station -> Tag (soft reset, heading align, cal save)
};

enum TagAction : uint8_t {
    ACTION_SOFT_RESET_UWB = 1, // Reset DWM3000 + flush median filter (keeps compass intact)
    ACTION_ALIGN_HEADING  = 2, // Make current nose heading equal `param` deg (e.g., 0.0 = +Y)
    ACTION_SET_HDG_OFFSET = 3, // Set explicit headingOffset = `param` deg
    ACTION_SAVE_BNO_CAL   = 4, // Force-save current BNO055 calibration offsets to flash
    ACTION_CLEAR_BNO_CAL  = 5  // Erase saved BNO055 calibration offsets from flash
};

typedef struct __attribute__((packed)) {
    uint8_t msgType;        // MSG_TELEMETRY
    float currentX;
    float currentY;
    float currentHeading;
    bool isEStop;
    bool targetReached;
    uint8_t calSys;         // BNO055 system calibration (0-3)
    uint8_t calMag;         // BNO055 magnetometer calibration (0-3)
    float headingOffset;
} TelemetryPacket;

typedef struct __attribute__((packed)) {
    uint8_t msgType;        // MSG_CONTROL
    float targetX;
    float targetY;
    bool isEStop;
    uint32_t navSeq;        // Increments ONLY when operator sends a fresh NAV command
} ControlPacket;

typedef struct __attribute__((packed)) {
    uint8_t msgType;        // MSG_CONFIG_ANCHORS
    float a1x, a1y;         // Meters
    float a2x, a2y;         // Meters
    float a3x, a3y;         // Meters
} AnchorConfigPacket;

typedef struct __attribute__((packed)) {
    uint8_t msgType;        // MSG_COMMAND
    uint8_t action;         // TagAction
    uint32_t cmdSeq;        // Deduplication ID (safe when Shore Station retries)
    float param;
} CommandPacket;

// Thread-safe bridge between Core 0 (Wi-Fi callback) and Core 1 (loop)
portMUX_TYPE radioMux = portMUX_INITIALIZER_UNLOCKED;

volatile bool hasPendingControl = false;
ControlPacket pendingControl;

volatile bool hasPendingAnchors = false;
AnchorConfigPacket pendingAnchors;

volatile bool hasPendingCommand = false;
CommandPacket pendingCommand;

// ==========================================
// RUNTIME STATE & PERSISTENCE (NVS FLASH)
// ==========================================
Preferences prefs;

struct BoatState {
    float currentX = 0.0f;
    float currentY = 0.0f;
    float targetX  = 0.0f;
    float targetY  = 0.0f;
    bool isEStop   = true;
    float currentHeading = 0.0f;
};
BoatState boatData;

// Brownout / reboot safety & command deduplication
bool bootNavSeqLocked   = false;
uint32_t activeNavSeq   = 0;
uint32_t lastCmdSeq     = 0;
bool targetReached      = false;

// ==========================================
// COMPASS (BNO055) CONFIGURATION
// ==========================================
Adafruit_BNO055 bno = Adafruit_BNO055(55, 0x28, &Wire);
bool bnoPresent      = false;
bool bnoCalAutoSaved = false;
float raw_heading     = 0.0f;
float current_heading = 0.0f;
uint8_t bnoCalSys = 0, bnoCalGyro = 0, bnoCalAccel = 0, bnoCalMag = 0;

// Dynamic heading offset (compass frame -> UWB map frame), saved in NVS flash.
// With A1 at (0,0), A2 on -X, and A3 on +Y:
// Point the boat nose along +Y (A1 -> A3) and send ALIGN_HEADING with param = 0.0.
float headingOffset = 0.0f;

// ==========================================
// NAVIGATION, WATCHDOG & FAILSAFE CONFIG
// ==========================================
const float KILL_RADIUS = 0.5f;         // Stop when within 0.5 m of target (latched until next NAV)
const int   WDT_TIMEOUT_S = 8;          // Auto-reboot if I2C/SPI freezes > 8 seconds

unsigned long last_fix_ms = 0;
const unsigned long FIX_TIMEOUT_MS = 1500;

unsigned long last_radio_time = 0;
bool radioEverReceived = false;
const unsigned long RADIO_TIMEOUT_MS = 10000;

// ==========================================
// L298N DUAL MOTOR CONFIGURATION
// ==========================================
// Left Thruster (Channel A)
#define ENA_PIN 13
#define IN1_PIN 14
#define IN2_PIN 26

// Right Thruster (Channel B)
#define ENB_PIN 25
#define IN3_PIN 33
#define IN4_PIN 32

const int pwmFreq = 1000;
const int pwmResolution = 8;
const int BASE_CRUISE_SPEED = 220;      // 0-255 base forward speed

// Steering tuning
const float STEER_SIGN      = -1.0f;    // -1.0 swaps left/right steering
const int   SPIN_SPEED      = 200;      // 0-255 U-turn spin speed
const float UTURN_ENTER_DEG = 120.0f;   // Start spin-in-place above this error
const float UTURN_EXIT_DEG  = 50.0f;    // Exit spin-in-place below this error

// ==========================================
// DWM3000 UWB & DYNAMIC ANCHOR CONFIG
// ==========================================
#define RST_PIN 27
#define CHIP_SELECT_PIN 4

int deadCoordinateCount = 0;
const int DEAD_COORD_THRESHOLD = 30;    // 30 ticks at 5Hz = 6 seconds

#define NUM_ANCHORS 3
#define TAG_ID 10
#define FIRST_ANCHOR_ID 1

#define FILTER_SIZE 5
#define MIN_DISTANCE 1.0f
#define MAX_DISTANCE 5000.0f
#define MAX_ANCHOR_MISSES 3

// Default anchor coordinates in cm (overridden by saved NVS flash values if present)
// Matches A1=(0,0), A2=(-2.5m, 0), A3=(0, 3.0m)
float A1_x = 0.0f,    A1_y = 0.0f;
float A2_x = -250.0f, A2_y = 0.0f;
float A3_x = 0.0f,    A3_y = 300.0f;

struct AnchorData {
    int anchor_id;
    int t_roundA = 0;
    int t_replyA = 0;
    long long rx = 0;
    long long tx = 0;
    int clock_offset = 0;
    float distance = 0.0f;
    float distance_history[30] = {0};
    int history_index = 0;
    float filtered_distance = 0.0f;
    float signal_strength = 0.0f;
    float fp_signal_strength = 0.0f;
    int miss_count = 0;
    unsigned long last_valid_ms = 0;
};
AnchorData anchors[NUM_ANCHORS];

static int rx_status;
static int current_anchor_index = 0;
static int curr_stage = 0;
unsigned long tag_timeout = 0;

// ==========================================
// HARDWARE WATCHDOG
// ==========================================
void setupWatchdog() {
#if ESP_IDF_VERSION >= ESP_IDF_VERSION_VAL(5, 0, 0)
    esp_task_wdt_config_t wdt_config = {
        .timeout_ms = WDT_TIMEOUT_S * 1000,
        .idle_core_mask = 0,
        .trigger_panic = true
    };
    if (esp_task_wdt_reconfigure(&wdt_config) == ESP_ERR_INVALID_STATE) {
        esp_task_wdt_init(&wdt_config);
    }
#else
    esp_task_wdt_init(WDT_TIMEOUT_S, true);
#endif
    esp_task_wdt_add(NULL);
}

// ==========================================
// ESP-NOW CALLBACKS (CORE 0 - KEEP FAST!)
// ==========================================
void OnDataSent(const wifi_tx_info_t *tx_info, esp_now_send_status_t status) { }

void OnDataRecv(const esp_now_recv_info *info, const uint8_t *incomingData, int len) {
    if (len < 1) return;
    uint8_t msgType = incomingData[0];

    portENTER_CRITICAL(&radioMux);
    if (msgType == MSG_CONTROL && len == sizeof(ControlPacket)) {
        memcpy(&pendingControl, incomingData, sizeof(ControlPacket));
        hasPendingControl = true;
    }
    else if (msgType == MSG_CONFIG_ANCHORS && len == sizeof(AnchorConfigPacket)) {
        memcpy(&pendingAnchors, incomingData, sizeof(AnchorConfigPacket));
        hasPendingAnchors = true;
    }
    else if (msgType == MSG_COMMAND && len == sizeof(CommandPacket)) {
        memcpy(&pendingCommand, incomingData, sizeof(CommandPacket));
        hasPendingCommand = true;
    }
    portEXIT_CRITICAL(&radioMux);
}

// ==========================================
// NVS PERSISTENCE HELPERS
// ==========================================
void loadPersistedConfig() {
    prefs.begin("boat_cfg", true); // Read-only

    headingOffset = prefs.getFloat("hdg_off", 0.0f);
    A1_x = prefs.getFloat("a1x", A1_x);
    A1_y = prefs.getFloat("a1y", A1_y);
    A2_x = prefs.getFloat("a2x", A2_x);
    A2_y = prefs.getFloat("a2y", A2_y);
    A3_x = prefs.getFloat("a3x", A3_x);
    A3_y = prefs.getFloat("a3y", A3_y);

    prefs.end();

    Serial.printf("[CFG] Heading Offset = %.2f deg\n", headingOffset);
    Serial.printf("[CFG] Anchors (m): A1(%.2f,%.2f) A2(%.2f,%.2f) A3(%.2f,%.2f)\n",
        A1_x / 100.0f, A1_y / 100.0f,
        A2_x / 100.0f, A2_y / 100.0f,
        A3_x / 100.0f, A3_y / 100.0f);
}

void saveHeadingOffset(float offset) {
    headingOffset = fmod(fmod(offset, 360.0f) + 360.0f, 360.0f);
    prefs.begin("boat_cfg", false);
    prefs.putFloat("hdg_off", headingOffset);
    prefs.end();
    Serial.printf("[CFG] Saved Heading Offset = %.2f deg\n", headingOffset);
}

bool saveAnchorCoordsMeters(float a1x_m, float a1y_m, float a2x_m, float a2y_m, float a3x_m, float a3y_m) {
    if (!isfinite(a1x_m) || !isfinite(a1y_m) ||
        !isfinite(a2x_m) || !isfinite(a2y_m) ||
        !isfinite(a3x_m) || !isfinite(a3y_m)) {
        Serial.println("[WARN] Rejected non-finite anchor config.");
        return false;
    }

    // Reject collinear anchors (zero triangle area -> division by zero in trilateration)
    float area2 = fabs((a2x_m - a1x_m) * (a3y_m - a1y_m) - (a2y_m - a1y_m) * (a3x_m - a1x_m));
    if (area2 < 0.05f) {
        Serial.println("[WARN] Rejected collinear anchor config.");
        return false;
    }

    A1_x = a1x_m * 100.0f; A1_y = a1y_m * 100.0f;
    A2_x = a2x_m * 100.0f; A2_y = a2y_m * 100.0f;
    A3_x = a3x_m * 100.0f; A3_y = a3y_m * 100.0f;

    prefs.begin("boat_cfg", false);
    prefs.putFloat("a1x", A1_x); prefs.putFloat("a1y", A1_y);
    prefs.putFloat("a2x", A2_x); prefs.putFloat("a2y", A2_y);
    prefs.putFloat("a3x", A3_x); prefs.putFloat("a3y", A3_y);
    prefs.end();

    Serial.printf("[CFG] Saved Anchors (m): A1(%.2f,%.2f) A2(%.2f,%.2f) A3(%.2f,%.2f)\n",
        a1x_m, a1y_m, a2x_m, a2y_m, a3x_m, a3y_m);
    return true;
}

void loadBNOCalibration() {
    if (!bnoPresent) return;

    prefs.begin("boat_cfg", true);
    adafruit_bno055_offsets_t savedCal;
    bool loaded = false;
    if (prefs.getBytesLength("bno_cal") == sizeof(savedCal)) {
        prefs.getBytes("bno_cal", &savedCal, sizeof(savedCal));
        bno.setSensorOffsets(savedCal);
        loaded = true;
    }
    prefs.end();

    if (loaded) {
        Serial.println("[INFO] Restored BNO055 calibration profile from flash.");
    } else {
        Serial.println("[INFO] No saved BNO055 calibration yet (move boat in figure-8 to calibrate).");
    }
}

void saveBNOCalibration() {
    if (!bnoPresent) return;

    adafruit_bno055_offsets_t calData;
    if (bno.getSensorOffsets(calData)) {
        prefs.begin("boat_cfg", false);
        prefs.putBytes("bno_cal", &calData, sizeof(calData));
        prefs.end();
        bnoCalAutoSaved = true;
        Serial.println("[CFG] Saved BNO055 calibration profile to flash.");
    } else {
        Serial.println("[WARN] BNO055 not calibrated enough to save offsets yet.");
    }
}

void clearBNOCalibration() {
    prefs.begin("boat_cfg", false);
    prefs.remove("bno_cal");
    prefs.end();
    bnoCalAutoSaved = false;
    Serial.println("[CFG] Cleared saved BNO055 calibration from flash.");
}

// ==========================================
// ANCHOR & MEDIAN FILTER MANAGEMENT
// ==========================================
void clearAnchorHistory(AnchorData &data) {
    data.distance = 0.0f;
    data.filtered_distance = 0.0f;
    data.history_index = 0;
    data.miss_count = 0;
    data.last_valid_ms = 0;
    for (int i = 0; i < 30; i++) {
        data.distance_history[i] = 0.0f;
    }
}

void clearAllAnchorHistory() {
    for (int i = 0; i < NUM_ANCHORS; i++) {
        clearAnchorHistory(anchors[i]);
    }
    last_fix_ms = 0;
}

void initializeAnchors() {
    for (int i = 0; i < NUM_ANCHORS; i++) {
        anchors[i].anchor_id = FIRST_ANCHOR_ID + i;
        clearAnchorHistory(anchors[i]);
    }
}

AnchorData *getCurrentAnchor() {
    return &anchors[current_anchor_index];
}

int getCurrentAnchorId() {
    return anchors[current_anchor_index].anchor_id;
}

void switchToNextAnchor() {
    current_anchor_index = (current_anchor_index + 1) % NUM_ANCHORS;
}

bool allAnchorsHaveValidData() {
    unsigned long now = millis();
    for (int i = 0; i < NUM_ANCHORS; i++) {
        if (anchors[i].filtered_distance <= 0.0f ||
            anchors[i].last_valid_ms == 0 ||
            (now - anchors[i].last_valid_ms > FIX_TIMEOUT_MS)) {
            return false;
        }
    }
    return true;
}

bool isValidDistance(float distance) {
    return (distance >= MIN_DISTANCE && distance <= MAX_DISTANCE);
}

float calculateMedian(float arr[], int size) {
    float temp[FILTER_SIZE];
    for (int i = 0; i < size; i++) temp[i] = arr[i];
    for (int i = 0; i < size - 1; i++) {
        for (int j = i + 1; j < size; j++) {
            if (temp[j] < temp[i]) {
                float t = temp[i]; temp[i] = temp[j]; temp[j] = t;
            }
        }
    }
    if (size % 2 == 0) return (temp[size / 2 - 1] + temp[size / 2]) / 2.0f;
    else return temp[size / 2];
}

void updateFilteredDistance(AnchorData &data) {
    data.distance_history[data.history_index] = data.distance;
    data.history_index = (data.history_index + 1) % FILTER_SIZE;

    float valid_distances[FILTER_SIZE];
    int valid_count = 0;
    for (int i = 0; i < FILTER_SIZE; i++) {
        if (isValidDistance(data.distance_history[i])) {
            valid_distances[valid_count++] = data.distance_history[i];
        }
    }
    if (valid_count > 0)
        data.filtered_distance = calculateMedian(valid_distances, valid_count);
    else
        data.filtered_distance = 0.0f;
}

void calculatePosition(float d1, float d2, float d3) {
    float A = 2.0f * A2_x - 2.0f * A1_x;
    float B = 2.0f * A2_y - 2.0f * A1_y;
    float C = (d1 * d1) - (d2 * d2) - (A1_x * A1_x) + (A2_x * A2_x) - (A1_y * A1_y) + (A2_y * A2_y);
    float D = 2.0f * A3_x - 2.0f * A2_x;
    float E = 2.0f * A3_y - 2.0f * A2_y;
    float F = (d2 * d2) - (d3 * d3) - (A2_x * A2_x) + (A3_x * A3_x) - (A2_y * A2_y) + (A3_y * A3_y);

    float denominator = (E * A - B * D);
    if (fabs(denominator) < 0.01f) return;

    float x = (C * E - F * B) / denominator;
    float y = (C * D - A * F) / (B * D - A * E);

    if (!isfinite(x) || !isfinite(y)) return;

    boatData.currentX = x / 100.0f;
    boatData.currentY = y / 100.0f;
    last_fix_ms = millis();
}

// ==========================================
// UWB INITIALIZATION & SOFT RECOVERY
// ==========================================
void initUWB() {
    Serial.println("[INFO] Initializing DWM3000evb...");
    esp_task_wdt_reset();

    DWM3000.begin();
    DWM3000.hardReset();
    delay(200);
    esp_task_wdt_reset();

    if (!DWM3000.checkSPI()) {
        Serial.println("[ERROR] Could not establish SPI Connection to DWM3000!");
        return;
    }

    int timeout_attempts = 0;
    while (!DWM3000.checkForIDLE() && timeout_attempts < 10) {
        esp_task_wdt_reset();
        delay(100);
        timeout_attempts++;
    }

    DWM3000.softReset();
    delay(200);
    esp_task_wdt_reset();

    timeout_attempts = 0;
    while (!DWM3000.checkForIDLE() && timeout_attempts < 10) {
        esp_task_wdt_reset();
        delay(100);
        timeout_attempts++;
    }

    DWM3000.init();
    DWM3000.setupGPIO();
    DWM3000.setTXAntennaDelay(ANTENNA_DELAY);
    DWM3000.setSenderID(TAG_ID);

    DWM3000.configureAsTX();
    DWM3000.clearSystemStatus();
    Serial.println("[INFO] UWB Configured.");
}

// Resets DWM3000 + flushes stale median history WITHOUT rebooting ESP32 or BNO055
void recoverUWB(const char *reason) {
    Serial.printf("[UWB RESET] %s — resetting DWM3000 & clearing filter history...\n", reason);
    esp_task_wdt_reset();

    pinMode(RST_PIN, OUTPUT);
    digitalWrite(RST_PIN, LOW);
    delay(10);
    digitalWrite(RST_PIN, HIGH);
    delay(50);

    initUWB();
    clearAllAnchorHistory();

    curr_stage = 0;
    current_anchor_index = 0;
    deadCoordinateCount = 0;
    Serial.println("[UWB RESET] Complete. Compass untouched, resuming telemetry.");
}

// ==========================================
// DIFFERENTIAL THRUSTER MOTOR CONTROLLER
// ==========================================
void setDifferentialMotors(int speedLeft, int speedRight) {
    speedLeft  = constrain(speedLeft, -255, 255);
    speedRight = constrain(speedRight, -255, 255);

    // Left Motor Control (Inverted)
    if (speedLeft > 0) {
        digitalWrite(IN1_PIN, LOW);
        digitalWrite(IN2_PIN, HIGH);
        ledcWrite(ENA_PIN, speedLeft);
    } else if (speedLeft < 0) {
        digitalWrite(IN1_PIN, HIGH);
        digitalWrite(IN2_PIN, LOW);
        ledcWrite(ENA_PIN, abs(speedLeft));
    } else {
        digitalWrite(IN1_PIN, LOW);
        digitalWrite(IN2_PIN, LOW);
        ledcWrite(ENA_PIN, 0);
    }

    // Right Motor Control (Inverted)
    if (speedRight > 0) {
        digitalWrite(IN3_PIN, LOW);
        digitalWrite(IN4_PIN, HIGH);
        ledcWrite(ENB_PIN, speedRight);
    } else if (speedRight < 0) {
        digitalWrite(IN3_PIN, HIGH);
        digitalWrite(IN4_PIN, LOW);
        ledcWrite(ENB_PIN, abs(speedRight));
    } else {
        digitalWrite(IN3_PIN, LOW);
        digitalWrite(IN4_PIN, LOW);
        ledcWrite(ENB_PIN, 0);
    }
}

void stopMotors() {
    setDifferentialMotors(0, 0);
}

// ==========================================
// PROCESS PENDING ESP-NOW MESSAGES (CORE 1)
// ==========================================
void processIncomingRadio() {
    bool gotControl = false, gotAnchors = false, gotCommand = false;
    ControlPacket ctrl;
    AnchorConfigPacket anc;
    CommandPacket cmd;

    portENTER_CRITICAL(&radioMux);
    if (hasPendingControl) {
        ctrl = pendingControl;
        hasPendingControl = false;
        gotControl = true;
    }
    if (hasPendingAnchors) {
        anc = pendingAnchors;
        hasPendingAnchors = false;
        gotAnchors = true;
    }
    if (hasPendingCommand) {
        cmd = pendingCommand;
        hasPendingCommand = false;
        gotCommand = true;
    }
    portEXIT_CRITICAL(&radioMux);

    if (gotControl) {
        last_radio_time = millis();
        radioEverReceived = true;

        if (!bootNavSeqLocked) {
            // First packet after power-on or brownout reboot:
            // Lock onto the current navSeq and stay in E-STOP until a FRESH NAV arrives.
            bootNavSeqLocked = true;
            activeNavSeq = ctrl.navSeq;
            boatData.isEStop = true;
            if (!ctrl.isEStop) {
                Serial.println("[SAFETY] Ignored stale NAV heartbeat after reboot. Send a new NAV command to drive.");
            }
        }
        else if (ctrl.isEStop) {
            // E-Stop always wins immediately (and syncs navSeq if Shore Station rebooted)
            boatData.isEStop = true;
            activeNavSeq = ctrl.navSeq;
        }
        else if (ctrl.navSeq != activeNavSeq) {
            // Fresh NAV command from operator!
            activeNavSeq     = ctrl.navSeq;
            boatData.targetX = ctrl.targetX;
            boatData.targetY = ctrl.targetY;
            boatData.isEStop = false;
            targetReached    = false; // Release arrival latch for new waypoint
            Serial.printf("[RX NAV #%lu] tgt=(%.2f, %.2f)\n",
                (unsigned long)ctrl.navSeq, ctrl.targetX, ctrl.targetY);
        }
    }

    if (gotAnchors) {
        last_radio_time = millis();
        if (saveAnchorCoordsMeters(anc.a1x, anc.a1y, anc.a2x, anc.a2y, anc.a3x, anc.a3y)) {
            clearAllAnchorHistory();
        }
    }

    if (gotCommand) {
        last_radio_time = millis();
        if (cmd.cmdSeq != 0 && cmd.cmdSeq == lastCmdSeq) {
            return; // Ignore duplicate retry
        }
        lastCmdSeq = cmd.cmdSeq;

        switch (cmd.action) {
        case ACTION_SOFT_RESET_UWB:
            recoverUWB("Remote GUI/Serial Soft Reset");
            break;

        case ACTION_ALIGN_HEADING:
            // Align current raw compass reading so boat nose equals `cmd.param` (default 0.0 = +Y)
            saveHeadingOffset(cmd.param - raw_heading);
            break;

        case ACTION_SET_HDG_OFFSET:
            saveHeadingOffset(cmd.param);
            break;

        case ACTION_SAVE_BNO_CAL:
            saveBNOCalibration();
            break;

        case ACTION_CLEAR_BNO_CAL:
            clearBNOCalibration();
            break;

        default:
            Serial.printf("[WARN] Unknown command action: %u\n", cmd.action);
            break;
        }
    }
}

// ==========================================
// SETUP
// ==========================================
void setup() {
    Serial.begin(115200);
    // Reset reasons: 1=power-on 2=EN/ext 3=software 4=panic 5/6/7=watchdog 9=BROWNOUT
    Serial.printf("[BOOT] reset reason = %d\n", (int)esp_reset_reason());

    // Motors OFF first before anything else
    pinMode(IN1_PIN, OUTPUT);
    pinMode(IN2_PIN, OUTPUT);
    ledcAttach(ENA_PIN, pwmFreq, pwmResolution);

    pinMode(IN3_PIN, OUTPUT);
    pinMode(IN4_PIN, OUTPUT);
    ledcAttach(ENB_PIN, pwmFreq, pwmResolution);
    stopMotors();

    setupWatchdog();
    loadPersistedConfig();

    // BNO055 Compass Initialization with I2C timeout (prevents motor-noise lockup)
    Wire.begin();
    Wire.setClock(50000);
    Wire.setTimeOut(50);

    if (!bno.begin()) {
        bnoPresent = false;
        Serial.println("[WARNING] No BNO055 detected!");
    } else {
        bnoPresent = true;
        loadBNOCalibration();        // Restore saved calibration before enabling ext crystal
        bno.setExtCrystalUse(true);
        Serial.println("[INFO] BNO055 Compass Initialized.");
    }

    initializeAnchors();

    // Wi-Fi Setup (ESP-NOW Long Range Mode + Max TX Power)
    WiFi.mode(WIFI_STA);
    esp_wifi_set_protocol(WIFI_IF_STA, WIFI_PROTOCOL_LR);
    esp_wifi_set_max_tx_power(84); // 20 dBm max TX power
    esp_wifi_set_promiscuous(true);
    esp_wifi_set_channel(8, WIFI_SECOND_CHAN_NONE);
    esp_wifi_set_promiscuous(false);

    if (esp_now_init() != ESP_OK) {
        Serial.println("[ERROR] Failed to start ESP-NOW! Rebooting...");
        delay(1000);
        ESP.restart();
    }

    esp_now_register_send_cb(OnDataSent);
    esp_now_register_recv_cb(OnDataRecv);

    memcpy(peerInfo.peer_addr, shoreStationAddress, 6);
    peerInfo.channel = 8;
    peerInfo.encrypt = false;
    if (esp_now_add_peer(&peerInfo) != ESP_OK) {
        Serial.println("[ERROR] Failed to link to Shore Station! Rebooting...");
        delay(1000);
        ESP.restart();
    }
    Serial.println("[INFO] ESP-NOW LR Transmitter Ready on Channel 8.");

    initUWB();

    boatData.isEStop = true;
    Serial.println("[INFO] Pontoon Differential Tag Ready.");
}

// ==========================================
// MAIN LOOP
// ==========================================
void loop() {
    esp_task_wdt_reset();
    processIncomingRadio();

    AnchorData *currentAnchor = getCurrentAnchor();
    int currentAnchorId = getCurrentAnchorId();

    // UWB per-anchor timeout
    if (curr_stage != 0 && (millis() - tag_timeout > 150)) {
        currentAnchor->miss_count++;
        if (currentAnchor->miss_count >= MAX_ANCHOR_MISSES) {
            clearAnchorHistory(*currentAnchor); // Flush stale readings on dropout
        }
        DWM3000.clearSystemStatus();
        curr_stage = 0;
        switchToNextAnchor();
        return;
    }

    switch (curr_stage) {
    case 0:
        currentAnchor->t_roundA = 0;
        currentAnchor->t_replyA = 0;

        DWM3000.setDestinationID(currentAnchorId);
        DWM3000.ds_sendFrame(1);
        currentAnchor->tx = DWM3000.readTXTimestamp();
        tag_timeout = millis();
        curr_stage = 1;
        break;

    case 1:
        if ((rx_status = DWM3000.receivedFrameSucc())) {
            DWM3000.clearSystemStatus();
            if (rx_status == 1) {
                if (DWM3000.ds_isErrorFrame()) {
                    curr_stage = 0;
                    switchToNextAnchor();
                }
                else if (DWM3000.getSenderID() != currentAnchorId) {
                    // Reject stray reply from a different anchor
                    curr_stage = 0;
                    switchToNextAnchor();
                }
                else if (DWM3000.ds_getStage() != 2) {
                    DWM3000.ds_sendErrorFrame();
                    curr_stage = 0;
                    switchToNextAnchor();
                }
                else {
                    curr_stage = 2;
                }
            } else {
                curr_stage = 0;
                switchToNextAnchor();
            }
        }
        break;

    case 2:
        currentAnchor->rx = DWM3000.readRXTimestamp();
        DWM3000.ds_sendFrame(3);
        currentAnchor->t_roundA = currentAnchor->rx - currentAnchor->tx;
        currentAnchor->tx = DWM3000.readTXTimestamp();
        currentAnchor->t_replyA = currentAnchor->tx - currentAnchor->rx;
        curr_stage = 3;
        break;

    case 3:
        if ((rx_status = DWM3000.receivedFrameSucc())) {
            DWM3000.clearSystemStatus();
            if (rx_status == 1) {
                int rxSender = DWM3000.getSenderID();
                if (DWM3000.ds_isErrorFrame()) {
                    curr_stage = 0;
                    switchToNextAnchor();
                }
                else if (rxSender != 0 && rxSender != currentAnchorId) {
                    // Reject late RTInfo frame from a different anchor
                    curr_stage = 0;
                    switchToNextAnchor();
                }
                else {
                    currentAnchor->clock_offset = DWM3000.getRawClockOffset();
                    curr_stage = 4;
                }
            } else {
                curr_stage = 0;
                switchToNextAnchor();
            }
        }
        break;

    case 4: {
        int ranging_time = DWM3000.ds_processRTInfo(
            currentAnchor->t_roundA,
            currentAnchor->t_replyA,
            DWM3000.read(0x12, 0x04),
            DWM3000.read(0x12, 0x08),
            currentAnchor->clock_offset);

        currentAnchor->distance = DWM3000.convertToCM(ranging_time);
        currentAnchor->signal_strength = DWM3000.getSignalStrength();
        currentAnchor->fp_signal_strength = DWM3000.getFirstPathSignalStrength();

        if (isValidDistance(currentAnchor->distance)) {
            currentAnchor->miss_count = 0;
            currentAnchor->last_valid_ms = millis();
            updateFilteredDistance(*currentAnchor);
        }

        if (allAnchorsHaveValidData()) {
            calculatePosition(
                anchors[0].filtered_distance,
                anchors[1].filtered_distance,
                anchors[2].filtered_distance);
        }

        switchToNextAnchor();
        curr_stage = 0;
        break;
    }

    default:
        curr_stage = 0;
        break;
    }

    // ==========================================
    // 5Hz NON-BLOCKING STEERING & TELEMETRY LOOP
    // ==========================================
    static unsigned long last_pid_run = 0;
    if (millis() - last_pid_run > 200) {
        last_pid_run = millis();

        // UWB Watchdog Check
        bool hasFix = (last_fix_ms != 0) && (millis() - last_fix_ms < FIX_TIMEOUT_MS);
        if (!hasFix) {
            deadCoordinateCount++;
            if (deadCoordinateCount >= DEAD_COORD_THRESHOLD) {
                recoverUWB("6s No-Fix Watchdog");
            }
        } else {
            deadCoordinateCount = 0;
        }

        // Read BNO055 Heading + Calibration Status
        static float last_good_heading = 0.0f;
        static bool uTurning = false;
        static int  uTurnDir = 1;

        if (bnoPresent) {
            sensors_event_t event;
            bool success = bno.getEvent(&event);
            bno.getCalibration(&bnoCalSys, &bnoCalGyro, &bnoCalAccel, &bnoCalMag);

            if (success && !isnan(event.orientation.x)) {
                raw_heading = event.orientation.x;
                current_heading = fmod(raw_heading + headingOffset + 360.0f, 360.0f);
                last_good_heading = current_heading;
            } else {
                current_heading = last_good_heading;
            }

            // Auto-save calibration profile to flash once fully locked
            if (!bnoCalAutoSaved && bnoCalSys == 3 && bnoCalMag == 3 && bnoCalGyro == 3) {
                saveBNOCalibration();
            }
        }

        boatData.currentHeading = current_heading;

        // Distance to target + arrival latch
        float dx = boatData.targetX - boatData.currentX;
        float dy = boatData.targetY - boatData.currentY;
        float distToTarget = sqrtf((dx * dx) + (dy * dy));

        if (!boatData.isEStop && hasFix && distToTarget < KILL_RADIUS) {
            targetReached = true;
        }

        bool radioLost = !radioEverReceived || (millis() - last_radio_time > RADIO_TIMEOUT_MS);

        if (boatData.isEStop || radioLost || !hasFix || targetReached) {
            stopMotors();
            uTurning = false;
            Serial.printf("STOP estop=%d radioLost=%d noFix=%d arrived=%d dist=%.2f cal=%u/%u d=(%.0f,%.0f,%.0f)\n",
                boatData.isEStop, radioLost, !hasFix, targetReached, distToTarget,
                bnoCalSys, bnoCalMag,
                anchors[0].filtered_distance, anchors[1].filtered_distance, anchors[2].filtered_distance);
        } else {
            // Heading error calculation (0 deg = +Y, 90 deg = +X)
            float desired_heading = atan2f(dx, dy) * 180.0f / PI;
            if (desired_heading < 0.0f) desired_heading += 360.0f;

            float error = desired_heading - current_heading;
            if (error > 180.0f)  error -= 360.0f;
            if (error < -180.0f) error += 360.0f;
            error *= STEER_SIGN;

            int leftThrottle  = BASE_CRUISE_SPEED;
            int rightThrottle = BASE_CRUISE_SPEED;

            if (!uTurning && fabsf(error) > UTURN_ENTER_DEG) {
                uTurning = true;
                uTurnDir = (error > 0.0f) ? 1 : -1;
            } else if (uTurning && fabsf(error) < UTURN_EXIT_DEG) {
                uTurning = false;
            }

            if (uTurning) {
                leftThrottle  =  uTurnDir * SPIN_SPEED;
                rightThrottle = -uTurnDir * SPIN_SPEED;
            } else if (error > 25.0f) {
                leftThrottle  = BASE_CRUISE_SPEED;
                rightThrottle = 0;
            } else if (error > 5.0f) {
                leftThrottle  = BASE_CRUISE_SPEED;
                rightThrottle = BASE_CRUISE_SPEED / 2;
            } else if (error < -25.0f) {
                leftThrottle  = 0;
                rightThrottle = BASE_CRUISE_SPEED;
            } else if (error < -5.0f) {
                leftThrottle  = BASE_CRUISE_SPEED / 2;
                rightThrottle = BASE_CRUISE_SPEED;
            }

            setDifferentialMotors(leftThrottle, rightThrottle);

            Serial.printf("pos=(%.2f,%.2f) tgt=(%.2f,%.2f) des=%.1f hdg=%.1f err=%.1f L=%d R=%d uturn=%d\n",
                boatData.currentX, boatData.currentY, boatData.targetX, boatData.targetY,
                desired_heading, current_heading, error, leftThrottle, rightThrottle, uTurning);
        }

        // Transmit typed TelemetryPacket to Shore Station via ESP-NOW
        TelemetryPacket tx;
        tx.msgType        = MSG_TELEMETRY;
        tx.currentX       = hasFix ? boatData.currentX : NAN;
        tx.currentY       = hasFix ? boatData.currentY : NAN;
        tx.currentHeading = boatData.currentHeading;
        tx.isEStop        = boatData.isEStop;
        tx.targetReached  = targetReached;
        tx.calSys         = bnoCalSys;
        tx.calMag         = bnoCalMag;
        tx.headingOffset  = headingOffset;

        esp_now_send(shoreStationAddress, (uint8_t *)&tx, sizeof(tx));
    }

    delay(1);
}