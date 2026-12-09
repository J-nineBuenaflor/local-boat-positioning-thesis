#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <math.h>

// ==========================================
// BOAT TAG MAC ADDRESS & TYPED PROTOCOL
// ==========================================
uint8_t boatTagAddress[] = {0x00, 0x70, 0x07, 0x7E, 0x62, 0x68};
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
    uint32_t cmdSeq;        // Deduplication ID
    float param;
} CommandPacket;

// ==========================================
// THREAD-SAFE RADIO BRIDGE (CORE 0 -> CORE 1)
// ==========================================
portMUX_TYPE radioMux = portMUX_INITIALIZER_UNLOCKED;

volatile bool hasPendingTelemetry = false;
TelemetryPacket pendingTelemetry;
volatile bool sendWarnFlag = false;

// ==========================================
// OUTBOUND CONTROL & NON-BLOCKING RETRY STATE
// ==========================================
ControlPacket controlPkt = { MSG_CONTROL, 0.0f, 0.0f, true, 0 };
AnchorConfigPacket anchorPkt = { MSG_CONFIG_ANCHORS, 0.0f, 0.0f, -2.5f, 0.0f, 0.0f, 3.0f };
CommandPacket cmdPkt = { MSG_COMMAND, 0, 0, 0.0f };

uint32_t nextCmdSeq = 1;

int anchorRetriesLeft = 0;
unsigned long lastAnchorSendMs = 0;

int cmdRetriesLeft = 0;
unsigned long lastCmdSendMs = 0;

const unsigned long RETRY_INTERVAL_MS = 60;

// ==========================================
// ANTI-JITTER EMA FILTER (CORE 1 ONLY)
// ==========================================
float safeX = 0.0f;
float safeY = 0.0f;
float safeHeading = 0.0f;
bool first_reading = true;
const float SMOOTHING_FACTOR = 0.15f; // Lower = smoother, slower to react

// Non-blocking serial line buffer
char serialBuf[128];
size_t serialIdx = 0;

// ==========================================
// ESP-NOW CALLBACKS (CORE 0 - KEEP FAST!)
// ==========================================
void OnDataSent(const esp_now_send_info_t *info, esp_now_send_status_t status) {
    if (status != ESP_NOW_SEND_SUCCESS) {
        sendWarnFlag = true;
    }
}

void OnDataRecv(const esp_now_recv_info *info, const uint8_t *incomingData, int len) {
    if (len != sizeof(TelemetryPacket) || incomingData[0] != MSG_TELEMETRY) {
        return;
    }

    portENTER_CRITICAL(&radioMux);
    memcpy(&pendingTelemetry, incomingData, sizeof(TelemetryPacket));
    hasPendingTelemetry = true;
    portEXIT_CRITICAL(&radioMux);
}

// ==========================================
// NON-BLOCKING COMMAND SEND HELPERS
// ==========================================
void sendControlNow() {
    esp_now_send(boatTagAddress, (uint8_t *)&controlPkt, sizeof(controlPkt));
}

void queueCommand(TagAction action, float param = 0.0f) {
    cmdPkt.msgType = MSG_COMMAND;
    cmdPkt.action  = action;
    cmdPkt.cmdSeq  = nextCmdSeq++;
    cmdPkt.param   = param;

    esp_now_send(boatTagAddress, (uint8_t *)&cmdPkt, sizeof(cmdPkt));
    cmdRetriesLeft = 2; // 3 total transmissions spaced 60ms apart (deduped by cmdSeq)
    lastCmdSendMs = millis();
}

void queueAnchorConfig(float a1x, float a1y, float a2x, float a2y, float a3x, float a3y) {
    anchorPkt.msgType = MSG_CONFIG_ANCHORS;
    anchorPkt.a1x = a1x; anchorPkt.a1y = a1y;
    anchorPkt.a2x = a2x; anchorPkt.a2y = a2y;
    anchorPkt.a3x = a3x; anchorPkt.a3y = a3y;

    first_reading = true; // Flush local EMA filter for new coordinate frame
    esp_now_send(boatTagAddress, (uint8_t *)&anchorPkt, sizeof(anchorPkt));
    anchorRetriesLeft = 2;
    lastAnchorSendMs = millis();
}

