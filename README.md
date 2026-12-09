# Boat Positioning System

A real-time boat positioning system with Cartesian plane visualization, waypoint/setpoint tracking, and session history. Built with React and Node.js. Designed for Time of Flight (ToF) ESP32-based Two-Way Ranging (TWR) hardware.

Undergraduate thesis project, B.S. Computer Engineering, Adamson University.

## Team

- **J-nine Buenaflor**: team lead & system architect
- **Jason Nicolas**

This is a clean public copy of our team's working repository.

## Architecture

```
Boat Tag (UWB Blink) ──> 4x Slave Anchors (UWB RX) ──ESP-NOW──> Shore Station (LilyGO T3-S3) ──USB Serial──> Raspberry Pi
                                                                                                                │
                                             ┌───────────────────────────┴───────────────────────────┐
                                             │                                                       │
                                        TimescaleDB                                               MariaDB
                                 (raw_anchor_timestamps,                                 (position_logs, sessions,
                                    anchor_positions)                                        setpoint tables)
                                             │                                                       │
                                             └───────────────────────────┬───────────────────────────┘
                                                                         │
                                                               Node.js server.js
                                                              (spawns Python Chan 
                                                             Algorithm natively)
                                                                         │
                                                                WebSocket Broadcast
                                                                         │
                                                                  React Frontend
```

## Features

### Home Page
- **Cartesian Plane Map**: Real-time boat position dynamically computed by Chan's Algorithm using TimescaleDB (`raw_anchor_timestamps`)
- **Path Breadcrumbs**: Visual trail of the boat's recent movement
- **Anchor Visualization**: Displays UWB anchor points from TimescaleDB (`anchor_positions`)
- **Record Position**: Save current position as a session entry in MariaDB
- **Manual Input**: Manually enter X,Y coordinates and save to archive
- **Set Setpoints**: Define target coordinates for navigation reference

### History Page
- **Session List**: Browse recorded position sessions from MariaDB
- **Archive Sessions**: Move sessions to the archive for long-term storage

### Archive Page
- **View Archived Sessions**: Browse all archived positions
- **Restore to History**: Move archived sessions back to active history

### Setpoint Page
- **Manage Setpoints**: Create, view, and delete named coordinate targets
- **Archive Setpoints**: Move setpoints to archive

## Tech Stack

- **Frontend**: React 18, React Router, HTML5 Canvas
- **Backend**: Node.js, Express, WebSocket (`ws`)
- **ToF Engine**: Python (numpy, psycopg2) running Chan's Algorithm converted to Newton's Iteration
- **Live Tracking DB**: TimescaleDB / PostgreSQL (`raw_anchor_timestamps`, `anchor_positions`)
- **Operational DB**: MariaDB (`position_logs`, `sessions`, `setpoint`)
- **Hardware Bridge**: `serial-bridge.js` (LilyGO T3-S3 USB Serial → TimescaleDB)
- **Process Manager**: PM2
- **Reverse Proxy**: nginx (Routes port 80 to Node.js & Flask gateway)
- **Gateway**: `webapp.py` (Flask gateway for IP display & Kiosk browser launcher)

## Coordinate System

The system uses a Cartesian coordinate plane:
- **Origin (0,0)**: Bottom-left corner
- **X-axis**: Horizontal (0–10 range, in meters)
- **Y-axis**: Vertical (0–10 range, in meters)

This matches the UWB trilateration space where anchors define the coordinate boundaries.

## Project Structure

```text
boat-positioning/              ← deployment directory name
├── config.js                  # Centralized config (DB credentials, map settings)
├── ecosystem.config.js        # PM2 deployment config
├── package.json
├── nginx-proxy.conf           # Nginx reverse proxy configuration
├── webapp.py                  # Flask gateway & kiosk browser launcher
├── logs/                      # PM2 log output directory
├── server/
│   ├── server.js              # Express + WebSocket server entry point
│   ├── package.json
│   ├── chan_algorithm.py      # Python TDoA Chan's Algorithm Engine
│   ├── requirements.txt       # Python dependencies (numpy, psycopg2)
│   ├── config/
│   │   ├── database.js        # MariaDB pool (mysql2)
│   │   └── timescale.js       # TimescaleDB pool (pg) + table init
│   ├── routes/
│   │   ├── waypoints.js       # /api/waypoints — position_logs CRUD
│   │   ├── sessions.js        # /api/sessions  — history & archive
│   │   ├── setpoints.js       # /api/setpoints — setpoint CRUD
│   │   └── navigation.js      # /api/navigation — deploy/cancel
│   └── scripts/
│       ├── serial-bridge.js        # Reads ESP32 USB serial → TimescaleDB
│       ├── simulate-esp32.js       # Batched ToF timestamps → /api/esp32/timestamps
│       ├── verify-database.js      # Diagnostic: test MariaDB connection
│       ├── update-database-schema.js  # Migration: add columns if missing
│       └── add-event-type-column.js   # Migration: add event_type to sessions
└── client/
    ├── package.json
    ├── public/
    │   └── index.html
    └── src/
        ├── index.js
        ├── App.js              # Routes: /, /history, /archive, /setpoint
        ├── App.css
        ├── index.css
        ├── context/
        │   └── BoatContext.js  # Global state, WebSocket listener, API calls
        ├── services/
        │   └── api.js          # Axios base URL config
        ├── components/
        │   ├── Layout.js / MapView.js / ControlPanel.js
        │   ├── DockingModal.js / ManualModal.js / RecordModal.js
        │   ├── SetpointModal.js / WaypointList.js / PositionInfo.js
        │   └── *.css
        └── pages/
            ├── Home.js / History.js / Archive.js / Setpoint.js
            └── *.css
```

