const path = require('path');

// Load environment variables from .env at the project root
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const waypointRoutes = require('./routes/waypoints');
const navigationRoutes = require('./routes/navigation');
const sessionsRoutes = require('./routes/sessions');
const setpointsRoutes = require('./routes/setpoints');
const { initializeDatabase } = require('./config/database');
const { initializeTimescaleDB, getLatestTrackerPosition, getAllAnchorPositions } = require('./config/timescale');
const { spawn } = require('child_process');
const requireApiKey = require('./middleware/auth');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT;

// CORS middleware - only allow configured origins
const corsOrigins = (process.env.CORS_ORIGINS)
.split(',')
.map((o) => o.trim())
.filter(Boolean);

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && !corsOrigins.includes(origin)) {
    return res.status(403).json({ error: 'CORS origin not allowed' });
  }
  res.setHeader('Access-Control-Allow-Origin', corsOrigins[0]);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-api-key');
  next();
});
app.use(express.json());

// Initialize database
console.log('🚀 Starting Boat Positioning Server...\n');

initializeDatabase()
.then(() => {
  console.log('✅ MariaDB ready for standard operations and live telemetry\n');
})
.catch(err => {
  console.error('❌ MariaDB initialization failed');
  console.error('Server will continue but database and telemetry features will not work\n');
});

initializeTimescaleDB()
.then(() => {
  console.log('✅ TimescaleDB ready for real-time tracking\n');
})
.catch(err => {
  console.error('❌ TimescaleDB initialization failed');
  console.error('Real-time tracking features will be unavailable\n');
});

// Serve React static files
app.use(express.static(path.join(__dirname, '../client/build')));

// =======================================================
// SIMULATION TARGET TRACKING (For ghostboat simulation navigation)
// =======================================================
let simCurrentTarget = { x: 0.0, y: -1.67 };

app.post('/api/navigation/sim-target', (req, res) => {
  const { x, y } = req.body;
  if (x !== undefined && y !== undefined) simCurrentTarget = { x, y };
  res.status(200).json({ success: true });
});

app.get('/api/navigation/current-target', (req, res) => {
  res.json(simCurrentTarget);
});

// Routes
app.use('/api/waypoints', waypointRoutes);
app.use('/api/navigation', navigationRoutes);
app.use('/api/sessions', sessionsRoutes);
app.use('/api/setpoints', setpointsRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    database: 'connected'
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Something went wrong!' });
});

// =======================================================
// WEBSOCKET SERVER & SHARED CACHES
// =======================================================
let lastAnchorsString = null;
let lastStatusString = null;

// Remember the latest custom live anchors so toggling Simulation -> Live preserves them
let liveAnchorsCache = [
  { anchor_id: 'anchor_1', x: 0.0, y: 0.0 },
  { anchor_id: 'anchor_2', x: -2.5, y: 0.0 },
  { anchor_id: 'anchor_3', x: 0.0, y: 3.0 }
];

const wss = new WebSocket.Server({ server });

function broadcastWs(payloadString) {
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payloadString);
    }
  });
}

wss.on('connection', (ws) => {
  console.log('🔌 New WebSocket client connected');

  if (lastAnchorsString && ws.readyState === WebSocket.OPEN) {
    ws.send(lastAnchorsString);
  }
  if (lastStatusString && ws.readyState === WebSocket.OPEN) {
    ws.send(lastStatusString);
  }

  ws.on('close', () => {
    console.log('🔌 WebSocket client disconnected');
  });
});

// =======================================================
// TELEMETRY INGESTION ENDPOINT (For the Serial Bridge)
// =======================================================
const { Pool } = require('pg');
const CONFIG = require('../config');
const telemetryPool = new Pool(CONFIG.timescaledb);

