All edits are complete and verified. Here is a summary of the changes made:

## Summary of Changes

### 1. `server/config/timescale.js`
- Added new `getAllAnchorPositions()` async function that queries the `anchor_positions` table and returns an array of `{ anchor_id, x, y, is_moving }` objects (or `[]` if empty/error).
- Exported `getAllAnchorPositions` in the `module.exports`.

### 2. `server/server.js`
- **Import fix:** Removed the dead `getLatestTelemetry` import from `./config/database` (it was never exported), and added `getAllAnchorPositions` to the `./config/timescale` import.
- **Broadcast interval clean-up:** Removed the dead MariaDB telemetry branch (`typeof getLatestTelemetry === 'function'` was always false, and `lastTelemetryString` was removed). Kept the working `tracker` branch from `getLatestTrackerPosition()`.
- **New anchor broadcast branch:** Added logic to fetch anchor positions via `getAllAnchorPositions()` and broadcast them as `{ type: 'anchors', data: anchors }` to all open WebSocket clients, using the `lastAnchorsString` dedup logic (which was declared but previously unused).

### 3. `client/src/context/BoatContext.js`
- Extended the `ws.onmessage` handler with a new branch: `else if (message.type === 'anchors' && message.data) { setAnchors(message.data); }`. This populates the existing `anchors` state that was previously never set. All existing tracker logic (including the teleport/reset-line behavior) was preserved intact.

### 4. `client/src/components/MapView.js` (verified, no change needed)
- Already accepts an `anchors` prop and renders anchor dots (red color `#ef4444`) in the Cartesian plane. The `anchors` state is already wired through `BoatContext` and passed to `MapView`.

## Result
The live boat position continues to flow via the `tracker` WebSocket, and now the anchor positions from TimescaleDB's `anchor_positions` table (populated by `chan_algorithm.py`) are fetched, deduplicated, broadcast via WebSocket (`type: 'anchors'`), subscribed to in `BoatContext.js`, and rendered on the map via `MapView.js`.