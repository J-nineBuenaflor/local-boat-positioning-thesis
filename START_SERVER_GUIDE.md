# 🚨 Server Not Running - Start Guide

## Problem
The navigation completed but positions are NOT being saved to the database because **the backend server is not running**.

## Solution: Start the Backend Server

### Method 1: Start Server (Recommended)
```bash
# Navigate to server directory
cd server

# Install dependencies (first time only)
npm install

# Start the server
npm start
```

Expected output:
```
�� Starting Boat Positioning Server...

✅ MariaDB connected successfully
   Database: boat_pos
   Host: localhost:3306
   User: root

✅ Database ready

✅ Server running on http://localhost:5000
   API available at http://localhost:5000/api
   Health check: http://localhost:5000/api/health
```

### Method 2: Start from Root Directory
```bash
# From project root
node server/server.js
```

### Method 3: Using npm from Root
```bash
# If you have a root package.json with server script
npm run server
```

---

## Verify Server is Running

### Test 1: Health Check
```bash
curl http://localhost:5000/api/health
```

Expected response:
```json
{
  "status": "ok",
  "timestamp": "2026-04-18T...",
  "database": "connected"
}
```

### Test 2: Check Process
```bash
ps aux | grep "node.*server"
```

Should show a Node process running server.js

### Test 3: Browser
Open in browser:
```
http://localhost:5000/api/health
```

---

## After Starting Server

### 1. Refresh Frontend
- Refresh your browser page (F5)
- Or restart the React dev server

### 2. Test Navigation Again
1. Enable Simulation Mode
2. Click "Reset Position" (boat at 0, 0)
3. Click "Navigate" and set target (e.g., 20, 30)
4. Watch boat move to target
5. **Check browser console** for:
   ```
   ✅ Target reached event logged to database
   📍 Position saved: { x: 20, y: 30, id: 6 }
   ```

### 3. Verify Database
```sql
-- Check new positions
SELECT * FROM position_logs ORDER BY timestamp DESC LIMIT 5;

-- Check new sessions
SELECT * FROM sessions ORDER BY timestamp DESC LIMIT 5;

-- Check target reached events
SELECT s.*, p.compute_x, p.compute_y 
FROM sessions s 
JOIN position_logs p ON s.position_id = p.position_id 
WHERE s.event_type = 'target_reached' 
ORDER BY s.timestamp DESC;
```

---

## Improved Error Messages

The code now shows clearer error messages in the browser console:

### Before (unclear):
```
Error logging target reached: [object Object]
```

### After (clear):
```
❌ Error logging target reached: connect ECONNREFUSED 127.0.0.1:5000
⚠️ Make sure the server is running: npm start (in server directory)
```

---

## Common Issues

### Issue 1: Port 5000 Already in Use
```
Error: listen EADDRINUSE: address already in use :::5000
```

**Solution:**
```bash
# Find process using port 5000
lsof -i :5000

# Kill the process
kill -9 <PID>

# Or use a different port
PORT=5001 npm start
```

### Issue 2: Database Connection Failed
```
❌ Database connection failed: Access denied for user 'root'@'localhost'
```

**Solution:**
- Check `config.js` database credentials
- Verify MariaDB is running: `sudo systemctl status mariadb`
- Test connection: `mysql -u root -p boat_pos`

### Issue 3: Module Not Found
```
Error: Cannot find module 'express'
```

**Solution:**
```bash
cd server
npm install
```

---

## Server Endpoints

Once server is running, these endpoints are available:

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/health` | GET | Server health check |
| `/api/waypoints` | GET | Get all waypoints |
| `/api/waypoints` | POST | Save new position |
| `/api/waypoints/:id` | DELETE | Delete waypoint |
| `/api/sessions` | GET | Get sessions (history/archive) |
| `/api/sessions` | POST | Create new session |
| `/api/sessions/:id/archive` | PUT | Archive session |
| `/api/sessions/:id/restore` | PUT | Restore session |

---

## Development Workflow

### Terminal 1: Backend Server
```bash
cd server
npm start
```
Keep this running!

### Terminal 2: Frontend Dev Server
```bash
cd client
npm start
```
Keep this running!

### Terminal 3: Database Queries
```bash
mysql -u root -p boat_pos
```
For testing queries

---

## Quick Test Script

Save this as `test-server.sh`:
```bash
#!/bin/bash

echo "Testing server connection..."

# Test health endpoint
response=$(curl -s http://localhost:5000/api/health)

if [ $? -eq 0 ]; then
    echo "✅ Server is running!"
    echo "Response: $response"
else
    echo "❌ Server is NOT running!"
    echo "Start it with: cd server && npm start"
fi
```

Run with:
```bash
chmod +x test-server.sh
./test-server.sh
```

---

## Success Checklist

- [ ] Server started successfully
- [ ] Health check returns 200 OK
- [ ] Database connection confirmed
- [ ] Frontend can reach API
- [ ] Navigation saves to database
- [ ] Console shows: "✅ Target reached event logged to database"
- [ ] Database query shows new records

---

## Next Steps

Once server is running and saving data:
1. Test multiple navigation routes
2. Check History page for saved positions
3. Test Archive functionality
4. Export CSV from History page
5. Test with real ESP32 hardware (Live Firebase Mode)