app.post('/api/telemetry', requireApiKey(), async (req, res) => {
  const { x, y, heading } = req.body;

  if (typeof x !== 'number' || typeof y !== 'number') {
    return res.status(400).json({ error: 'x and y must be numbers' });
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return res.status(400).json({ error: 'x and y must be finite numbers' });
  }
  if (x < -1e6 || x > 1e6 || y < -1e6 || y > 1e6) {
    return res.status(400).json({ error: 'x and y out of valid bounds' });
  }
  if (heading !== undefined && (typeof heading !== 'number' || !Number.isFinite(heading) || heading < 0 || heading > 360)) {
    return res.status(400).json({ error: 'heading must be a number between 0 and 360' });
  }

  if (Math.random() < 0.05) {
    console.log(`🧠 [Telemetry] Solved Position: X=${x.toFixed(2)}, Y=${y.toFixed(2)}, Heading=${heading}°`);
  }

  const trackerString = JSON.stringify({ type: 'tracker', data: { x, y, heading } });
  broadcastWs(trackerString);

  try {
    await telemetryPool.query('INSERT INTO raw_position (x, y) VALUES ($1, $2)', [x, y]);
    res.status(200).json({ success: true });
  } catch (error) {
    console.error('Database insertion error:', error.message);
    res.status(500).json({ error: 'Database error' });
  }
});

// =======================================================
// HARDWARE STATUS INGESTION (Compass Cal, Offset, Arrival)
// =======================================================
app.post('/api/hardware/status', requireApiKey(), (req, res) => {
  const { calSys, calMag, headingOffset, targetReached, isEStop } = req.body || {};
  if (!Number.isFinite(calSys) || !Number.isFinite(calMag) || !Number.isFinite(headingOffset)) {
    return res.status(400).json({ error: 'Invalid hardware status payload' });
  }

  const payload = {
    type: 'hardware-status',
    data: {
      calSys,
      calMag,
      headingOffset,
      targetReached: Boolean(targetReached),
      isEStop: Boolean(isEStop),
      timestamp: Date.now()
    }
  };
  lastStatusString = JSON.stringify(payload);
  broadcastWs(lastStatusString);
  res.status(200).json({ success: true });
});

// =======================================================
// HARDWARE COMMAND FORWARDING (React GUI -> Serial Bridge)
// =======================================================
async function forwardToBridge(endpoint, body = null) {
  const options = { method: 'POST' };
  if (body !== null) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  return fetch(`http://localhost:5001${endpoint}`, options);
}

app.post('/api/hardware/emergency-stop', requireApiKey(), async (req, res) => {
  try {
    const response = await forwardToBridge('/write-estop');
    if (response.ok) res.status(200).json({ success: true });
    else res.status(503).json({ error: 'Bridge rejected command' });
  } catch (error) {
    console.error('Bridge communication failed. Is serial-bridge.js running?');
    res.status(503).json({ error: 'Serial Bridge Offline' });
  }
});

app.post('/api/hardware/navigate', requireApiKey(), async (req, res) => {
  try {
    const response = await forwardToBridge('/write-nav', req.body);
    if (response.ok) res.status(200).json({ success: true });
    else res.status(503).json({ error: 'Bridge rejected command' });
  } catch (error) {
    console.error('Bridge communication failed. Is serial-bridge.js running?');
    res.status(503).json({ error: 'Serial Bridge Offline' });
  }
});

app.post('/api/hardware/reset-uwb', requireApiKey(), async (req, res) => {
  try {
    const response = await forwardToBridge('/write-reset-uwb');
    if (response.ok) res.status(200).json({ success: true });
    else res.status(503).json({ error: 'Bridge rejected RESET_UWB command' });
  } catch (error) {
    console.error('Bridge communication failed on RESET_UWB');
    res.status(503).json({ error: 'Serial Bridge Offline' });
  }
});

