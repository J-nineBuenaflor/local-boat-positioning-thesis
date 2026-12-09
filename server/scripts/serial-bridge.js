/**
 * Serial Bridge (ESP32 shore station, USB)
 */
const path = require('path');
try { require('dotenv').config({ path: path.resolve(__dirname, '../../.env') }); } catch (e) { /* dotenv optional */ }

const { SerialPort } = require('serialport');
const { ReadlineParser } = require('@serialport/parser-readline');
const express = require('express');

const BAUD_RATE = 115200;
const RETRY_MS = 5000;
const MANUAL_PORT = process.argv[2] || null;
const API_URL = process.env.TELEMETRY_API_URL || 'http://localhost:5000/api/telemetry';
const STATUS_API_URL = process.env.STATUS_API_URL || API_URL.replace(/\/api\/telemetry\/?$/, '/api/hardware/status');
const API_KEY = process.env.BOAT_API_KEY || '';
const ESP32_VENDOR_IDS = ['10C4', '1A86', '0403', '303A'];
const ESP32_MAKERS = ['silicon labs', 'cp210', 'ch340', 'ch9102', 'ftdi', 'espressif', 'wch'];

let port = null;
let retryTimer = null;
let count = 0;
let noFixCount = 0;
let failCount = 0;

async function findPort() {
  if (MANUAL_PORT) return MANUAL_PORT;
  const ports = await SerialPort.list();
  const match = ports.find(p =>
    ESP32_VENDOR_IDS.includes((p.vendorId || '').toUpperCase()) ||
    ESP32_MAKERS.some(m => (p.manufacturer || '').toLowerCase().includes(m)));
  return match ? match.path : null;
}

function scheduleRetry() {
  if (retryTimer) return;
  retryTimer = setTimeout(() => { retryTimer = null; connect(); }, RETRY_MS);
}

async function handleStatusLine(line) {
  const parts = line.split(',');
  if (parts.length < 6) return;

  const calSys = parseInt(parts[1], 10);
  const calMag = parseInt(parts[2], 10);
  const headingOffset = parseFloat(parts[3]);
  const targetReached = parts[4] === '1';
  const isEStop = parts[5] === '1';

  if (!Number.isFinite(calSys) || !Number.isFinite(calMag) || !Number.isFinite(headingOffset)) {
    return;
  }

  try {
    const headers = { 'Content-Type': 'application/json' };
    if (API_KEY) headers['x-api-key'] = API_KEY;
    await fetch(STATUS_API_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify({ calSys, calMag, headingOffset, targetReached, isEStop })
    });
  } catch (e) {
    // Non-fatal: status updates retry every 2 seconds
  }
}

async function handleLine(raw) {
  const line = raw.trim();
  if (!line) return;

  // Tag has no UWB fix: post nothing so the GUI's 5 s timer flags it offline
  if (line.startsWith('NOFIX')) {
    if (noFixCount++ % 25 === 0) console.log('[⚠️ NO UWB FIX] tag is not ranging - nothing sent to the GUI');
    return;
  }

  // Periodic compass calibration / offset / arrival status from Shore Station
  if (line.startsWith('STATUS,')) {
    await handleStatusLine(line);
    return;
  }

  if (!line.startsWith('POS,')) {
    console.log('[ESP32]', line);
    return;
  }
  noFixCount = 0;

  const parts = line.split(',');
  const x = parseFloat(parts[1]);
  const y = parseFloat(parts[2]);
  let heading = parts.length >= 4 ? parseFloat(parts[3]) : 0;
  if (!Number.isFinite(heading)) heading = 0;
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    console.log('[SKIP] bad POS line:', line);
    return;
  }

  try {
    const headers = { 'Content-Type': 'application/json' };
    if (API_KEY) headers['x-api-key'] = API_KEY;
    const res = await fetch(API_URL, { method: 'POST', headers, body: JSON.stringify({ x, y, heading }) });
    if (!res.ok) {
      if (failCount++ % 25 === 0) console.log(`[❌] Server rejected the position (HTTP ${res.status}). Check BOAT_API_KEY in .env.`);
      return;
    }
    failCount = 0;
    count++;
    if (count % 5 === 0) console.log(`[✅ #${count}] POS routed: X=${x} Y=${y} H=${heading}`);
  } catch (e) {
    console.log('[❌] POST failed (is the server running?):', e.message);
  }
}

