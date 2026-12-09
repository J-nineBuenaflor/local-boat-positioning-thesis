## Full Flow Confirmed

```
simulate-esp32.js 
  └─ POST batched records (per blink_sequence) 
  └─→ server.js /api/esp32/timestamps 
  └─→ TimescaleDB raw_anchor_timestamps table 
  └─→ chan_algorithm.py get_latest_blink_group() 
  └─→ requires ≥4 anchors per blink_sequence 
  └─→ run_chan_solver() converts raw_timestamp via TICK_TO_METER 
  └─→ Chan→Newton solver 
  └─→ sends (x, y, heading) to telemetry API
```

**TWR_Code ESP32 code unchanged** — the algorithm logic, `TICK_TO_METER` conversion, and `blink_sequence` grouping unit are all preserved. HTTP delivery timing does not alter hardware-measured `raw_timestamp` values (DWM3000 clock ticks).

The only thing not testable locally is the actual Node execution (node isn't installed on this PC), but all file content, syntax, and cross-references have been verified through file reads and content review. The migration is complete and internally consistent.

All tasks have been completed successfully. Here is the summary:

## Completed Tasks

### 1. Deleted `simulate-tdoa.js` ✅
The file `server/scripts/simulate-tdoa.js` has been successfully removed. The current `server/scripts/` directory listing confirms:
- `simulate-tdoa.js` is **gone**
- `simulate-esp32.js` (2494 bytes) is now present

### 2. Updated `README.md` ✅
Two sections updated:
- **Line ~96** (File tree): Changed `simulate-tdoa.js` → `simulate-esp32.js # Batched ToF timestamps → /api/esp32/timestamps`
- **Lines ~258–261** (Backend TDoA Simulation section): Changed the description and command from `node server/scripts/simulate-tdoa.js` (inserts into TimescaleDB) to `node server/scripts/simulate-esp32.js` (posts batched ToF timestamps to `/api/esp32/timestamps`).

### 3. Verified Code Changes ✅
- **`BoatContext.js`**: The `postToFSequence` helper computes ToF ticks using `TICK_TO_METER = 299792458 * (15.65e-12)` and posts batched records with `tag_id: 'sim_frontend'` to `/esp32/timestamps`. It replaces all 4 `simulate-tdoa` calls and is invoked in the simulation engine, `resetBoatPosition`, and `setManualPosition`.
- **`navigation.js`**: The legacy `router.post('/simulate-tdoa', ...)` block was removed; the file now only contains the deploy/cancel/status navigation routes.
- **No remaining references** to `simulate-tdoa` in server files (`navigation.js`, `server.js`).

### 4. ESP32 Code Untouched ✅
The `chan_algorithm.py`'s `get_latest_blink_group()` remains compatible with the batched payload format (`{ blink_sequence, tag_id, records: [{ anchor_id, raw_timestamp }] }`), and the Main Server's `/api/esp32/timestamps` route (in `server.js`) handles the ingestion correctly.

## Summary of the Integration
The boat positioning navigation simulation now integrates ESP32 timestamp logic via batched ToF POSTs:
- **Frontend** (`BoatContext.js`): `postToFSequence(x, y)` computes distance-based ToF ticks for 4 anchors and POSTs to `/api/esp32/timestamps`
- **Server** (`server.js`): `app.post('/api/esp32/timestamps', ...)` ingests batched records
- **Script** (`simulate-esp32.js`): Simulates circular movement and posts batched payloads every 1 second
- **ESP32 code** (`TWR_Code/chan_algorithm.py`): Left completely unmodified, compatible with the new batched format