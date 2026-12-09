/**
 * ESP32 ToF Timestamp Simulator
 *
 * Simulates ToF anchor timestamp records by POSTing batched payloads
 * to the Main Server's /api/esp32/timestamps endpoint.
 *
 * Uses straight-line navigation toward a current target fetched from the
 * server's navigation endpoint, and tags data as 'ghostboat' so it is
 * processed by the Python Chan Algorithm solver (chan_algorithm.py).
 *
 * Usage:
 *   node server/scripts/simulate-esp32.js
 */

const API_URL = 'http://localhost:5000/api/esp32/timestamps';
const ANCHORS_URL = 'http://localhost:5000/api/anchors';
const TARGET_URL = 'http://localhost:5000/api/navigation/current-target';

console.log('\n========================================');
console.log(' ESP32 ToF SIMULATOR → Server HTTP');
console.log('========================================');
console.log(`Endpoint: ${API_URL}`);
console.log('Posting batched ToF timestamp records every 1 second...');
console.log('Navigating in a straight line toward server-reported target...');
console.log('Press Ctrl+C to stop.\n');

// --- Simulation State ---
let sequenceCount = 0;
let anchors = [];
let currentTarget = { x: 0.0, y: -1.67 }; // fallback target (centroid of new anchors)
let simPos = { x: 0.0, y: -1.67 };         // boat's simulated position (centroid)
let simInterval;

const loadAnchors = async () => {
  try {
    const response = await fetch(ANCHORS_URL);
    if (response.ok) {
      anchors = await response.json();
      console.log(`Loaded ${anchors.length} dynamic anchors:`, anchors);
    } else {
      console.error('Failed to fetch anchors:', response.status);
      anchors = [
        { anchor_id: 'anchor_0', x: -5.0, y: -5.0 },
        { anchor_id: 'anchor_1', x: 5.0, y: -5.0 },
        { anchor_id: 'anchor_2', x: 0.0, y: 5.0 }
      ];
    }
  } catch (error) {
    console.error('Failed to fetch anchors:', error.message);
    anchors = [
      { anchor_id: 'anchor_0', x: -5.0, y: -5.0 },
      { anchor_id: 'anchor_1', x: 5.0, y: -5.0 },
      { anchor_id: 'anchor_2', x: 0.0, y: 5.0 }
    ];
  }
};

const updateTarget = async () => {
  try {
    const response = await fetch(TARGET_URL);
    if (response.ok) {
      const t = await response.json();
      if (t && t.x !== undefined && t.y !== undefined) {
        currentTarget = t;
        // DO NOT reset simPos here — let simulate() do the straight-line interpolation
      }
    }
  } catch (error) {
    // ignore — keep using fallback currentTarget
  }
};

const TICK_TO_METER = 299792458 * (15.65e-12);

const simulate   = async () => {
  // Fetch the latest navigation target (current setpoint in queue)
  await updateTarget();

  // --- Straight-line movement toward current target at 0.5 m/s ---
  const dx = currentTarget.x - simPos.x;
  const dy = currentTarget.y - simPos.y;
  const distance = Math.sqrt(dx * dx + dy * dy);

  let x, y;
  if (distance < 0.5) {
    x = currentTarget.x;
    y = currentTarget.y;
  } else {
    const moveSpeed = 0.5;
    const ratio = moveSpeed / distance;
    x = simPos.x + dx * ratio;
    y = simPos.y + dy * ratio;
  }

  // Check and clamp to 2-12 x range, -5 to 5 y range (anchor bounds)
  const rawX = x;
  const rawY = y;
  x = Math.max(-5, Math.min(5, x));
  y = Math.max(-5, Math.min(5, y));

  // Log an error if the position was out of bounds (clamped)
  if (rawX !== x || rawY !== y) {
    console.error(`[OUT OF BOUNDS ERROR] Boat position (${rawX.toFixed(2)}, ${rawY.toFixed(2)}) is outside anchor bounds (x:[2-12], y:[-5 to 5]). Clamped to (x:${x.toFixed(2)}, y:${y.toFixed(2)}). Boat stopped at clamped position.`);
  }

  // ✅ Track the boat's simulated position for the next loop
  simPos = { x, y };

  sequenceCount++;
  const blinkSequence = Date.now() + sequenceCount;

  const records = anchors.map(anchor => {
    const dist = Math.sqrt(Math.pow(x - anchor.x, 2) + Math.pow(y - anchor.y, 2));
    const rawTimestamp = Math.round((2 * dist) / TICK_TO_METER);
    return { anchor_id: anchor.anchor_id, raw_timestamp: rawTimestamp };
  });

  // OPTION B: tag as 'ghostboat' so Python Chan Algorithm processes it
  const payload = { blink_sequence: blinkSequence, tag_id: 'ghostboat', records };

  try {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (response.ok) {
      const data = await response.json();
      console.log(`[✅ #${sequenceCount}] Seq=${blinkSequence}, x=${x.toFixed(2)}, y=${y.toFixed(2)}, inserted=${data.inserted || records.length}`);
    } else {
      const err = await response.text();
      console.error(`[❌] POST failed: ${response.status} ${err}`);
    }
  } catch (error) {
    console.error(`[❌] Fetch failed: ${error.message}`);
  }
};

// Load dynamic anchors and start simulation loop
(async () => {
  await loadAnchors();
  // Compute dynamic centroid from loaded anchors
  if (anchors.length >= 3) {
    const cx = anchors.reduce((s, a) => s + a.x, 0) / anchors.length;
    const cy = anchors.reduce((s, a) => s + a.y, 0) / anchors.length;
    currentTarget = { x: cx, y: cy };
    simPos = { x: cx, y: cy };
  }
  simInterval = setInterval(simulate, 1000);
})();

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log(`\n\nSimulation ended. (${sequenceCount} sequences posted)`);
  if (simInterval) clearInterval(simInterval);
  process.exit(0);
});
