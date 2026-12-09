# Quick Start: Testing Database with Simulation Mode

## Problem Solved ✅
- Boat was at (433.395, 319.466) - way out of bounds
- Docking station was potentially out of bounds
- Couldn't see boat on map or test navigation

## Solution ✅
Added reset buttons for both boat position and docking station.

---

## Step-by-Step Testing Guide

### 1. Reset Everything to Origin
```
1. Click "Reset Position" button (blue button in control panel)
   → Boat moves to (0, 0)
   
2. Click "Docking Station" → "Reset to Origin (0,0)" button
   → Docking station at (0, 0)
```

### 2. Enable Simulation Mode
```
Toggle the switch at the top of the page to ON
🎮 Simulation Mode
```

### 3. Test Manual Position
```
1. Click anywhere on the map
2. Boat instantly moves to clicked position
3. Check position info updates
```

### 4. Test Navigation
```
1. Move boat to a different position (e.g., click at -20, -20)
2. Click "Navigate" button
3. Click on map to set target (e.g., 30, 40)
4. Watch boat automatically move to target
5. Check console for "Target reached event logged"
```

### 5. Test Docking Station
```
1. Move boat somewhere (e.g., 50, 50)
2. Click "Go to Dock" button
3. Boat navigates to origin (0, 0)
4. Check console for navigation logs
```

### 6. Verify Database
```sql
-- Check position logs
SELECT * FROM position_logs ORDER BY timestamp DESC LIMIT 10;

-- Check sessions (history)
SELECT * FROM sessions WHERE type = 'history' ORDER BY timestamp DESC LIMIT 10;

-- Check for target reached events
SELECT * FROM sessions WHERE event_type = 'target_reached' ORDER BY timestamp DESC;
```

---

## Expected Results

### Position Logs Table
Should contain entries with:
- `position_id` (auto-increment)
- `timestamp` (when position was saved)
- `compute_x` (X coordinate)
- `compute_y` (Y coordinate)
- `boat_id` (NULL - no longer used)

### Sessions Table
Should contain entries with:
- `session_id` (auto-increment)
- `type` ('history' or 'archive')
- `event_type` ('waypoint', 'stop', 'target_reached')
- `position_id` (foreign key to position_logs)
- `timestamp` (when session was created)

---

## Quick Reset Commands

| What to Reset | How to Reset |
|---------------|--------------|
| Boat Position | Click "Reset Position" button |
| Docking Station | "Docking Station" → "Reset to Origin (0,0)" |
| Path History | Click "Reload System" button |
| Everything | Refresh browser page |

---

## Troubleshooting

### Boat not visible on map?
→ Click "Reset Position" button

### Docking station out of bounds?
→ "Docking Station" → "Reset to Origin (0,0)"

### Navigation not working?
→ Make sure Simulation Mode is ON

### Database not saving?
→ Check server console for errors
→ Verify MariaDB is running
→ Check config.js database settings

### Position shows huge numbers?
→ Click "Reset Position" to fix

---

## Control Panel Buttons

| Button | Function |
|--------|----------|
| 📍 Record Position | Save current position to history |
| ✏️ Manual Input | Enter coordinates manually |
| 🔄 Reload System | Clear path history |
| 🎯 Reset Position | **NEW** - Reset boat to (0, 0) |
| 🎯 Navigate | Set navigation target |
| ⊗ Cancel | Stop navigation |
| ⚙️ Edit Position | Edit docking station location |
| 🏠 Go to Dock | Navigate to docking station |

---

## Success Indicators

✅ Boat at origin: Position shows (0.000, 0.000)
✅ Simulation working: Boat moves when you click map
✅ Navigation working: Boat moves toward target automatically
✅ Database working: Console shows "Target reached event logged"
✅ Path tracking: Blue dotted line follows boat movement

---

## Next Steps

Once basic testing works:
1. Test History page (view saved positions)
2. Test Archive page (archived positions)
3. Test Setpoint page (multi-waypoint routes)
4. Test CSV export from History page
5. Switch to Live Firebase Mode to test with hardware
