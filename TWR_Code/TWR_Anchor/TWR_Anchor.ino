#include <Arduino.h>
#include <SPI.h>
#include <esp_system.h>
#include <esp_task_wdt.h>
#include <esp_idf_version.h>

// --- CENTRALIZED DWM3000 UWB DRIVER HEADER ---
#include "../../DWM3000.h"

// SPI Setup
#define RST_PIN 27
#define CHIP_SELECT_PIN 4

// Set to 1 for Anchor 1, 2 for Anchor 2, 3 for Anchor 3
#define ANCHOR_ID 3   // <-- CHANGE to 1, 2 or 3 before flashing each anchor

// --- FAILSAFE & TIMEOUT CONFIGURATION ---
#define RESPONSE_TIMEOUT_MS 100
#define MAX_RETRIES 3
#define IDLE_REARM_MS 1000
#define IDLE_REARMS_BEFORE_RESET 5       // 5 s with no valid request -> resetRadio()
#define RADIO_RESETS_BEFORE_REBOOT 6     // 6 failed resets (~30 s) -> full ESP.restart()
#define WDT_TIMEOUT_S 10                 // Hardware watchdog: auto-reboots if DWM3000.init() hangs

unsigned long last_ranging_time = 0;
unsigned long idle_since = 0;            // last time a valid request reached this anchor
int idle_rearms = 0;
int retry_count = 0;
int consecutive_radio_resets = 0;

static int rx_status;
static int curr_stage = 0;

static int t_roundB = 0;
static int t_replyB = 0;

static long long rx = 0;
static long long tx = 0;

void setupWatchdog()
{
#if ESP_IDF_VERSION >= ESP_IDF_VERSION_VAL(5, 0, 0)
    esp_task_wdt_config_t wdt_config = {
        .timeout_ms = WDT_TIMEOUT_S * 1000,
        .idle_core_mask = 0,
        .trigger_panic = true
    };
    if (esp_task_wdt_reconfigure(&wdt_config) == ESP_ERR_INVALID_STATE)
    {
        esp_task_wdt_init(&wdt_config);
    }
#else
    esp_task_wdt_init(WDT_TIMEOUT_S, true);
#endif
    esp_task_wdt_add(NULL);
}

bool waitForIdleBounded(int max_attempts = 10)
{
    int attempts = 0;
    while (!DWM3000.checkForIDLE() && attempts < max_attempts)
    {
        esp_task_wdt_reset();
        delay(100);
        attempts++;
    }
    return DWM3000.checkForIDLE();
}

void rearmReceiver()
{
    DWM3000.forceIdle();
    DWM3000.clearSystemStatus();
    DWM3000.standardRX();
}

void resetRadio()
{
    esp_task_wdt_reset();
    consecutive_radio_resets++;

    if (consecutive_radio_resets >= RADIO_RESETS_BEFORE_REBOOT)
    {
        Serial.println("[CRITICAL] Anchor unresponsive after multiple resets. Rebooting ESP32...");
        delay(100);
        ESP.restart();
    }

    Serial.printf("\n[CRITICAL] Anchor %d disconnect/stall (reset %d/%d). Resetting UWB radio...\n",
                  ANCHOR_ID, consecutive_radio_resets, RADIO_RESETS_BEFORE_REBOOT);

    DWM3000.hardReset();
    delay(200);
    esp_task_wdt_reset();

    if (!DWM3000.checkSPI())
    {
        Serial.println("[ERROR] SPI lost during radio reset! Rebooting ESP32...");
        delay(100);
        ESP.restart();
    }

    if (!waitForIdleBounded(10))
    {
        Serial.println("[ERROR] IDLE1 timeout during reset! Rebooting ESP32...");
        delay(100);
        ESP.restart();
    }

    DWM3000.softReset();
    delay(200);
    esp_task_wdt_reset();

    if (!waitForIdleBounded(10))
    {
        Serial.println("[ERROR] IDLE2 timeout during reset! Rebooting ESP32...");
        delay(100);
        ESP.restart();
    }

    DWM3000.init();
    esp_task_wdt_reset();

    DWM3000.setupGPIO();
    DWM3000.setTXAntennaDelay(ANTENNA_DELAY);   // same value as setup()
    DWM3000.setSenderID(ANCHOR_ID);

    DWM3000.configureAsTX();
    rearmReceiver();

    curr_stage = 0;
    t_roundB = 0;
    t_replyB = 0;
    retry_count = 0;
    idle_since = millis();

    Serial.println("[INFO] Anchor Rebooted and Listening!");
}

void setup()
{
    Serial.begin(115200);
    Serial.printf("[BOOT] Anchor %d reset reason = %d\n", ANCHOR_ID, (int)esp_reset_reason());

    setupWatchdog();

    DWM3000.begin();
    DWM3000.hardReset();
    delay(200);
    esp_task_wdt_reset();

    if (!DWM3000.checkSPI())
    {
        Serial.println("[ERROR] Could not establish SPI Connection to DWM3000! Rebooting in 1s...");
        delay(1000);
        ESP.restart();
    }

    if (!waitForIdleBounded(15))
    {
        Serial.println("[ERROR] IDLE1 FAILED! Rebooting in 1s...");
        delay(1000);
        ESP.restart();
    }

    DWM3000.softReset();
    delay(200);
    esp_task_wdt_reset();

    if (!waitForIdleBounded(15))
    {
        Serial.println("[ERROR] IDLE2 FAILED! Rebooting in 1s...");
        delay(1000);
        ESP.restart();
    }

    DWM3000.init();
    esp_task_wdt_reset();

    DWM3000.setupGPIO();

    // Set antenna delay using the variable from DWM3000.h
    DWM3000.setTXAntennaDelay(ANTENNA_DELAY);

    // Set anchor ID
    DWM3000.setSenderID(ANCHOR_ID);

    Serial.print("> ANCHOR ");
    Serial.print(ANCHOR_ID);
    Serial.println(" - Ready for ranging <");
    Serial.print("Antenna delay set to: ");
    Serial.println(DWM3000.getTXAntennaDelay());
    Serial.println("[INFO] Setup finished.");

    DWM3000.configureAsTX();
    rearmReceiver();
    idle_since = millis();
}

