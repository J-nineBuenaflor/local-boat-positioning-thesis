# Raspberry Pi 5 — Complete Deployment Guide
## Boat Positioning System · 24/7 Local Deployment
### Deployment Path: `/home/group7-thesis/boat-positioning`

---

## Table of Contents
1. [Prerequisites Installation](#1-prerequisites-installation)
2. [Database Setup](#2-database-setup)
3. [Project Setup](#3-project-setup)
4. [Configuration Files](#4-configuration-files)
5. [nginx Configuration](#5-nginx-configuration)
6. [PM2 Setup](#6-pm2-setup)
7. [ESP32 Hardware Bridge](#7-esp32-hardware-bridge)
8. [Testing & Verification](#8-testing--verification)
9. [Automatic Backups](#9-automatic-backups)
10. [Maintenance](#10-maintenance)
11. [Troubleshooting](#11-troubleshooting)

---

## 1. Prerequisites Installation

### Update System
```bash
sudo apt update && sudo apt upgrade -y
```

### Install Node.js 18+
```bash
curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash -
sudo apt install -y nodejs

# Verify
node --version   # Should show v18+
npm --version
```

### Install MariaDB
```bash
sudo apt install -y mariadb-server mariadb-client
sudo systemctl start mariadb
sudo systemctl enable mariadb
sudo systemctl status mariadb
```

### Install PostgreSQL + TimescaleDB
```bash
# Add TimescaleDB repository
sudo apt install -y gnupg postgresql-common apt-transport-https lsb-release wget
sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh

# Install TimescaleDB (for PostgreSQL 16)
sudo apt install -y postgresql-16
sudo apt install -y timescaledb-2-postgresql-16

# Enable TimescaleDB
sudo timescaledb-tune --quiet --yes

# Start and enable
sudo systemctl start postgresql
sudo systemctl enable postgresql
sudo systemctl status postgresql
```

> **Note:** If PostgreSQL 16 is not available, substitute `14` or `15` in the commands above.

### Install nginx
```bash
sudo apt install -y nginx
sudo systemctl start nginx
sudo systemctl enable nginx
sudo systemctl status nginx
```

### Install PM2
```bash
sudo npm install -g pm2
pm2 --version
```

---

## 2. Database Setup

### 2A. MariaDB — Operational Data

#### Secure Installation
```bash
sudo mysql_secure_installation
```
Answer the prompts:
- Set root password: `your_password` (or your choice)
- Remove anonymous users: `Y`
- Disallow root login remotely: `Y`
- Remove test database: `Y`
- Reload privilege tables: `Y`

#### Create Database, User, and Tables
```bash
sudo mysql -u root -p
```

Run these SQL commands:

```sql
-- Create database and user
CREATE DATABASE boat_pos;
CREATE USER 'boatuser'@'localhost' IDENTIFIED BY 'your_password';
GRANT ALL PRIVILEGES ON boat_pos.* TO 'boatuser'@'localhost';
FLUSH PRIVILEGES;

USE boat_pos;

-- Stores raw position readings
CREATE TABLE position_logs (
  position_id  INT(11) PRIMARY KEY AUTO_INCREMENT,
  timestamp    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  compute_x    FLOAT NOT NULL,
  compute_y    FLOAT NOT NULL,
  boat_id      INT(11) DEFAULT NULL,
  INDEX idx_timestamp (timestamp)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Stores history and archive sessions linked to position_logs
CREATE TABLE sessions (
  session_id   INT(11) PRIMARY KEY AUTO_INCREMENT,
  type         VARCHAR(20) DEFAULT 'history',   -- 'history' or 'archive'
  event_type   VARCHAR(50) DEFAULT 'waypoint',
  position_id  INT(11),
  timestamp    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_type (type),
  INDEX idx_timestamp (timestamp),
  FOREIGN KEY (position_id) REFERENCES position_logs(position_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Stores named target coordinates
CREATE TABLE setpoint (
  setpoint_id  INT PRIMARY KEY AUTO_INCREMENT,
  name         VARCHAR(255) NOT NULL,
  x_coord      FLOAT NOT NULL,
  y_coord      FLOAT NOT NULL,
  timestamp    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_timestamp (timestamp)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Verify
SHOW TABLES;
-- Should show: position_logs, sessions, setpoint

EXIT;
```

#### Test Connection
```bash
mysql -u boatuser -p boat_pos
# Password: your_password
# Type: SHOW TABLES;
# Type: EXIT;
```

---

### 2B. TimescaleDB — Real-Time Tracking Data

> **Tables are created automatically** by the server on first start. You only need to create the database and user.

```bash
sudo -u postgres psql
```

```sql
-- Create database and user
CREATE DATABASE navigation;
CREATE USER boatuser WITH ENCRYPTED PASSWORD 'your_password';
GRANT ALL PRIVILEGES ON DATABASE navigation TO boatuser;

-- Connect to the new database
\c navigation

-- Enable TimescaleDB extension
CREATE EXTENSION IF NOT EXISTS timescaledb;

-- Grant schema permissions
GRANT ALL ON SCHEMA public TO boatuser;

\q
```

#### Test Connection
```bash
psql -h localhost -U boatuser -d navigation -c "SELECT version();"
# Password: your_password
```

---

## 3. Project Setup

### Create Project Directory
```bash
sudo mkdir -p /home/group7-thesis/boat-positioning
sudo chown -R $USER:$USER /home/group7-thesis/boat-positioning
```

### Copy Project Files

Transfer your project files from development to `/home/group7-thesis/boat-positioning/`.

Options:

```bash
# Option A: SCP from another machine
scp -r /path/to/boat-positioning-firebase/* group7-thesis@<pi-ip>:/home/group7-thesis/boat-positioning/

# Option B: rsync
rsync -avz /path/to/boat-positioning-firebase/ group7-thesis@<pi-ip>:/home/group7-thesis/boat-positioning/

# Option C: Git
git clone <your-repo-url> /home/group7-thesis/boat-positioning
```

### Install Dependencies

```bash
# Server dependencies
cd /home/group7-thesis/boat-positioning/server
npm install

# Client dependencies
cd /home/group7-thesis/boat-positioning/client
npm install
```

### Build React Frontend

```bash
cd /home/group7-thesis/boat-positioning/client
npm run build
```

Verify the build was created:
```bash
ls /home/group7-thesis/boat-positioning/client/build
# Should show: index.html, static/, etc.
```

### Create Logs Directory
```bash
mkdir -p /home/group7-thesis/boat-positioning/logs
```

---

## 4. Configuration Files

### Verify `config.js`

```bash
nano /home/group7-thesis/boat-positioning/config.js
```

Confirm these sections match exactly:

```javascript
// MariaDB — waypoints, sessions, setpoints
mariadb: {
    host: 'localhost',
    port: 3306,
    user: 'boatuser',
    password: 'your_password',
    database: 'boat_pos',
    table: 'position_logs',
    connectionLimit: 5,
    enabled: true
},

// TimescaleDB — live position tracking
timescaledb: {
    host: 'localhost',
    port: 5432,
    user: 'boatuser',
    password: 'your_password',
    database: 'navigation',
    connectionLimit: 5,
    enabled: true
},
```

Save if changed: `Ctrl+O`, `Enter`, `Ctrl+X`

### Verify `ecosystem.config.js`

```bash
cat /home/group7-thesis/boat-positioning/ecosystem.config.js
```

It should contain:

```javascript
module.exports = {
  apps: [{
    name: 'boat-positioning-server',
    script: './server/server.js',
    cwd: '/home/group7-thesis/boat-positioning',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '500M',
    env: {
      NODE_ENV: 'production',
      PORT: 5000
    },
    error_file: '/home/group7-thesis/boat-positioning/logs/server-error.log',
    out_file:   '/home/group7-thesis/boat-positioning/logs/server-out.log',
    log_file:   '/home/group7-thesis/boat-positioning/logs/server-combined.log',
    time: true
  }]
};
```

If the file is missing or wrong, create it:
```bash
nano /home/group7-thesis/boat-positioning/ecosystem.config.js
```

---

## 5. nginx Configuration

### Create Site Configuration

```bash
sudo nano /etc/nginx/sites-available/boat-positioning
```

Paste this content:

```nginx
server {
    listen 80;
    server_name localhost;

    # Serve the React production build
    root /home/group7-thesis/boat-positioning/client/build;
    index index.html;

    # Logs
    access_log /var/log/nginx/boat-positioning-access.log;
    error_log  /var/log/nginx/boat-positioning-error.log;

    # React SPA — serve index.html for all routes
    location / {
        try_files $uri $uri/ /index.html;
    }

    # Proxy REST API to Node.js backend
    location /api/ {
        proxy_pass http://localhost:5000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
        proxy_read_timeout 300s;
        proxy_connect_timeout 75s;
    }

    # WebSocket proxy
    location /ws {
        proxy_pass http://localhost:5000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
    }

    # Cache static assets (1 year)
    location ~* \.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot)$ {
        expires 1y;
        add_header Cache-Control "public, immutable";
    }

    # Gzip compression
    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types text/plain text/css text/xml text/javascript application/x-javascript application/xml+rss application/json;
}
```

Save: `Ctrl+O`, `Enter`, `Ctrl+X`

### Enable the Site

```bash
# Enable the site
sudo ln -s /etc/nginx/sites-available/boat-positioning /etc/nginx/sites-enabled/boat-positioning

# Disable default site
sudo rm -f /etc/nginx/sites-enabled/default

# Test configuration
sudo nginx -t
# Expected: "syntax is ok" and "test is successful"

# Reload nginx
sudo systemctl reload nginx
```

---

## 6. PM2 Setup

### Start the Application

```bash
cd /home/group7-thesis/boat-positioning
pm2 start ecosystem.config.js

# Check status
pm2 status
```

You should see `boat-positioning-server` with status **online**.

### Save PM2 Process List

```bash
pm2 save
```

### Enable PM2 Auto-Start on Boot

```bash
pm2 startup
```

This outputs a command like:
```
sudo env PATH=$PATH:/usr/bin /usr/lib/node_modules/pm2/bin/pm2 startup systemd -u group7-thesis --hp /home/group7-thesis
```

**Copy and run that exact command**, then run:
```bash
pm2 save
```

---

## 7. ESP32 Hardware Bridge

The `serial-bridge.js` script reads `X,Y` position data from the ESP32 shore station over USB Serial and inserts it into TimescaleDB.

### Identify the Serial Port

```bash
ls /dev/ttyUSB* /dev/ttyACM*
```

### Set Serial Port Permissions

```bash
sudo chmod 666 /dev/ttyUSB0
# Or add your user to the dialout group (permanent):
sudo usermod -aG dialout $USER
# (Requires logout/login to take effect)
```

### Run the Serial Bridge

```bash
# In a separate terminal or as a background PM2 process:
node /home/group7-thesis/boat-positioning/server/scripts/serial-bridge.js /dev/ttyUSB0
```

### Add Serial Bridge to PM2 (Optional) // Already Added to the ecosystem.config.js to start along with PM2.

To run the bridge automatically alongside the server, add it to `ecosystem.config.js`:

```javascript
module.exports = {
  apps: [
    {
      name: 'boat-positioning-server',
      script: './server/server.js',
      cwd: '/home/group7-thesis/boat-positioning',
      // ... (existing config)
    },
    {
      name: 'serial-bridge',
      script: './server/scripts/serial-bridge.js',
      args: '/dev/ttyUSB0',
      cwd: '/home/group7-thesis/boat-positioning',
      instances: 1,
      autorestart: true,
      watch: false,
      env: { NODE_ENV: 'production' },
      error_file: '/home/group7-thesis/boat-positioning/logs/serial-error.log',
      out_file:   '/home/group7-thesis/boat-positioning/logs/serial-out.log',
    }
  ]
};
```

Then:
```bash
pm2 restart ecosystem.config.js
pm2 save
```

### Fake Data Options (No Working Hardware)

#### Option A — Direct USB ESP32 (Single ESP32, No ESP-NOW)
Flash the **Direct USB sketch** from `ESP32_Fake_Data_Sending_Code.md` onto any ESP32. Plug it in via USB and run `serial-bridge.js` normally.

#### Option B — Software Only (No ESP32 at all)
```bash
node /home/group7-thesis/boat-positioning/server/scripts/simulate-esp32.js
```
Inserts fake circular movement directly into TimescaleDB every 1 second.

---

## 8. Testing & Verification

### Check All Services

```bash
pm2 status
sudo systemctl status nginx
sudo systemctl status mariadb
sudo systemctl status postgresql
```

All should show **active (running)** or **online**.

### Test API Health

```bash
curl http://localhost/api/health
# Expected: {"status":"ok","timestamp":"...","database":"connected"}
```

### Test MariaDB Connection

```bash
node /home/group7-thesis/boat-positioning/server/scripts/verify-database.js
```

### Test TimescaleDB

```bash
psql -h localhost -U boatuser -d navigation -c "SELECT COUNT(*) FROM raw_position;"
```

### Test from Browser

Open from any device on the same network:
```
http://<raspberry-pi-ip>
```

Get the Pi's IP:
```bash
hostname -I
```

### Check WebSocket

Open browser DevTools → Console. You should see WebSocket messages with `type: "tracker"` arriving every second when the serial bridge or simulator is running.

### Run Database Diagnostics

```bash
# Verify MariaDB tables
node /home/group7-thesis/boat-positioning/server/scripts/verify-database.js

# Check TimescaleDB recent data
psql -h localhost -U boatuser -d navigation \
  -c "SELECT * FROM raw_position ORDER BY timestamp DESC LIMIT 5;"
```

---

## 9. Automatic Backups

### Create Backup Script

```bash
nano /home/group7-thesis/boat-positioning/backup.sh
```

Paste:

```bash
#!/bin/bash
DATE=$(date +%Y%m%d_%H%M%S)
BACKUP_DIR="/home/group7-thesis/boat-positioning/backups"
DB_USER="boatuser"
DB_PASS="your_password"
DB_NAME="boat_pos"

mkdir -p $BACKUP_DIR

echo "Starting MariaDB backup at $(date)"
mysqldump -u $DB_USER -p$DB_PASS $DB_NAME > $BACKUP_DIR/boat_pos_$DATE.sql

if [ $? -eq 0 ]; then
    gzip $BACKUP_DIR/boat_pos_$DATE.sql
    echo "Backup completed: boat_pos_$DATE.sql.gz"
    # Keep only last 7 days
    find $BACKUP_DIR -name "boat_pos_*.sql.gz" -mtime +7 -delete
    echo "Old backups cleaned (kept last 7 days)"
else
    echo "Backup FAILED!"
    exit 1
fi

echo "Backup done at $(date)"
```

Save: `Ctrl+O`, `Enter`, `Ctrl+X`

### Make Executable and Test

```bash
chmod +x /home/group7-thesis/boat-positioning/backup.sh
/home/group7-thesis/boat-positioning/backup.sh
ls -lh /home/group7-thesis/boat-positioning/backups/
```

### Schedule Daily at 2 AM

```bash
crontab -e
```

Add at the end:
```
0 2 * * * /home/group7-thesis/boat-positioning/backup.sh >> /home/group7-thesis/boat-positioning/logs/backup.log 2>&1
```

---

## 10. Maintenance

### View Logs

```bash
# Node.js backend (PM2)
pm2 logs boat-positioning-server
pm2 logs boat-positioning-server --lines 100
pm2 logs boat-positioning-server --err

# Serial bridge (if running via PM2)
pm2 logs serial-bridge

# nginx
sudo tail -f /var/log/nginx/boat-positioning-access.log
sudo tail -f /var/log/nginx/boat-positioning-error.log

# Backup log
tail -f /home/group7-thesis/boat-positioning/logs/backup.log
```

### Restart Services

```bash
pm2 restart boat-positioning-server
pm2 restart serial-bridge          # if configured
sudo systemctl reload nginx
sudo systemctl restart mariadb
sudo systemctl restart postgresql
```

### Monitor Resources

```bash
pm2 monit         # PM2 dashboard
htop              # System resources
df -h             # Disk space
vcgencmd measure_temp  # CPU temperature (Raspberry Pi)
```

### Update Application

```bash
# 1. Copy new files to the Pi

# 2. Install any new server dependencies
cd /home/group7-thesis/boat-positioning/server && npm install

# 3. Rebuild React frontend if client files changed
cd /home/group7-thesis/boat-positioning/client && npm run build

# 4. Restart backend
pm2 restart boat-positioning-server

# 5. Reload nginx if config changed
sudo systemctl reload nginx
```

### Restore Database from Backup

```bash
# List backups
ls -lh /home/group7-thesis/boat-positioning/backups/

# Restore (replace YYYYMMDD_HHMMSS with actual date)
gunzip -c /home/group7-thesis/boat-positioning/backups/boat_pos_YYYYMMDD_HHMMSS.sql.gz \
  | mysql -u boatuser -p boat_pos
```

---

## 11. Troubleshooting

### Can't Access from Browser

```bash
# Check all services
pm2 status
sudo systemctl status nginx mariadb postgresql

# Get Pi IP
hostname -I

# Test API locally
curl http://localhost/api/health

# Check firewall
sudo ufw status
# If blocking port 80:
sudo ufw allow 80/tcp
```

### 502 Bad Gateway

```bash
pm2 status                             # Is the server online?
pm2 logs boat-positioning-server --lines 50
sudo lsof -i :5000                     # Is port 5000 in use?
pm2 restart boat-positioning-server
```

### MariaDB Connection Failed

```bash
sudo systemctl status mariadb
mysql -u boatuser -p boat_pos          # Test credentials manually
node /home/group7-thesis/boat-positioning/server/scripts/verify-database.js
nano /home/group7-thesis/boat-positioning/config.js  # Check credentials
sudo systemctl restart mariadb
```

### TimescaleDB Connection Failed

```bash
sudo systemctl status postgresql
psql -h localhost -U boatuser -d navigation -c "SELECT 1;"
# Check if 'navigation' database exists:
sudo -u postgres psql -c "\l"
# Check TimescaleDB extension:
sudo -u postgres psql -d navigation -c "SELECT * FROM pg_extension WHERE extname='timescaledb';"
```

### Serial Bridge Issues

```bash
ls /dev/ttyUSB* /dev/ttyACM*           # Find the correct port
sudo chmod 666 /dev/ttyUSB0             # Fix permissions
# Check data format from ESP32 (should be "X.XX,Y.YY\r\n"):
cat /dev/ttyUSB0                        # Raw serial output
```

### Frontend Not Showing Live Position

- Make sure server is running and WebSocket is connected (browser DevTools → Network → WS tab)
- Make sure `serial-bridge.js` or `simulate-esp32.js` is running and inserting into `raw_position`
- Check: `psql -h localhost -U boatuser -d navigation -c "SELECT * FROM raw_position ORDER BY timestamp DESC LIMIT 3;"`

### Application Not Starting

```bash
pm2 logs boat-positioning-server --lines 100

# Check dependencies
ls /home/group7-thesis/boat-positioning/server/node_modules

# Reinstall if needed
cd /home/group7-thesis/boat-positioning/server && rm -rf node_modules && npm install

# Check build exists
ls /home/group7-thesis/boat-positioning/client/build
# Rebuild if missing:
cd /home/group7-thesis/boat-positioning/client && npm run build
```

### Services Not Starting After Reboot

```bash
pm2 list
pm2 resurrect      # If list is empty

# Re-run startup hook if needed:
pm2 startup
# Copy and run the command it outputs
pm2 save

sudo systemctl enable nginx mariadb postgresql
```

---

## Quick Reference

### Key Paths
| Item | Path |
|------|------|
| Project root | `/home/group7-thesis/boat-positioning/` |
| Server entry | `server/server.js` |
| Config | `config.js` |
| PM2 config | `ecosystem.config.js` |
| PM2 logs | `logs/` |
| Client build | `client/build/` |
| nginx site | `/etc/nginx/sites-available/boat-positioning` |
| nginx logs | `/var/log/nginx/boat-positioning-*.log` |
| Backups | `backups/` |

### Credentials
| Service | User | Password | Database |
|---------|------|----------|----------|
| MariaDB | `boatuser` | `your_password` | `boat_pos` |
| TimescaleDB | `boatuser` | `your_password` | `navigation` |

### Ports
| Service | Port |
|---------|------|
| nginx (HTTP) | 80 |
| Node.js backend | 5000 (proxied by nginx) |
| PostgreSQL | 5432 |
| MariaDB | 3306 |

### Common Commands
```bash
# Status
pm2 status
sudo systemctl status nginx mariadb postgresql

# Restart all
pm2 restart boat-positioning-server
sudo systemctl reload nginx

# Logs
pm2 logs boat-positioning-server
sudo tail -f /var/log/nginx/boat-positioning-error.log

# Monitor
pm2 monit
hostname -I     # Get Pi IP address
vcgencmd measure_temp  # CPU temperature
```

---

## Deployment Checklist

- [ ] Node.js 18+ installed
- [ ] MariaDB installed and secured
- [ ] PostgreSQL + TimescaleDB installed
- [ ] nginx installed
- [ ] PM2 installed globally
- [ ] MariaDB database `boat_pos` created with 3 tables (`position_logs`, `sessions`, `setpoint`)
- [ ] TimescaleDB database `navigation` created with extension enabled
- [ ] Project files copied to `/home/group7-thesis/boat-positioning/`
- [ ] `npm install` run in `server/` and `client/`
- [ ] React frontend built (`client/build/` exists)
- [ ] `config.js` credentials verified
- [ ] `ecosystem.config.js` paths verified
- [ ] nginx site configured and enabled
- [ ] `sudo nginx -t` passes
- [ ] PM2 started: `pm2 start ecosystem.config.js`
- [ ] PM2 saved: `pm2 save`
- [ ] PM2 startup configured: `pm2 startup` + run the output command
- [ ] `curl http://localhost/api/health` returns `{"status":"ok",...}`
- [ ] Can access `http://<pi-ip>` from a browser on the same network
- [ ] ESP32 or simulator is running and inserting into TimescaleDB
- [ ] Live position updates visible on the map
- [ ] Backup script created, tested, and scheduled
- [ ] All services confirmed to start after reboot

---

## After Every Reboot

Everything starts automatically:
- ✅ MariaDB (systemd)
- ✅ PostgreSQL/TimescaleDB (systemd)
- ✅ nginx (systemd)
- ✅ Node.js backend (PM2)

Verify with:
```bash
pm2 list
sudo systemctl status nginx mariadb postgresql
```

Access your system:
```
http://<raspberry-pi-ip>
```

**🎉 Deployment complete! Your Boat Positioning System is running 24/7 on Raspberry Pi 5.**