// ==========================================
// SERIAL COMMAND PARSER (NON-BLOCKING)
// ==========================================
void handleSerialCommand(String command) {
    command.trim();
    if (command.length() == 0) return;

    if (command == "ESTOP") {
        controlPkt.isEStop = true;
        sendControlNow();
        Serial.println("[ACK] E-STOP RECEIVED! Broadcasting to Boat...");
    }
    else if (command.startsWith("NAV:")) {
        String dataParams = command.substring(4);
        int commaIndex = dataParams.indexOf(',');

        if (commaIndex > 0) {
            float targetX = dataParams.substring(0, commaIndex).toFloat();
            float targetY = dataParams.substring(commaIndex + 1).toFloat();

            if (!isfinite(targetX) || !isfinite(targetY)) {
                Serial.println("[ERROR] Non-finite NAV coordinates.");
                return;
            }

            controlPkt.targetX = targetX;
            controlPkt.targetY = targetY;
            controlPkt.isEStop = false;
            controlPkt.navSeq++; // Fresh operator NAV command
            sendControlNow();

            Serial.printf("[ACK] NAV #%lu RECEIVED! Target -> X: %.2f, Y: %.2f\n",
                (unsigned long)controlPkt.navSeq, targetX, targetY);
        } else {
            Serial.println("[ERROR] Invalid NAV format. Expected NAV:X,Y");
        }
    }
    else if (command.startsWith("CMD,")) {
        int firstComma  = command.indexOf(',');
        int secondComma = command.indexOf(',', firstComma + 1);
        int thirdComma  = command.indexOf(',', secondComma + 1);

        if (firstComma > 0 && secondComma > 0 && thirdComma > 0) {
            float tx = command.substring(firstComma + 1, secondComma).toFloat();
            float ty = command.substring(secondComma + 1, thirdComma).toFloat();
            bool eStopCmd = (command.substring(thirdComma + 1).toInt() == 1);

            controlPkt.targetX = tx;
            controlPkt.targetY = ty;
            controlPkt.isEStop = eStopCmd;
            if (!eStopCmd) {
                controlPkt.navSeq++;
            }
            sendControlNow();
            Serial.println("[ACK] CMD RECEIVED (Legacy Format)!");
        }
    }
    else if (command == "RESET_UWB") {
        first_reading = true; // Reset local EMA filter too
        queueCommand(ACTION_SOFT_RESET_UWB, 0.0f);
        Serial.println("[ACK] RESET_UWB sent (DWM3000 + filter reset, compass untouched).");
    }
    else if (command == "ALIGN_HDG" || command.startsWith("ALIGN_HDG:")) {
        float desiredDeg = 0.0f; // Default: boat nose points along +Y (0 deg)
        if (command.startsWith("ALIGN_HDG:")) {
            desiredDeg = command.substring(10).toFloat();
        }
        queueCommand(ACTION_ALIGN_HEADING, desiredDeg);
        Serial.printf("[ACK] ALIGN_HDG sent -> current nose = %.1f deg\n", desiredDeg);
    }
    else if (command.startsWith("HDG_OFFSET:")) {
        float offsetDeg = command.substring(11).toFloat();
        queueCommand(ACTION_SET_HDG_OFFSET, offsetDeg);
        Serial.printf("[ACK] HDG_OFFSET sent -> offset = %.1f deg\n", offsetDeg);
    }
    else if (command == "SAVE_CAL") {
        queueCommand(ACTION_SAVE_BNO_CAL, 0.0f);
        Serial.println("[ACK] SAVE_CAL sent to Boat Tag.");
    }
    else if (command == "CLEAR_CAL") {
        queueCommand(ACTION_CLEAR_BNO_CAL, 0.0f);
        Serial.println("[ACK] CLEAR_CAL sent to Boat Tag.");
    }
    else if (command.startsWith("ANCHORS:")) {
        String params = command.substring(8);
        float a1x, a1y, a2x, a2y, a3x, a3y;
        int parsed = sscanf(params.c_str(), "%f,%f,%f,%f,%f,%f",
                            &a1x, &a1y, &a2x, &a2y, &a3x, &a3y);
        if (parsed == 6 &&
            isfinite(a1x) && isfinite(a1y) &&
            isfinite(a2x) && isfinite(a2y) &&
            isfinite(a3x) && isfinite(a3y)) {
            queueAnchorConfig(a1x, a1y, a2x, a2y, a3x, a3y);
            Serial.printf("[ACK] ANCHORS sent (m): A1(%.2f,%.2f) A2(%.2f,%.2f) A3(%.2f,%.2f)\n",
                a1x, a1y, a2x, a2y, a3x, a3y);
        } else {
            Serial.println("[ERROR] Invalid ANCHORS format. Expected ANCHORS:a1x,a1y,a2x,a2y,a3x,a3y");
        }
    }
    else {
        Serial.printf("[WARN] Unknown command: %s\n", command.c_str());
    }
}

