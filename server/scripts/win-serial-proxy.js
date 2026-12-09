// win-serial-proxy.js (Auto-detects LilyGO T3-S3 COM port on Windows 11)
const net = require('net');
const { SerialPort } = require('serialport');

const BAUD_RATE = 115200;
const TCP_PORT = 5555;

let activeSerial = null;
let activeSocket = null;

async function findAndOpenLilyGo() {
  if (activeSerial && activeSerial.isOpen) return;

  try {
    const ports = await SerialPort.list();
    // Match LilyGO T3-S3 (Espressif native USB VID 303A)
    const lilygo = ports.find((p) => {
      const vid = (p.vendorId || '').toUpperCase();
      const mfg = (p.manufacturer || '').toLowerCase();
      return vid === '303A' || mfg.includes('espressif') || mfg.includes('usb jtag/serial');
    });

    if (!lilygo) {
      console.log('⏳ LilyGO T3-S3 not found on Windows COM ports. Retrying in 3s...');
      setTimeout(findAndOpenLilyGo, 3000);
      return;
    }

    console.log(`🔍 Found LilyGO T3-S3 on ${lilygo.path} (VID:${lilygo.vendorId} PID:${lilygo.productId})`);

    const port = new SerialPort({ path: lilygo.path, baudRate: BAUD_RATE });
   
    port.on('open', () => {
      activeSerial = port;
      // Toggle DTR/RTS cleanly so ESP32-S3 TinyUSB CDC immediately enables TX/RX
      port.set({ dtr: false, rts: false }, () => {
        setTimeout(() => {
          port.set({ dtr: true, rts: true }, (err) => {
            if (err) console.warn('⚠️ DTR/RTS warning:', err.message);
            console.log(`✅ Windows ${lilygo.path} opened with DTR/RTS toggled -> forwarding to TCP ${TCP_PORT}`);
          });
        }, 100);
      });
    });

    port.on('data', (data) => {
      console.log(`⬅️ From T3-S3 (${lilygo.path}):`, JSON.stringify(data.toString()));
      if (activeSocket && !activeSocket.destroyed) {
        activeSocket.write(data);
      }
    });

    port.on('close', () => {
      console.log(`⚠️ ${lilygo.path} disconnected. Re-scanning in 3s...`);
      activeSerial = null;
      setTimeout(findAndOpenLilyGo, 3000);
    });

    port.on('error', (err) => {
      console.error(`❌ Serial error on ${lilygo.path}: ${err.message}`);
      activeSerial = null;
      setTimeout(findAndOpenLilyGo, 3000);
    });
  } catch (err) {
    console.error('❌ Port scan failed:', err.message);
    setTimeout(findAndOpenLilyGo, 3000);
  }
}

const server = net.createServer((socket) => {
  console.log('🔗 Docker bridge connected');
  activeSocket = socket;

  socket.on('data', (data) => {
    const target = activeSerial ? activeSerial.path : 'DISCONNECTED';
    console.log(`➡️ Forwarding to ${target}:`, JSON.stringify(data.toString()));
    if (activeSerial && activeSerial.isOpen) {
      activeSerial.write(data);
    }
  });

  socket.on('close', () => {
    console.log('🔌 Docker bridge disconnected');
    if (activeSocket === socket) activeSocket = null;
  });

  socket.on('error', () => {});
});

// Listen on 0.0.0.0 so Docker's host.docker.internal (WSL2 subnet) can reach it
server.listen(TCP_PORT, '0.0.0.0', () => {
  console.log(`🚀 Windows Serial TCP Proxy listening on 0.0.0.0:${TCP_PORT}`);
  findAndOpenLilyGo();
});