app.post('/api/hardware/align-heading', requireApiKey(), async (req, res) => {
  const heading = req.body?.heading !== undefined ? Number(req.body.heading) : 0;
  if (!Number.isFinite(heading)) {
    return res.status(400).json({ error: 'heading must be a finite number' });
  }
  try {
    const response = await forwardToBridge('/write-align-heading', { heading });
    if (response.ok) res.status(200).json({ success: true, heading });
    else res.status(503).json({ error: 'Bridge rejected ALIGN_HDG command' });
  } catch (error) {
    console.error('Bridge communication failed on ALIGN_HDG');
    res.status(503).json({ error: 'Serial Bridge Offline' });
  }
});

app.post('/api/hardware/heading-offset', requireApiKey(), async (req, res) => {
  const offset = Number(req.body?.offset);
  if (!Number.isFinite(offset)) {
    return res.status(400).json({ error: 'offset must be a finite number' });
  }
  try {
    const response = await forwardToBridge('/write-heading-offset', { offset });
    if (response.ok) res.status(200).json({ success: true, offset });
    else res.status(503).json({ error: 'Bridge rejected HDG_OFFSET command' });
  } catch (error) {
    console.error('Bridge communication failed on HDG_OFFSET');
    res.status(503).json({ error: 'Serial Bridge Offline' });
  }
});

app.post('/api/hardware/calibration', requireApiKey(), async (req, res) => {
  const action = req.body?.action;
  const endpoint = action === 'clear' ? '/write-clear-cal' : action === 'save' ? '/write-save-cal' : null;
  if (!endpoint) {
    return res.status(400).json({ error: 'action must be "save" or "clear"' });
  }
  try {
    const response = await forwardToBridge(endpoint);
    if (response.ok) res.status(200).json({ success: true, action });
    else res.status(503).json({ error: 'Bridge rejected calibration command' });
  } catch (error) {
    console.error('Bridge communication failed on calibration command');
    res.status(503).json({ error: 'Serial Bridge Offline' });
  }
});

// Dynamic Anchor Update: saves to TimescaleDB, broadcasts to GUI, and pushes to Boat Tag
app.post('/api/hardware/anchors', requireApiKey(), async (req, res) => {
  let a1x, a1y, a2x, a2y, a3x, a3y;

  if (Array.isArray(req.body?.anchors) && req.body.anchors.length === 3) {
    const byId = {};
    for (const a of req.body.anchors) {
      byId[a.anchor_id || a.id] = a;
    }
    const a1 = byId.anchor_1 || req.body.anchors[0];
    const a2 = byId.anchor_2 || req.body.anchors[1];
    const a3 = byId.anchor_3 || req.body.anchors[2];
    a1x = Number(a1.x); a1y = Number(a1.y);
    a2x = Number(a2.x); a2y = Number(a2.y);
    a3x = Number(a3.x); a3y = Number(a3.y);
  } else {
    a1x = Number(req.body?.a1x); a1y = Number(req.body?.a1y);
    a2x = Number(req.body?.a2x); a2y = Number(req.body?.a2y);
    a3x = Number(req.body?.a3x); a3y = Number(req.body?.a3y);
  }

  if (![a1x, a1y, a2x, a2y, a3x, a3y].every(Number.isFinite)) {
    return res.status(400).json({ error: 'All anchor coordinates must be finite numbers' });
  }

  const area2 = Math.abs((a2x - a1x) * (a3y - a1y) - (a2y - a1y) * (a3x - a1x));
  if (area2 < 0.05) {
    return res.status(400).json({ error: 'Anchors cannot be placed in a straight line (collinear)' });
  }

  const updatedAnchors = [
    { anchor_id: 'anchor_1', x: a1x, y: a1y },
    { anchor_id: 'anchor_2', x: a2x, y: a2y },
    { anchor_id: 'anchor_3', x: a3x, y: a3y }
  ];

  // 1. Save to TimescaleDB & broadcast immediately to all GUI clients
  try {
    for (const a of updatedAnchors) {
      await telemetryPool.query(
        `INSERT INTO anchor_positions (anchor_id, x, y, is_moving)
         VALUES ($1, $2, $3, FALSE)
         ON CONFLICT (anchor_id)
         DO UPDATE SET x = EXCLUDED.x, y = EXCLUDED.y`,
        [a.anchor_id, a.x, a.y]
      );
    }
    liveAnchorsCache = updatedAnchors;
    lastAnchorsString = JSON.stringify({ type: 'anchors', data: updatedAnchors });
    broadcastWs(lastAnchorsString);
  } catch (error) {
    console.error('Database anchor update error:', error.message);
    return res.status(500).json({ error: 'Database error saving anchors' });
  }

  // 2. Push to Boat Tag via Serial Bridge -> Shore Station -> ESP-NOW
  let hardwareSynced = false;
  try {
    const response = await forwardToBridge('/write-anchors', { a1x, a1y, a2x, a2y, a3x, a3y });
    hardwareSynced = response.ok;
  } catch (error) {
    console.warn('Anchors saved to DB, but Serial Bridge is offline.');
  }

  res.status(200).json({
    success: true,
    anchors: updatedAnchors,
    hardwareSynced,
    message: hardwareSynced
      ? 'Anchors updated on map and synced to Boat Tag flash.'
      : 'Anchors saved to map, but Shore Station is offline (click Save again when connected).'
  });
});

