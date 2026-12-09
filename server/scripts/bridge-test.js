const { SerialPort } = require('serialport');
const { ReadlineParser } = require('@serialport/parser-readline');

// Configurable via CLI arg, env var, or COM9 fallback (Windows default port)
const portPath = process.argv[2] || process.env.SERIAL_PORT || 'COM9';
const baudRate = parseInt(process.env.SERIAL_BAUD || process.argv[3] || '115200', 10);
const serverUrl = process.env.TELEMETRY_URL || 'http://localhost:5000/api/telemetry';

const port = new SerialPort({ path: portPath, baudRate });
const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }));
let n = 0;

port.on('open', () => console.log(`Port open, waiting for POS lines...`));
port.on('error', e => console.log('ERR', e.message));

parser.on('data', async (line) => {
    line = line.trim();
    if (!line.startsWith('POS,')) { console.log('[ESP32]', line); return; }
    const [, x, y, h] = line.split(',');
    try {
        await fetch(serverUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ x: parseFloat(x), y: parseFloat(y), heading: parseFloat(h) })
        });
        if (++n % 5 === 0) console.log('routed', n, x, y, h);
    } catch (e) { console.log('POST failed:', e.message); }
});
