# Setpoint Database Integration

## Overview
Integrated the `setpoint` table into the application, replacing the in-memory pseudo database with real database persistence.

## Database Table Structure

### setpoint Table
```sql
CREATE TABLE setpoint (
  setpoint_id INT PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(255) NOT NULL,
  x_coord FLOAT NOT NULL,
  y_coord FLOAT NOT NULL,
  timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

**Columns:**
- `setpoint_id` - Primary key, auto-increment
- `name` - Name/label for the setpoint
- `x_coord` - X coordinate (-100 to 100 meters)
- `y_coord` - Y coordinate (-100 to 100 meters)
- `timestamp` - Creation timestamp

## Changes Made

### 1. Backend - New Route File
**File:** `server/routes/setpoints.js`

**Endpoints:**
- `GET /api/setpoints` - Get all setpoints
- `GET /api/setpoints/:id` - Get single setpoint by ID
- `POST /api/setpoints` - Create new setpoint
- `PUT /api/setpoints/:id` - Update setpoint
- `DELETE /api/setpoints/:id` - Delete setpoint

**Features:**
- Whitelist validation (only accesses `setpoint` table)
- Coordinate validation (-100 to 100 range)
- Proper error handling
- Consistent response format

### 2. Backend - Server Registration
**File:** `server/server.js`

Added:
```javascript
const setpointsRoutes = require('./routes/setpoints');
app.use('/api/setpoints', setpointsRoutes);
```

### 3. Frontend - BoatContext Updates
**File:** `client/src/context/BoatContext.js`

**Before (Pseudo Database):**
```javascript
let pseudoDB = {
  setpoints: [],
  dockingStation: { x: 0, y: 0 }
};

const addSetpoint = async (name, x, y) => {
  const setpoint = { id: Date.now(), name, x, y, timestamp: Date.now() };
  pseudoDB.setpoints.push(setpoint);
  setSetpoints(prev => [...prev, setpoint]);
  return setpoint;
};
```

**After (Database):**
```javascript
let pseudoDB = {
  dockingStation: { x: 0, y: 0 }  // Only docking station remains
};

const addSetpoint = async (name, x, y) => {
  const response = await api.post('/setpoints', { name, x, y });
  const setpoint = response.data;
  setSetpoints(prev => [...prev, setpoint]);
  return setpoint;
};
```

**Updated Functions:**
- `addSetpoint()` - Now saves to database via API
- `loadSetpoints()` - Now loads from database via API
- `deleteSetpoint()` - Now deletes from database via API
- Added error handling with helpful messages
- Added success logging

## API Usage Examples

### Create Setpoint
```javascript
POST /api/setpoints
Content-Type: application/json

{
  "name": "Waypoint Alpha",
  "x": 25.5,
  "y": 30.2
}

Response:
{
  "id": 1,
  "name": "Waypoint Alpha",
  "x": 25.5,
  "y": 30.2,
  "timestamp": 1713456789000
}
```

### Get All Setpoints
```javascript
GET /api/setpoints

Response:
[
  {
    "id": 1,
    "name": "Waypoint Alpha",
    "x": 25.5,
    "y": 30.2,
    "timestamp": 1713456789000
  },
  {
    "id": 2,
    "name": "Waypoint Beta",
    "x": -15.3,
    "y": 42.1,
    "timestamp": 1713456790000
  }
]
```

### Update Setpoint
```javascript
PUT /api/setpoints/1
Content-Type: application/json

{
  "name": "Updated Name",
  "x": 26.0,
  "y": 31.0
}

Response:
{
  "id": 1,
  "name": "Updated Name",
  "x": 26.0,
  "y": 31.0,
  "timestamp": 1713456789000
}
```

### Delete Setpoint
```javascript
DELETE /api/setpoints/1

Response:
{
  "success": true
}
```

## Frontend Usage

### In Setpoint Page
```javascript
import { useBoat } from '../context/BoatContext';