// =======================================================
// ESP32 ToF TIMESTAMP INGESTION (Batched per blink_sequence)
// =======================================================
app.post('/api/esp32/timestamps', async (req, res) => {
  const { blink_sequence, tag_id, records } = req.body;

  if (blink_sequence === undefined || !Array.isArray(records) || records.length < 3) {
    return res.status(400).json({ error: 'Missing blink_sequence or records (need >= 3 anchors)' });
  }

  if (tag_id === undefined || typeof tag_id !== 'string') {
    return res.status(400).json({ error: 'Missing or invalid tag_id' });
  }

  try {
    for (const record of records) {
      const { anchor_id, raw_timestamp } = record;
      if (anchor_id === undefined || raw_timestamp === undefined) {
        return res.status(400).json({ error: 'Each record must have anchor_id and raw_timestamp' });
      }
      if (typeof anchor_id !== 'string' || typeof raw_timestamp !== 'number' || !Number.isFinite(raw_timestamp)) {
        return res.status(400).json({ error: 'anchor_id must be string and raw_timestamp must be a finite number' });
      }
      await telemetryPool.query(
        `INSERT INTO raw_anchor_timestamps (blink_sequence, tag_id, anchor_id, raw_timestamp)
        VALUES ($1, $2, $3, $4)`,
        [blink_sequence, tag_id, anchor_id, raw_timestamp]
      );
    }
    res.status(200).json({ success: true, inserted: records.length });
  } catch (error) {
    console.error('ToF timestamp insertion error:', error.message);
    res.status(500).json({ error: 'Database error' });
  }
});