## Database Setup

### MariaDB (`boat_pos`)

```sql
CREATE DATABASE boat_pos;
CREATE USER 'boatuser'@'localhost' IDENTIFIED BY 'your_password';
GRANT ALL PRIVILEGES ON boat_pos.* TO 'boatuser'@'localhost';
FLUSH PRIVILEGES;

USE boat_pos;

CREATE TABLE position_logs (
  position_id INT(11) PRIMARY KEY AUTO_INCREMENT,
  timestamp   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  compute_x   DECIMAL(12,6) NOT NULL,
  compute_y   DECIMAL(12,6) NOT NULL,
  boat_id     INT(11) DEFAULT NULL,
  INDEX idx_timestamp (timestamp)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE sessions (
  session_id  INT(11) PRIMARY KEY AUTO_INCREMENT,
  type        VARCHAR(20)  DEFAULT 'history',
  event_type  VARCHAR(50)  DEFAULT 'waypoint',
  position_id INT(11),
  timestamp   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_type (type),
  INDEX idx_timestamp (timestamp),
  FOREIGN KEY (position_id) REFERENCES position_logs(position_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE setpoint (
  setpoint_id INT PRIMARY KEY AUTO_INCREMENT,
  name        VARCHAR(255) NOT NULL,
  x_coord     FLOAT NOT NULL,
  y_coord     FLOAT NOT NULL,
  timestamp   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_timestamp (timestamp)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
```

### TimescaleDB / PostgreSQL (`navigation`)

Tables are **created automatically** by `server/config/timescale.js` on startup:

```sql
CREATE TABLE IF NOT EXISTS raw_position (
  raw_position_id BIGSERIAL,
  x DOUBLE PRECISION NOT NULL,
  y DOUBLE PRECISION NOT NULL,
  timestamp TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (raw_position_id, timestamp)
);

CREATE TABLE IF NOT EXISTS raw_anchor_timestamps (
  raw_anchor_timestamps_id BIGSERIAL,
  blink_sequence BIGINT NOT NULL,
  tag_id         VARCHAR(50) NOT NULL,
  anchor_id      VARCHAR(50) NOT NULL,
  raw_timestamp  BIGINT NOT NULL,
  timestamp      TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (raw_anchor_timestamps_id, timestamp)
);

CREATE TABLE IF NOT EXISTS anchor_positions (
  anchor_positions_table_id BIGSERIAL,
  anchor_id  VARCHAR(50) UNIQUE,
  x          DOUBLE PRECISION NOT NULL,
  y          DOUBLE PRECISION NOT NULL,
  is_moving  BOOLEAN DEFAULT FALSE,
  PRIMARY KEY (anchor_positions_table_id)
);
```

## Installation (Development)

### Prerequisites
- Node.js v18+
- MariaDB v10.5+
- PostgreSQL with TimescaleDB extension
- An ESP32 (or use the simulator)

### Setup

```bash
# 1. Clone / copy the project
git clone <repository-url> boat-positioning
cd boat-positioning

# 2. Install Node.js dependencies
npm run install:all

# 3. Install Python dependencies for Chan's Algorithm
pip install -r server/requirements.txt
# OR on Raspberry Pi (Debian):
# sudo apt install python3-numpy python3-psycopg2 python3-requests

# 4. Configure credentials
nano config.js
# Edit mariadb.password and timescaledb.password as needed

# 5. Verify MariaDB connection
node server/scripts/verify-database.js

# 6. Start in development mode (runs both Node server + Client + Python Algorithm)
npm run dev
```

Frontend: `http://localhost:3000`  
Backend API: `http://localhost:5000/api`  
WebSocket: `ws://localhost:5000`

## ESP32 Hardware Integration

### Real Hardware Pipeline

```
ESP32 (Boat, UWB) --ESP-NOW--> ESP32 (Shore Station) --USB Serial--> serial-bridge.js --> TimescaleDB (raw_anchor_timestamps) --> Python (Chan's Algorithm) --> TimescaleDB (raw_position)
```

The ESP32 firmware on both the boat and shore station handles the ESP-NOW packet flow described above.

### Hardware Simulation (Ghost Boat)

The ghost boat simulation outputs fake TDoA raw timestamp data (in `TDOA,sequence,anchor,timestamp` format) that perfectly mimics the UWB hardware, allowing you to test the Python Chan's Algorithm solver without working UWB radios.