async function connect() {
  let portPath = null;
  try { portPath = await findPort(); } catch (e) { console.log('Port scan error:', e.message); }
  if (!portPath) {
    console.log('⏳ No ESP32 found. Retrying in 5s...');
    return scheduleRetry();
  }

  console.log(`🔌 Opening ${portPath} ...`);
  const p = new SerialPort({ path: portPath, baudRate: BAUD_RATE, autoOpen: false });
  const parser = p.pipe(new ReadlineParser({ delimiter: '\n' }));
  parser.on('data', handleLine);

  p.on('error', e => console.log('❌ Serial error:', e.message));
  p.on('close', () => {
    console.log('⚠️  Serial port closed');
    port = null;
    scheduleRetry();
  });

  p.open(err => {
    if (err) {
      console.log('❌ Open failed:', err.message);
      return scheduleRetry();
    }
    port = p;
    console.log(`✅ Serial port ${portPath} opened at ${BAUD_RATE} baud`);
  });
}

// ---------- Commands from the server (GUI -> shore station -> boat) ----------
const app = express();
app.use(express.json());

function sendCommand(cmd) {
  if (!port || !port.isOpen) return false;
  port.write(cmd + '\n');
  console.log('⚡ INJECTED:', cmd);
  return true;
}

app.post('/write-estop', (req, res) => {
  if (sendCommand('ESTOP')) res.sendStatus(200);
  else res.status(503).json({ error: 'Serial port not open' });
});

app.post('/write-nav', (req, res) => {
  const x = Number(req.body.x);
  const y = Number(req.body.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return res.status(400).json({ error: 'x and y must be numbers' });
  }
  if (sendCommand(`NAV:${x},${y}`)) res.sendStatus(200);
  else res.status(503).json({ error: 'Serial port not open' });
});

app.post('/write-reset-uwb', (req, res) => {
  if (sendCommand('RESET_UWB')) res.sendStatus(200);
  else res.status(503).json({ error: 'Serial port not open' });
});

app.post('/write-align-heading', (req, res) => {
  const desiredDeg = req.body?.heading !== undefined ? Number(req.body.heading) : 0;
  if (!Number.isFinite(desiredDeg)) {
    return res.status(400).json({ error: 'heading must be a finite number' });
  }
  if (sendCommand(`ALIGN_HDG:${desiredDeg.toFixed(2)}`)) res.sendStatus(200);
  else res.status(503).json({ error: 'Serial port not open' });
});

app.post('/write-heading-offset', (req, res) => {
  const offsetDeg = Number(req.body?.offset);
  if (!Number.isFinite(offsetDeg)) {
    return res.status(400).json({ error: 'offset must be a finite number' });
  }
  if (sendCommand(`HDG_OFFSET:${offsetDeg.toFixed(2)}`)) res.sendStatus(200);
  else res.status(503).json({ error: 'Serial port not open' });
});

app.post('/write-save-cal', (req, res) => {
  if (sendCommand('SAVE_CAL')) res.sendStatus(200);
  else res.status(503).json({ error: 'Serial port not open' });
});

app.post('/write-clear-cal', (req, res) => {
  if (sendCommand('CLEAR_CAL')) res.sendStatus(200);
  else res.status(503).json({ error: 'Serial port not open' });
});

app.post('/write-anchors', (req, res) => {
  const a1x = Number(req.body?.a1x);
  const a1y = Number(req.body?.a1y);
  const a2x = Number(req.body?.a2x);
  const a2y = Number(req.body?.a2y);
  const a3x = Number(req.body?.a3x);
  const a3y = Number(req.body?.a3y);

  if (![a1x, a1y, a2x, a2y, a3x, a3y].every(Number.isFinite)) {
    return res.status(400).json({ error: 'All 6 anchor coordinates must be finite numbers' });
  }

  const cmd = `ANCHORS:${a1x.toFixed(3)},${a1y.toFixed(3)},${a2x.toFixed(3)},${a2y.toFixed(3)},${a3x.toFixed(3)},${a3y.toFixed(3)}`;
  if (sendCommand(cmd)) res.sendStatus(200);
  else res.status(503).json({ error: 'Serial port not open' });
});

app.listen(5001, () => console.log('🔌 Command receiver active on port 5001'));

process.on('SIGINT', () => {
  console.log(`\nShutting down... (${count} positions routed)`);
  if (port && port.isOpen) port.close();
  process.exit(0);
});

connect();