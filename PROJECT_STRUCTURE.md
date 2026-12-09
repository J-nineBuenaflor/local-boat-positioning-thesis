# Project Structure - Clean & Organized

## 📁 Directory Structure

```
boat-positioning/
├── client/                      # React Frontend Application
│   ├── public/
│   │   └── index.html
│   ├── src/
│   │   ├── components/         # Reusable React components
│   │   │   ├── ControlPanel.js
│   │   │   ├── DockingModal.js
│   │   │   ├── Layout.js
│   │   │   ├── ManualModal.js
│   │   │   ├── MapView.js
│   │   │   ├── PositionInfo.js
│   │   │   ├── RecordModal.js
│   │   │   ├── SetpointModal.js
│   │   │   └── WaypointList.js
│   │   ├── context/
│   │   │   └── BoatContext.js  # State management
│   │   ├── pages/              # Page components
│   │   │   ├── Archive.js
│   │   │   ├── History.js
│   │   │   ├── Home.js
│   │   │   └── Setpoint.js
│   │   ├── services/
│   │   │   ├── api.js          # Backend API calls
│   │   │   └── firebaseService.js  # Firebase integration
│   │   ├── App.js              # Main app component
│   │   └── index.js            # Entry point
│   ├── .env.example            # Firebase config template
│   └── package.json
│
├── server/                      # Node.js Backend Server
│   ├── config/
│   │   └── database.js         # ✅ Database connection (uses config.js)
│   ├── routes/
│   │   ├── navigation.js       # Navigation endpoints
│   │   └── waypoints.js        # ✅ Waypoint endpoints (uses config.js)
│   ├── scripts/
│   │   └── verify-database.js  # ✅ Database verification (uses config.js)
│   ├── package.json
│   └── server.js               # ✅ Main server file
│
├── config.js                    # ✅ SINGLE SOURCE OF TRUTH - All configuration
├── package.json                 # Root package.json
├── README.md                    # Main documentation
├── DATABASE_SETUP.md            # ✅ Database setup guide
├── ESP32_INTEGRATION.md         # ESP32 hardware integration
└── CHANGES_SUMMARY.md           # Change log

```

## 🎯 Key Files

### Configuration (Single Source)
- **config.js** - All system configuration
  - MariaDB settings (host, port, user, password, database, table)
  - Firebase settings
  - Map settings
  - Hardware settings

### Backend (Server)
- **server/server.js** - Express server entry point
- **server/config/database.js** - Database connection manager
- **server/routes/waypoints.js** - API endpoints for waypoints
- **server/routes/navigation.js** - API endpoints for navigation
- **server/scripts/verify-database.js** - Database verification tool

### Frontend (Client)
- **client/src/App.js** - Main React application
- **client/src/context/BoatContext.js** - Global state management
- **client/src/pages/** - Page components (Home, History, Archive, Setpoint)
- **client/src/components/** - Reusable UI components
- **client/src/services/api.js** - Backend API integration
- **client/src/services/firebaseService.js** - Firebase real-time data

## 🗄️ Database Configuration

All database settings are in **config.js**:

```javascript
mariadb: {
    host: 'localhost',
    port: 3306,
    user: 'root',
    password: 'your_password',
    database: 'boat_pos_log',
    table: 'position_logs',
    connectionLimit: 5,
    enabled: true
}
```

### Table Structure: `position_logs`
- position_id (INT, PRIMARY KEY, AUTO_INCREMENT)
- timestamp (TIMESTAMP)
- compute_x (FLOAT) - X coordinate
- compute_y (FLOAT) - Y coordinate
- user_id (INT, NULLABLE)
- boat_id (INT, NULLABLE)

## 🚀 Quick Start

### 1. Verify Database
```bash
cd server
npm run verify-db
```

### 2. Start Backend
```bash
cd server
npm start
```

### 3. Start Frontend
```bash
cd client
npm start
```

## 📝 Available Commands

### Server Commands
```bash
cd server

npm start          # Start server
npm run dev        # Start with auto-reload
npm run verify-db  # Verify database connection
```

### Client Commands
```bash
cd client

npm start          # Start development server
npm run build      # Build for production
npm test           # Run tests
```

## 🔧 Configuration Files

### Server
- **config.js** - Main configuration (database, firebase, etc.)
- **server/package.json** - Server dependencies

### Client
- **client/.env** - Firebase credentials (create from .env.example)
- **client/package.json** - Client dependencies

## 📊 Data Flow

```
ESP32 Hardware
    ↓
Firebase Realtime Database
    ↓
React Frontend (client/)
    ↓
Node.js Backend (server/)
    ↓
MariaDB (position_logs table)
```

## 🧹 Cleaned Up

### Removed Files:
- ❌ Old root-level HTML/CSS/JS files
- ❌ Unused utils/ directory
- ❌ Unused services/ directory
- ❌ Unused pages/ directory
- ❌ server/.env.example (using config.js instead)
- ❌ services/database.js (abstract class)
- ❌ services/mariadb.js (duplicate implementation)
- ❌ Redundant documentation files
- ❌ Complex table compatibility checker

### Simplified:
- ✅ Single config file (config.js)
- ✅ One database connection file
- ✅ One documentation file for database setup
- ✅ Clean directory structure
- ✅ No .env files needed for server

## 📚 Documentation

- **README.md** - Main project documentation
- **DATABASE_SETUP.md** - Database connection guide
- **ESP32_INTEGRATION.md** - Hardware integration guide
- **CHANGES_SUMMARY.md** - Project change log
- **PROJECT_STRUCTURE.md** - This file

## 🎯 Development Workflow

1. **Configure** - Edit config.js with your settings
2. **Verify** - Run `npm run verify-db` to test connection
3. **Develop** - Start server and client
4. **Test** - Use simulation mode or connect ESP32
5. **Deploy** - Build client and run in production

## ✅ Clean & Simple

- Single configuration file
- No environment variables needed for server
- Clear separation of frontend/backend
- Minimal documentation
- Easy to understand and maintain