void loop()
{
    esp_task_wdt_reset();

    if (DWM3000.receivedFrameSucc() == 1 && DWM3000.ds_getStage() == 1 && DWM3000.getDestinationID() == ANCHOR_ID)
    {
        if (curr_stage != 0)
        {
            Serial.println("[INFO] New request - resetting session");
            curr_stage = 0;
            t_roundB = 0;
            t_replyB = 0;
        }
    }

    switch (curr_stage)
    {
    case 0: // Await ranging
        t_roundB = 0;
        t_replyB = 0;

        if ((rx_status = DWM3000.receivedFrameSucc()))
        {
            DWM3000.clearSystemStatus();
            if (rx_status == 1)
            {
                if (DWM3000.getDestinationID() == ANCHOR_ID)
                {
                    idle_since = millis();
                    idle_rearms = 0;
                    consecutive_radio_resets = 0;

                    if (DWM3000.ds_isErrorFrame())
                    {
                        Serial.println("[WARNING] Received error frame!");
                        curr_stage = 0;
                        rearmReceiver();
                    }
                    else if (DWM3000.ds_getStage() != 1)
                    {
                        Serial.print("[WARNING] Unexpected stage: ");
                        Serial.println(DWM3000.ds_getStage());
                        DWM3000.ds_sendErrorFrame();
                        curr_stage = 0;
                        rearmReceiver();
                    }
                    else
                    {
                        curr_stage = 1;
                    }
                }
                else
                {
                    // Frame meant for another anchor: re-arm cleanly
                    rearmReceiver();
                }
            }
            else
            {
                Serial.println("[ERROR] Receiver Error occurred!");
                rearmReceiver();
            }
        }
        else if (millis() - idle_since > IDLE_REARM_MS)
        {
            // No request for 1 s (tag rebooted/out of range, or receiver stalled).
            // Tier 1: re-arm receiver; Tier 2: reset radio after 5 s; Tier 3: reboot after 6 resets.
            idle_since = millis();
            rearmReceiver();
            if (++idle_rearms >= IDLE_REARMS_BEFORE_RESET)
            {
                Serial.println("[ERROR] 5 s with no requests, resetting radio");
                resetRadio();
                idle_rearms = 0;
            }
        }
        break;

    case 1: // Ranging received. Sending response
        DWM3000.ds_sendFrame(2);  // Sends "Response" (Stage 2) and switches to RX

        rx = DWM3000.readRXTimestamp();
        tx = DWM3000.readTXTimestamp();

        t_replyB = tx - rx;
        curr_stage = 2;
        last_ranging_time = millis();
        break;

    case 2: // Awaiting response
        if ((rx_status = DWM3000.receivedFrameSucc()))
        {
            DWM3000.clearSystemStatus();
            if (rx_status == 1)
            {
                if (DWM3000.getDestinationID() != ANCHOR_ID)
                {
                    // Frame belongs to another anchor (tag moved on): abort quietly without colliding
                    curr_stage = 0;
                    t_roundB = 0;
                    t_replyB = 0;
                    rearmReceiver();
                }
                else
                {
                    retry_count = 0;
                    idle_since = millis();
                    idle_rearms = 0;
                    consecutive_radio_resets = 0;

                    if (DWM3000.ds_isErrorFrame())
                    {
                        Serial.println("[WARNING] Received error frame!");
                        curr_stage = 0;
                        rearmReceiver();
                    }
                    else if (DWM3000.ds_getStage() != 3)
                    {
                        Serial.print("[WARNING] Unexpected stage: ");
                        Serial.println(DWM3000.ds_getStage());
                        DWM3000.ds_sendErrorFrame();
                        curr_stage = 0;
                        rearmReceiver();
                    }
                    else
                    {
                        curr_stage = 3;
                    }
                }
            }
            else
            {
                Serial.println("[ERROR] Receiver Error occurred!");
                curr_stage = 0;
                rearmReceiver();
            }
        }
        else if (millis() - last_ranging_time > RESPONSE_TIMEOUT_MS)
        {
            Serial.println("[WARNING] Timeout waiting for second response");
            if (++retry_count > MAX_RETRIES)
            {
                Serial.println("[ERROR] Max retries reached, resetting radio");
                resetRadio();
                retry_count = 0;
            }
            else
            {
                curr_stage = 0;
                rearmReceiver();
            }
        }
        break;

    case 3: // Second response received. Sending information frame
        rx = DWM3000.readRXTimestamp();
        t_roundB = rx - tx;
        DWM3000.ds_sendRTInfo(t_roundB, t_replyB);  // Waits for TX and switches straight to RX

        idle_since = millis();
        idle_rearms = 0;
        consecutive_radio_resets = 0;
        curr_stage = 0;
        break;

    default:
        Serial.print("[ERROR] Entered unknown stage (");
        Serial.print(curr_stage);
        Serial.println("). Reverting back to stage 0");

        curr_stage = 0;
        rearmReceiver();
        break;
    }
}