// =======================================================
// SEED DYNAMIC ANCHORS
// =======================================================
app.post('/api/anchors/seed', async (req, res) => {
  try {
    const mode = req.body?.mode;

    if (mode === 'simulation') {
      // Snapshot current live anchors before replacing with simulation geometry
      const existing = await telemetryPool.query(
        'SELECT anchor_id, x, y FROM anchor_positions ORDER BY anchor_id'
      );
      if (existing.rows.length === 3 && Number(existing.rows[0].x) !== -5) {
        liveAnchorsCache = existing.rows.map(r => ({
          anchor_id: r.anchor_id,
          x: Number(r.x),
          y: Number(r.y)
        }));
      }

      await telemetryPool.query('DELETE FROM anchor_positions');
      const anchorsToSeed = [
        { anchor_id: 'anchor_1', x: -5.0, y: -5.0 },
        { anchor_id: 'anchor_2', x: 5.0, y: -5.0 },
        { anchor_id: 'anchor_3', x: 0.0, y: 5.0 }
      ];
      for (const a of anchorsToSeed) {
        await telemetryPool.query(
          'INSERT INTO anchor_positions (anchor_id, x, y, is_moving) VALUES ($1, $2, $3, FALSE)',
          [a.anchor_id, a.x, a.y]
        );
      }
      return res.status(200).json({
        success: true,
        seeded: true,
        mode: 'simulation',
        anchors: anchorsToSeed
      });
    }

    // LIVE mode: keep existing custom live anchors if present (only seed if empty or switching from simulation)
    const existing = await telemetryPool.query(
      'SELECT anchor_id, x, y FROM anchor_positions ORDER BY anchor_id'
    );
    const isSimAnchors = existing.rows.length === 3 &&
      Number(existing.rows[0].x) === -5 &&
      Number(existing.rows[0].y) === -5;

    if (existing.rows.length === 3 && !isSimAnchors && !req.body?.force) {
      liveAnchorsCache = existing.rows.map(r => ({
        anchor_id: r.anchor_id,
        x: Number(r.x),
        y: Number(r.y)
      }));
      return res.status(200).json({
        success: true,
        seeded: false,
        mode: 'live',
        anchors: liveAnchorsCache
      });
    }

    for (const a of liveAnchorsCache) {
      await telemetryPool.query(
        `INSERT INTO anchor_positions (anchor_id, x, y, is_moving)
        VALUES ($1, $2, $3, FALSE)
        ON CONFLICT (anchor_id)
        DO UPDATE SET x = EXCLUDED.x, y = EXCLUDED.y`,
        [a.anchor_id, a.x, a.y]
      );
    }

    res.status(200).json({
      success: true,
      seeded: true,
      mode: 'live',
      anchors: liveAnchorsCache
    });
  } catch (error) {
    console.error('Anchor seed error:', error.message);
    res.status(500).json({ error: 'Database error' });
  }
});

// =======================================================
// GET ANCHORS & BOUNDS
// =======================================================
app.get('/api/anchors', async (req, res) => {
  try {
    const result = await telemetryPool.query(
      'SELECT anchor_id, x, y FROM anchor_positions ORDER BY anchor_id'
    );
    res.status(200).json(result.rows);
  } catch (error) {
    console.error('Anchor fetch error:', error.message);
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/api/anchors/bounds', async (req, res) => {
  try {
    const result = await telemetryPool.query(
      'SELECT MIN(x) as min_x, MAX(x) as max_x, MIN(y) as min_y, MAX(y) as max_y FROM anchor_positions'
    );
    res.status(200).json(result.rows[0]);
  } catch (error) {
    console.error('Anchor bounds fetch error:', error.message);
    res.status(500).json({ error: 'Database error' });
  }
});

// =======================================================
// SIMULATION CONTROL (Start/Stop simulate-esp32.js natively)
// =======================================================
let simulateProcess = null;

app.post('/api/simulation/start', async (req, res) => {
  if (simulateProcess) {
    return res.status(400).json({ success: false, message: 'Simulation already running' });
  }

  const scriptPath = path.join(__dirname, 'scripts/simulate-esp32.js');

  try {
    simulateProcess = spawn('node', [scriptPath]);
  } catch (err) {
    console.error('Failed to spawn simulate-esp32.js:', err.message);
    return res.status(500).json({ success: false, message: 'Failed to start simulation' });
  }

  simulateProcess.on('error', (err) => {
    console.error('Simulation script error:', err.message);
    simulateProcess = null;
  });

  simulateProcess.on('exit', (code) => {
    console.log(`Simulation script exited with code: ${code}`);
    simulateProcess = null;
  });

  simulateProcess.stdout.on('data', (data) => {
    const lines = data.toString().split('\n');
    lines.forEach(line => {
      const msg = line.trim();
      if (msg) console.log(`[simulate-esp32]: ${msg}`);
    });
  });

  simulateProcess.stderr.on('data', (data) => {
    const lines = data.toString().split('\n');
    lines.forEach(line => {
      const msg = line.trim();
      if (msg) console.error(`[simulate-esp32 error]: ${msg}`);
    });
  });

  startSolver();
  res.json({ success: true, message: 'Simulation started' });
});

app.post('/api/simulation/stop', (req, res) => {
  if (process.env.USE_PI_SOLVER !== '1') stopSolver();
  if (simulateProcess) {
    simulateProcess.kill('SIGINT');
    simulateProcess = null;
    res.json({ success: true, message: 'Simulation stopped' });
  } else {
    res.json({ success: false, message: 'Simulation not running' });
  }
});

// =======================================================
// PERIODIC ANCHOR BROADCAST
// =======================================================
setInterval(async () => {
  try {
    if (typeof getAllAnchorPositions === 'function') {
      const anchors = await getAllAnchorPositions();
      if (anchors !== null) {
        const anchorsString = JSON.stringify({ type: 'anchors', data: anchors });
        if (anchorsString !== lastAnchorsString) {
          lastAnchorsString = anchorsString;
          broadcastWs(anchorsString);
        }
      }
    }
  } catch (err) {
    console.error('WebSocket polling error safely caught:', err.message);
  }
}, 1000);

server.listen(PORT, () => {
  console.log(`✅ Server running on http://localhost:${PORT}`);
  console.log(`   API available at http://localhost:${PORT}/api`);
  console.log(`   WebSocket available at ws://localhost:${PORT}`);
  console.log(`   Health check: http://localhost:${PORT}/api/health\n`);
});

// Catch-all route to serve React App (MUST be after all API routes)
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../client/build', 'index.html'));
});