void pollSerialNonBlocking() {
    while (Serial.available() > 0) {
        char c = (char)Serial.read();
        if (c == '\n' || c == '\r') {
            if (serialIdx > 0) {
                serialBuf[serialIdx] = '\0';
                handleSerialCommand(String(serialBuf));
                serialIdx = 0;
            }
        } else if (serialIdx < sizeof(serialBuf) - 1) {
            serialBuf[serialIdx++] = c;
        } else {
            // Line overflow protection: discard malformed oversized line
            serialIdx = 0;
        }
    }
}

// ==========================================
// SETUP
// ==========================================
void setup() {
    delay(3000);
    Serial.begin(115200);

    Serial.println("\n====================================");
    Serial.println("    PHASE 3: SHORE STATION ACTIVE    ");
    Serial.println("====================================");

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

    memcpy(peerInfo.peer_addr, boatTagAddress, 6);
    peerInfo.channel = 8;
    peerInfo.encrypt = false;

    if (esp_now_add_peer(&peerInfo) != ESP_OK) {
        Serial.println("[ERROR] Failed to link to Boat Tag! Rebooting...");
        delay(1000);
        ESP.restart();
    }

    Serial.println("[INFO] Shore Station LR Mode Ready. Listening for PC Commands...\n");
}

// ==========================================
// MAIN LOOP
// ==========================================
void loop() {
    // 1. Surface any Core 0 TX warnings safely on Core 1
    if (sendWarnFlag) {
        sendWarnFlag = false;
        static unsigned long lastWarnPrint = 0;
        if (millis() - lastWarnPrint > 1000) {
            lastWarnPrint = millis();
            Serial.println("[WARN] send to boat FAILED");
        }
    }

    // 2. Process incoming boat telemetry & print smoothed coordinates
    bool gotTelemetry = false;
    TelemetryPacket rx;

    portENTER_CRITICAL(&radioMux);
    if (hasPendingTelemetry) {
        rx = pendingTelemetry;
        hasPendingTelemetry = false;
        gotTelemetry = true;
    }
    portEXIT_CRITICAL(&radioMux);

    if (gotTelemetry) {
        safeHeading = rx.currentHeading;

        if (isnan(rx.currentX) || isnan(rx.currentY)) {
            first_reading = true; // Re-seed EMA on the next valid fix
            Serial.printf("NOFIX,%.1f\n", safeHeading);
        } else {
            if (first_reading) {
                safeX = rx.currentX;
                safeY = rx.currentY;
                first_reading = false;
            } else {
                safeX = (rx.currentX * SMOOTHING_FACTOR) + (safeX * (1.0f - SMOOTHING_FACTOR));
                safeY = (rx.currentY * SMOOTHING_FACTOR) + (safeY * (1.0f - SMOOTHING_FACTOR));
            }
            Serial.printf("POS,%.2f,%.2f,%.1f\n", safeX, safeY, safeHeading);
        }

        // Periodic status line (every 2s) for compass calibration, offset & arrival state
        static unsigned long lastStatusPrint = 0;
        if (millis() - lastStatusPrint >= 2000) {
            lastStatusPrint = millis();
            Serial.printf("STATUS,%u,%u,%.1f,%d,%d\n",
                rx.calSys, rx.calMag, rx.headingOffset,
                rx.targetReached ? 1 : 0, rx.isEStop ? 1 : 0);
        }
    }

    // 3. Non-blocking PC / Raspberry Pi Serial listener
    pollSerialNonBlocking();

    // 4. Non-blocking retries for one-shot Anchor & Command packets
    unsigned long now = millis();
    if (anchorRetriesLeft > 0 && (now - lastAnchorSendMs >= RETRY_INTERVAL_MS)) {
        esp_now_send(boatTagAddress, (uint8_t *)&anchorPkt, sizeof(anchorPkt));
        anchorRetriesLeft--;
        lastAnchorSendMs = now;
    }
    if (cmdRetriesLeft > 0 && (now - lastCmdSendMs >= RETRY_INTERVAL_MS)) {
        esp_now_send(boatTagAddress, (uint8_t *)&cmdPkt, sizeof(cmdPkt));
        cmdRetriesLeft--;
        lastCmdSendMs = now;
    }

    // 5. Continuous 5Hz Control Heartbeat
    static unsigned long last_broadcast = 0;
    if (now - last_broadcast >= 200) {
        last_broadcast = now;
        sendControlNow();
    }
}