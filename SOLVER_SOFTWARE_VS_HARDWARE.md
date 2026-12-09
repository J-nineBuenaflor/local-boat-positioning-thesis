### Note by Jason:
I think this is completely fine, my bad that I overlooked this on my end. Since everything is working as intended naman na software-wise, Better to just stick to linear trilateration if na achieve naman na yung accuracy ng up to 5 meters and di prone sa noise and errors. If not, then dun nalang tayo mag try to switch into Chan to Scalar Newton Iteration, and sa hardware nalang baguhin since mas less delay compared if mag python script pa. Also, we can utilize naman both by making the hardware solver as fallback and fully utilizing the python script algorithm, pero since this is purely the hardware side of boat, sayo ultimately ang decision.

Also yung mga things like clamping, pag nag out of bounds and guards ng solver like geometry degenerating and invalid anchors.

### Summary: 
Live Mode (Actual Hardware Deployment)
Data Source: Hardware computes position directly and sends solved coordinates to /api/telemetry.

Functions Utilized by Hardware (TWR_Tag.ino):

ToF Ranging (DWM3000): Measures round-trip timestamps to 3 anchors (anchor_ids 1, 2, 3), applies a median filter over 5 readings to compute filtered_distance.
Linear Trilateration (calculatePosition): Solves a 2-equation linear system using anchor coordinates (A1_x, A1_y), (A2_x, A2_y), (A3_x, A3_y) to compute raw x, y, then applies a 5.0 scale factor. This is direct trilateration — no Chan algorithm or Newton iteration on the hardware.
EMA Smoothing (TWR_ShoreStation.ino): Shore Station receives boatData, applies an EMA filter (smoothing factor 0.15) to reduce signal jitter, and outputs POS,%.2f,%.2f,%.1f (safeX, safeY, safeHeading) to Serial.
Server Action: /api/telemetry endpoint inserts solved (x, y) into the raw_position table and broadcasts via WebSocket to the frontend.

Simulation Mode (Development PC Testing)
Data Source: simulate-esp32.js posts raw ToF timestamps to /api/esp32/timestamps, stored in the raw_anchor_timestamps table.

Functions Utilized by the Solver (chan_algorithm.py):

Fetch Blink Group (get_latest_blink_group): Queries raw_anchor_timestamps for the latest blink_sequence with ≥3 anchor responses.
Stage 1 — Chan Algorithm (_chan): Computes the initial rough tag position (xh, yh) from ToF two-way ranging distances using the weighted centroid/trilateration linearization 
sensors-23-01455.pdf
. This expands the positioning equations via Taylor series at the rough coordinate O1, giving Equation (18), where ∆x1 and ∆y1 are the errors between the true coordinates and solution coordinates 
sensors-23-01455.pdf
.
Stage 2 — Scalar Newton Method (_newton): Refines the rough guess using bounded scalar Newton iterations (NEWTON_ITERS=3, Z_FLOOR=1e-6). The position deviation is computed via the WLS method as Equation (22), where Q is the covariance matrix of the TDOA measurement 
sensors-23-01455.pdf
.
Fallbacks & Guards: Degeneracy detection, sanity-clamped centroid fallback, and output bounds clipping.
Heading Calculation: Computes heading from the delta between consecutive positions.
send_to_api: Posts the solved (x, y, heading) to /api/telemetry, which inserts into the raw_position table.

| Aspect | Live Mode | Simulation Mode |
|--------|-----------|-----------------|
| **Solver location** | ESP32 hardware (TWR_Tag.ino) | Backend Python (`chan_algorithm.py`) |
| **Method** | Linear trilateration (2-equation solve) | Chan→Scalar Newton (Taylor expansion + WLS) [1] |
| **Data input** | Solved (x, y, heading) | Raw ToF timestamps (`raw_anchor_timestamps`) |
| **DB output** | `raw_position` table via `/api/telemetry` | `raw_position` table via `/api/telemetry` |
| **chan_algorithm.py called?** | No | Yes |

Both modes ultimately write solved tag positions into the raw_position table, but they arrive via different paths and use different computational methods.

Comparison of Guards and Fallbacks
| Guard | Hardware | Python |
|-------|----------|--------|
| **Degenerate geometry (denominator near-zero)** | ✅ `if (abs(denominator) < 0.01) return;` in `calculatePosition()` | ✅ `_degenerate()` checks n<3, field<1e-9, matrix rank < 2 |
| **Gradient floor (Newton step)** | ❌ **NONE** (hardware uses direct trilateration formula, no Newton) | ✅ `if grad_sq <= self.z_floor: break` |
| **Iteration divergence guard** | ❌ **NONE** (hardware has no Newton iteration) | ✅ `if (abs(x-cx) > SANITY_FACTOR*field ...) return centroid` |
| **NaN / finiteness guard** | ❌ **NONE** (hardware C++ has no isfinite checks) | ✅ `if not (np.isfinite(x) and np.isfinite(y)) return centroid` after chan & after newton |
| **Shape / row-count guard** | ✅ `allAnchorsHaveValidData()` requires all 3 anchors `filtered_distance > 0` before computing | ✅ `if len(rows) < 3: return None` and shape mismatch guard |
| **Timeout guard** | ✅ Loop timeout `tag_timeout > 150ms` resets anchor | ❌ N/A (Python runs async from DB) |
| **Watchdog dead-coordinate guard** | ✅ `deadCoordinateCount >= DEAD_COORD_THRESHOLD` triggers `recoverUWB()` | ❌ N/A |

| Fallback scenario | Hardware (`TWR_Tag.ino`) | Python (`chan_algorithm.py`) |
|-------------------|--------------------------|------------------------------|
| **Geometry degenerate (denominator ≈ 0)** | ❌ **NO FALLBACK** — just `return;` leaving `boatData.currentX/currentY` stale. | ✅ Returns **centroid** of anchors. |
| **Any anchor invalid (filtered_distance <= 0)** | ❌ **NO fallback** — `calculatePosition()` not called, position retained stale. | ✅ Insufficient rows → returns `None`, caller returns centroid. |
| **NaN after Chan/Newton** | ❌ Not applicable (hardware has no Newton). | ✅ Returns **centroid**. |
| **Newton diverged / sanity overflow (beyond SANITY_FACTOR × field)** | ❌ Not applicable (hardware has no Newton iteration). | ✅ Returns **centroid**. |
| **Exception during solve** | ❌ Not applicable. | ✅ Returns **centroid** of anchors. |