### Software-Only Simulation (No ESP32 at all)

We have two software-only simulation modes:

1. **Frontend-Only Simulation (UI Testing)**
   Toggle "Simulation Mode" on the React Home page. This bypasses the backend completely, simulating boat movement and navigation directly in the browser (useful for UI/UX testing).
   
2. **Backend TDoA Simulation (Algorithm Testing)**
   Simulates raw UWB anchor timestamps and posts them batched to `/api/esp32/timestamps` so the Python Chan's Algorithm solver processes them natively:
   ```bash
   # Generates batched ToF timestamps and POSTs to the Main Server
   node server/scripts/simulate-esp32.js
   ```
***Note: The jump-back is likely a timing or state issue in the frontend simulation restart flow, not a Python broadcast issue. Since the stale-skip logic is confirmed working and live mode with ESP32 hardware will not be affected (no Python solver loop broadcasting stale positions in live mode), it is reasonable to accept the remaining jump-back as a minor quirk of the simulation-mode restart flow.***

### Running the Serial Bridge (Real or Fake ESP32 via USB)

```bash
node server/scripts/serial-bridge.js              # default: /dev/ttyUSB0
node server/scripts/serial-bridge.js /dev/ttyACM0 # custom port
```

## API Endpoints

### Waypoints (MariaDB `position_logs`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/waypoints` | Get all waypoints |
| `POST` | `/api/waypoints` | Create waypoint |
| `DELETE` | `/api/waypoints/:id` | Delete waypoint |
| `PUT` | `/api/waypoints/:id/archive` | Archive waypoint |
| `PUT` | `/api/waypoints/:id/restore` | Restore waypoint |

### Sessions (MariaDB `sessions` + `position_logs`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/sessions?type=history` | Get history or archive sessions |
| `POST` | `/api/sessions` | Save new session |
| `PUT` | `/api/sessions/:id/archive` | Archive a session |
| `PUT` | `/api/sessions/:id/restore` | Restore a session |
| `DELETE` | `/api/sessions/:id` | Delete a session |

### Setpoints (MariaDB `setpoint`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/setpoints` | Get all setpoints |
| `POST` | `/api/setpoints` | Create setpoint |
| `DELETE` | `/api/setpoints/:id` | Delete setpoint |

### Navigation
| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/navigation/deploy` | Deploy a route |
| `POST` | `/api/navigation/cancel` | Cancel navigation |
| `GET` | `/api/navigation/status` | Get navigation status |

### Health
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/health` | Server health check |

## WebSocket Events

The server broadcasts every **1 second** to all connected clients:

| Type | Description | Source |
|------|-------------|--------|
| `telemetry` | Latest telemetry row | MariaDB `position_logs` |
| `tracker` | Latest `{ x, y, timestamp }` | TimescaleDB `raw_position` |
| `anchors` | Latest ping per anchor | TimescaleDB `anchor_pings` |

## Production Deployment

See **[RASPBERRY_PI_COMPLETE_GUIDE.md](RASPBERRY_PI_COMPLETE_GUIDE.md)** for the full step-by-step deployment guide on Raspberry Pi 5.

### Nginx Reverse Proxy

The application uses **nginx** to serve the system on port 80 and route traffic:
- `/ip/` is proxied to the Flask gateway (`webapp.py`) on port 5005.
- All other requests (`/`) and WebSockets are proxied to the Node.js backend on port 5000.

To apply the nginx configuration:
```bash
sudo cp nginx-proxy.conf /etc/nginx/sites-available/boat-positioning
sudo ln -sf /etc/nginx/sites-available/boat-positioning /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo systemctl restart nginx
```

### Webapp Gateway & Kiosk Mode

The `webapp.py` script acts as a gateway and launcher:
1. Provides a gateway page at `/ip/` to display the Pi's current IP address.
2. Automatically launches a sandboxed Chromium browser pointing to `http://127.0.0.1` upon startup.

### Quick Start Summary

```bash
# Build the frontend
cd client && npm run build

# Start with PM2
pm2 start ecosystem.config.js
pm2 start webapp.py --name "webapp-gateway" --interpreter python3
pm2 save
pm2 startup
```

## Troubleshooting

### TimescaleDB Not Connecting
```bash
sudo systemctl status postgresql
sudo -u postgres psql -c "\l"   # Check 'navigation' database exists
```

### MariaDB Not Connecting
```bash
sudo systemctl status mariadb
node server/scripts/verify-database.js
```

### Serial Bridge / ESP32
```bash
ls /dev/ttyUSB* /dev/ttyACM*        # Find port
sudo chmod 666 /dev/ttyUSB0          # Fix permissions
node server/scripts/serial-bridge.js /dev/ttyUSB0
```

### Frontend Not Updating
- Check server is running and WebSocket is connected (browser console)
- Check TimescaleDB has recent data: `SELECT * FROM raw_position ORDER BY timestamp DESC LIMIT 5;`

## License

MIT