const SetpointPage = () => {
  const { setpoints, addSetpoint, loadSetpoints, deleteSetpoint } = useBoat();

  useEffect(() => {
    loadSetpoints(); // Load from database on mount
  }, [loadSetpoints]);

  const handleAdd = async () => {
    await addSetpoint('New Point', 10, 20);
    // Automatically updates state and database
  };

  const handleDelete = async (id) => {
    await deleteSetpoint(id);
    // Automatically updates state and database
  };

  return (
    <div>
      {setpoints.map(sp => (
        <div key={sp.id}>
          {sp.name} ({sp.x}, {sp.y})
          <button onClick={() => handleDelete(sp.id)}>Delete</button>
        </div>
      ))}
    </div>
  );
};
```

## Validation Rules

### Coordinate Validation
- X coordinate: -100 to 100 meters
- Y coordinate: -100 to 100 meters
- Returns 400 error if out of range

### Required Fields
- `name` - Required, cannot be empty
- `x` - Required, must be a number
- `y` - Required, must be a number

## Error Handling

### Frontend Console Messages

**Success:**
```
✅ Setpoint saved to database: {id: 1, name: "Alpha", x: 25.5, y: 30.2}
✅ Setpoints loaded from database: 5
✅ Setpoint deleted from database
```

**Error:**
```
❌ Error adding setpoint: connect ECONNREFUSED 127.0.0.1:5000
⚠️ Make sure the server is running: npm start (in server directory)
```

## Migration from Pseudo Database

### What Changed
- ✅ Setpoints now persist across page refreshes
- ✅ Setpoints stored in MariaDB database
- ✅ Setpoints have unique database IDs
- ✅ Setpoints have proper timestamps
- ✅ Multiple users can share setpoints

### What Stayed the Same
- ✅ Docking station still uses pseudo database (not persisted)
- ✅ Same API in BoatContext
- ✅ Same UI components work without changes
- ✅ Same deployment workflow

## Testing

### 1. Create Setpoint
```bash
# Start server
cd server && npm start

# In browser console (after creating setpoint):
✅ Setpoint saved to database: {id: 1, name: "Test", x: 10, y: 20}
```

### 2. Verify Database
```sql
SELECT * FROM setpoint ORDER BY timestamp DESC;
```

Should show:
```
+-------------+------+---------+---------+---------------------+
| setpoint_id | name | x_coord | y_coord | timestamp           |
+-------------+------+---------+---------+---------------------+
|           1 | Test |    10.0 |    20.0 | 2026-04-18 18:30:00 |
+-------------+------+---------+---------+---------------------+
```

### 3. Test Persistence
1. Create setpoint in UI
2. Refresh browser page
3. Navigate to Setpoint page
4. Setpoints should still be there ✅

### 4. Test Deployment
1. Create multiple setpoints
2. Select setpoints for deployment
3. Click "Deploy Route"
4. Boat should navigate through setpoints ✅

## Benefits

1. **Persistence** - Setpoints survive page refreshes and server restarts
2. **Sharing** - Multiple users can access same setpoints
3. **History** - Timestamp tracking for when setpoints were created
4. **Reliability** - Database transactions ensure data integrity
5. **Scalability** - Can handle thousands of setpoints efficiently

## Files Modified

1. ✅ `server/routes/setpoints.js` - NEW (backend routes)
2. ✅ `server/server.js` - Added setpoints route registration
3. ✅ `client/src/context/BoatContext.js` - Updated to use database API

## Next Steps

1. Test creating setpoints in the UI
2. Test deploying routes with database setpoints
3. Verify setpoints persist after page refresh
4. Test with multiple users (if applicable)
5. Consider adding setpoint categories or tags (future enhancement)

## Notes

- Docking station still uses pseudo database (can be migrated later if needed)
- Setpoint IDs are now database-generated (not timestamp-based)
- All setpoint operations require server to be running
- Coordinate validation happens on both frontend and backend