// =======================================================
// PYTHON SOLVER (chan_algorithm.py)
// =======================================================
let pythonProcess = null;

function forwardDiag(msg) {
  const diagString = JSON.stringify({ type: 'solver-diag', data: msg });
  broadcastWs(diagString);
}

function startSolver() {
  if (pythonProcess) return;
  console.log('🐍 Starting Python Chan Algorithm Engine...');
  const pythonExecutable = process.platform === 'win32' ? 'python' : 'python3';
  const scriptPath = path.join(__dirname, 'chan_algorithm.py');
  const proc = spawn(pythonExecutable, [scriptPath]);
  pythonProcess = proc;

  proc.stdout.on('data', (data) => {
    data.toString().split('\n').forEach((line) => {
      const msg = line.trim();
      if (msg.includes('DIAG:')) {
        forwardDiag(msg);
        console.log(`🐍 [Python Diag]: ${msg}`);
      } else if (msg.includes('Started') || msg.includes('Connecting')) {
        console.log(`🐍 [Python]: ${msg}`);
      }
    });
  });

  proc.stderr.on('data', (data) => {
    data.toString().split('\n').forEach((line) => {
      const msg = line.trim();
      if (!msg) return;
      if (msg.includes('DIAG:')) forwardDiag(msg);
      console.error(`🐍 [Python Error]: ${msg}`);
    });
  });

  proc.on('error', (err) => {
    console.error(`🐍 Could not start the Python solver: ${err.message}`);
    if (pythonProcess === proc) pythonProcess = null;
  });

  proc.on('close', (code) => {
    console.log(`🐍 Python solver stopped (code ${code})`);
    if (pythonProcess === proc) pythonProcess = null;
  });
}

function stopSolver() {
  if (pythonProcess) {
    pythonProcess.kill();
    pythonProcess = null;
  }
}

if (process.env.USE_PI_SOLVER === '1') {
  startSolver();
} else {
  console.log('🐍 Python solver is off (it starts automatically in simulation mode)');
}

process.on('SIGINT', () => {
  stopSolver();
  if (simulateProcess) simulateProcess.kill();
  process.exit();
});