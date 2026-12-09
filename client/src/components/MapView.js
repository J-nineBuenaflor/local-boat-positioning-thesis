import React, { useRef, useEffect, useState } from 'react';
import { useBoat } from '../context/BoatContext';
import './MapView.css';

// Fallback live anchor layout before TimescaleDB / WebSocket responds
const DEFAULT_ANCHORS = [
  { anchor_id: 'anchor_1', x: 0, y: 0 },
  { anchor_id: 'anchor_2', x: -2.5, y: 0 },
  { anchor_id: 'anchor_3', x: 0, y: 3 }
];

const DEFAULT_RANGE = { x: 10, y: 10 };
const RANGE_MIN = 1;
const RANGE_MAX = 1000;
const RING_RADIUS_M = 0.5;
const STEPS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 500];

// ---- Shared Modal Styles ----
const modalStyles = {
  overlay: {
    position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.45)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000
  },
  card: {
    background: '#fff', borderRadius: 12, padding: 24, width: 370, maxWidth: '92vw',
    boxShadow: '0 10px 30px rgba(0,0,0,0.25)', fontFamily: 'inherit'
  },
  row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, gap: 8 },
  input: (bad) => ({
    width: 100, padding: '7px 10px', borderRadius: 8, fontSize: 14,
    border: `1px solid ${bad ? '#ef4444' : '#cbd5e1'}`
  }),
  btn: (bg, color) => ({
    flex: 1, padding: '9px 10px', border: 'none', borderRadius: 8, cursor: 'pointer',
    fontWeight: 600, fontSize: 13, background: bg, color
  }),
  toolbarBtn: {
    padding: '6px 11px', border: '1px solid #cbd5e1', borderRadius: 8, background: '#fff',
    color: '#334155', fontSize: 12, fontWeight: 600, cursor: 'pointer',
    boxShadow: '0 1px 2px rgba(0,0,0,0.06)'
  }
};

// ---- BEGIN MAP DRAWING ----
const fmtTick = (v) => String(Math.round(v * 1000) / 1000);
const pickStep = (range) => {
  const i = STEPS.findIndex((s) => range / s <= 6);
  return STEPS[i < 0 ? STEPS.length - 1 : i];
};

const computeView = (width, height, xr, yr) => {
  const PAD = { left: 30, right: 30, top: 30, bottom: 30 };
  const availW = Math.max(width - PAD.left - PAD.right, 50);
  const availH = Math.max(height - PAD.top - PAD.bottom, 50);
  const side = Math.min(availW, availH);
  const left = PAD.left + (availW - side) / 2;
  const top = PAD.top + (availH - side) / 2;
  return {
    minX: -xr, maxX: xr, minY: -yr, maxY: yr,
    stepX: pickStep(xr), stepY: pickStep(yr),
    scaleX: side / (2 * xr), scaleY: side / (2 * yr),
    left, top, right: left + side, bottom: top + side, gridW: side, gridH: side
  };
};

const drawMap = (ctx, view, o) => {
  const { width, height, position, path, targetPosition, heading, dim, hideBoat } = o;
  const toCanvas = (x, y) => ({
    x: view.left + (x - view.minX) * view.scaleX,
    y: view.bottom - (y - view.minY) * view.scaleY
  });
  const origin = toCanvas(0, 0);
  const labelEveryX = Math.max(1, Math.ceil(34 / (view.stepX * view.scaleX)));
  const labelEveryY = Math.max(1, Math.ceil(34 / (view.stepY * view.scaleY)));
  const kx = Math.floor(view.maxX / view.stepX + 1e-9);
  const ky = Math.floor(view.maxY / view.stepY + 1e-9);

  ctx.clearRect(0, 0, width, height);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(view.left, view.top, view.gridW, view.gridH);

  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  for (let k = -kx; k <= kx; k++) {
    const p = toCanvas(k * view.stepX, 0);
    ctx.beginPath(); ctx.moveTo(p.x, view.top); ctx.lineTo(p.x, view.bottom); ctx.stroke();
  }
  for (let k = -ky; k <= ky; k++) {
    const p = toCanvas(0, k * view.stepY);
    ctx.beginPath(); ctx.moveTo(view.left, p.y); ctx.lineTo(view.right, p.y); ctx.stroke();
  }

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.strokeRect(view.left, view.top, view.gridW, view.gridH);

  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(view.left, origin.y); ctx.lineTo(view.right, origin.y); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(origin.x, view.top); ctx.lineTo(origin.x, view.bottom); ctx.stroke();

  ctx.fillStyle = '#64748b';
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'center';
  for (let k = -kx; k <= kx; k++) {
    if (k === 0 || k % labelEveryX !== 0) continue;
    const p = toCanvas(k * view.stepX, 0);
    ctx.fillText(fmtTick(k * view.stepX), p.x, origin.y + 15);
  }
  ctx.textAlign = 'right';
  for (let k = -ky; k <= ky; k++) {
    if (k === 0 || k % labelEveryY !== 0) continue;
    const p = toCanvas(0, k * view.stepY);
    ctx.fillText(fmtTick(k * view.stepY), origin.x - 6, p.y + 4);
  }
  ctx.textAlign = 'right';
  ctx.fillText('0', origin.x - 6, origin.y + 15);

  ctx.fillStyle = '#475569';
  ctx.font = 'bold 12px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('X', view.right + 8, origin.y + 4);
  ctx.textAlign = 'center';
  ctx.fillText('Y', origin.x, view.top - 10);

  ctx.save();
  ctx.beginPath();
  ctx.rect(view.left, view.top, view.gridW, view.gridH);
  ctx.clip();

  // Path
  if (path && path.length > 1) {
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 10]);
    ctx.beginPath();
    const first = toCanvas(path[0].x, path[0].y);
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < path.length; i++) {
      const pt = toCanvas(path[i].x, path[i].y);
      ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Navigation Target (Point A)
  if (targetPosition) {
    const t = toCanvas(targetPosition.x, targetPosition.y);
    ctx.fillStyle = '#10b981';
    ctx.beginPath(); ctx.arc(t.x, t.y, 10, 0, 2 * Math.PI); ctx.fill();
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(t.x, t.y, 15, 0, 2 * Math.PI); ctx.stroke();
    ctx.fillStyle = '#10b981';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('A', t.x, t.y - 25);

    if (position && !hideBoat) {
      const b = toCanvas(position.x, position.y);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(t.x, t.y); ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // Boat
  if (position && !hideBoat) {
    const b = toCanvas(position.x, position.y);
    ctx.save();
    ctx.globalAlpha = dim ? 0.35 : 1;

    if (RING_RADIUS_M > 0) {
      const ringPx = Math.max(15, RING_RADIUS_M * Math.min(view.scaleX, view.scaleY));
      ctx.beginPath();
      ctx.arc(b.x, b.y, ringPx, 0, 2 * Math.PI);
      ctx.fillStyle = 'rgba(59, 130, 246, 0.15)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(59, 130, 246, 0.4)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.translate(b.x, b.y);
    ctx.rotate(((heading || 0) - 90) * (Math.PI / 180));

    ctx.fillStyle = '#2563eb';
    ctx.beginPath(); ctx.arc(0, 0, 10, 0, 2 * Math.PI); ctx.fill();
    ctx.strokeStyle = '#1e40af';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, 15, 0, 2 * Math.PI); ctx.stroke();

    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(15, 0);
    ctx.lineTo(5, -6);
    ctx.lineTo(5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#7f1d1d';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.restore();
  }
  ctx.restore();

  ctx.font = '12px sans-serif';
  ctx.textAlign = 'left';
  if (position && !hideBoat) {
    const outside = position.x < view.minX || position.x > view.maxX || position.y < view.minY || position.y > view.maxY;
    if (outside) {
      ctx.fillStyle = '#d97706';
      ctx.fillText('Boat is outside the map range', view.left + 10, view.top + 18);
    }
  }
  if (dim) {
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'right';
    ctx.fillText(hideBoat ? 'No signal yet' : 'No live signal (showing last position)', view.right - 10, view.top + 18);
  }
};
// ---- END MAP DRAWING ----

// ==========================================
// MODAL 1: MAP RANGE
// ==========================================
const RangeModal = ({ range, onApply, onClose }) => {
  const [xVal, setXVal] = useState(String(range.x));
  const [yVal, setYVal] = useState(String(range.y));

  const x = Number(xVal);
  const y = Number(yVal);
  const valid = (v, s) => s.trim() !== '' && Number.isFinite(v) && v >= RANGE_MIN && v <= RANGE_MAX;
  const ok = valid(x, xVal) && valid(y, yVal);

  const apply = () => { if (ok) onApply({ x, y }); };
  const onKey = (e) => {
    if (e.key === 'Enter') apply();
    if (e.key === 'Escape') onClose();
  };

  return (
    <div style={modalStyles.overlay} onClick={onClose} onKeyDown={onKey}>
      <div style={modalStyles.card} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ margin: '0 0 6px' }}>Map range</h3>
        <p style={{ margin: '0 0 16px', color: '#64748b', fontSize: 13 }}>
          The origin (0, 0) stays at the center. A range of 25 shows -25 to +25 (meters).
        </p>
        <div style={modalStyles.row}>
          <label htmlFor="range-x">X range</label>
          <input id="range-x" type="number" min={RANGE_MIN} max={RANGE_MAX} step="any" autoFocus
            value={xVal} onChange={(e) => setXVal(e.target.value)} style={modalStyles.input(!valid(x, xVal))} />
        </div>
        <div style={modalStyles.row}>
          <label htmlFor="range-y">Y range</label>
          <input id="range-y" type="number" min={RANGE_MIN} max={RANGE_MAX} step="any"
            value={yVal} onChange={(e) => setYVal(e.target.value)} style={modalStyles.input(!valid(y, yVal))} />
        </div>
        {!ok && (
          <div style={{ color: '#ef4444', fontSize: 12, marginBottom: 10 }}>
            Enter a number from {RANGE_MIN} to {RANGE_MAX}.
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <button type="button" style={modalStyles.btn('#e2e8f0', '#334155')} onClick={onClose}>Cancel</button>
          <button type="button" style={modalStyles.btn('#e2e8f0', '#334155')}
            onClick={() => { setXVal(String(DEFAULT_RANGE.x)); setYVal(String(DEFAULT_RANGE.y)); }}>Default</button>
          <button type="button" style={{ ...modalStyles.btn('#2563eb', '#fff'), opacity: ok ? 1 : 0.5 }}
            disabled={!ok} onClick={apply}>Apply</button>
        </div>
      </div>
    </div>
  );
};

// ==========================================
// MODAL 2: DYNAMIC ANCHOR CONFIG (NO REFLASH!)
// ==========================================
const AnchorsModal = ({ anchors, onSave, onClose }) => {
  const byId = {};
  anchors.forEach((a) => { byId[a.anchor_id || a.id] = a; });
  const initA1 = byId.anchor_1 || DEFAULT_ANCHORS[0];
  const initA2 = byId.anchor_2 || DEFAULT_ANCHORS[1];
  const initA3 = byId.anchor_3 || DEFAULT_ANCHORS[2];

  const [mode, setMode] = useState('coords'); // 'coords' | 'tape'
  const [a1x, setA1x] = useState(String(initA1.x));
  const [a1y, setA1y] = useState(String(initA1.y));
  const [a2x, setA2x] = useState(String(initA2.x));
  const [a2y, setA2y] = useState(String(initA2.y));
  const [a3x, setA3x] = useState(String(initA3.x));
  const [a3y, setA3y] = useState(String(initA3.y));

  // Tape-measure helper (meters)
  const [l12, setL12] = useState('2.5');
  const [l13, setL13] = useState('3.0');
  const [l23, setL23] = useState('3.905');
  const [a2Side, setA2Side] = useState(Number(initA2.x) <= 0 ? 'left' : 'right');

  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState(null);

  const computeFromTape = () => {
    const d12 = Number(l12);
    const d13 = Number(l13);
    const d23 = Number(l23);
    if (!(d12 > 0 && d13 > 0 && d23 > 0)) {
      setStatusMsg({ err: true, text: 'Enter positive tape lengths in meters.' });
      return;
    }
    const sign = a2Side === 'left' ? -1 : 1;
    const x2 = sign * d12;
    const x3 = sign === -1
      ? (d23 * d23 - d12 * d12 - d13 * d13) / (2 * d12)
      : (d12 * d12 + d13 * d13 - d23 * d23) / (2 * d12);
    const y3Sq = d13 * d13 - x3 * x3;
    if (y3Sq <= 0.001) {
      setStatusMsg({ err: true, text: 'Invalid triangle: check your L12, L13, L23 tape lengths.' });
      return;
    }
    const y3 = Math.sqrt(y3Sq);
    setA1x('0');
    setA1y('0');
    setA2x(String(Math.round(x2 * 1000) / 1000));
    setA2y('0');
    setA3x(String(Math.round(x3 * 1000) / 1000));
    setA3y(String(Math.round(y3 * 1000) / 1000));
    setMode('coords');
    setStatusMsg({ err: false, text: 'Calculated coordinates from tape! Review and click Save & Sync.' });
  };

  const nums = [a1x, a1y, a2x, a2y, a3x, a3y].map(Number);
  const allFinite = [a1x, a1y, a2x, a2y, a3x, a3y].every((s, idx) => s.trim() !== '' && Number.isFinite(nums[idx]));
  const area2 = allFinite
    ? Math.abs((nums[2] - nums[0]) * (nums[5] - nums[1]) - (nums[3] - nums[1]) * (nums[4] - nums[0]))
    : 0;
  const ok = allFinite && area2 >= 0.05;

  const handleSave = async () => {
    if (!ok || saving) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const result = await onSave([
        { anchor_id: 'anchor_1', x: nums[0], y: nums[1] },
        { anchor_id: 'anchor_2', x: nums[2], y: nums[3] },
        { anchor_id: 'anchor_3', x: nums[4], y: nums[5] }
      ]);
      setStatusMsg({ err: !result?.hardwareSynced, text: result?.message || 'Anchors updated.' });
    } catch (error) {
      setStatusMsg({ err: true, text: error.response?.data?.error || 'Failed to save anchors.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={modalStyles.overlay} onClick={onClose}>
      <div style={modalStyles.card} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ margin: '0 0 6px' }}>Anchor Placement (meters)</h3>
        <p style={{ margin: '0 0 12px', color: '#64748b', fontSize: 12 }}>
          Updates the map and pushes directly to Boat Tag flash (no reflashing required).
        </p>

        <div style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
          <button type="button"
            style={modalStyles.btn(mode === 'coords' ? '#2563eb' : '#e2e8f0', mode === 'coords' ? '#fff' : '#334155')}
            onClick={() => setMode('coords')}>X / Y Coords</button>
          <button type="button"
            style={modalStyles.btn(mode === 'tape' ? '#2563eb' : '#e2e8f0', mode === 'tape' ? '#fff' : '#334155')}
            onClick={() => setMode('tape')}>Tape Lengths</button>
        </div>

        {mode === 'coords' ? (
          <>
            <div style={modalStyles.row}>
              <strong style={{ width: 32 }}>A1</strong>
              <label>X</label>
              <input type="number" step="any" value={a1x} onChange={(e) => setA1x(e.target.value)} style={modalStyles.input(false)} />
              <label>Y</label>
              <input type="number" step="any" value={a1y} onChange={(e) => setA1y(e.target.value)} style={modalStyles.input(false)} />
            </div>
            <div style={modalStyles.row}>
              <strong style={{ width: 32 }}>A2</strong>
              <label>X</label>
              <input type="number" step="any" value={a2x} onChange={(e) => setA2x(e.target.value)} style={modalStyles.input(false)} />
              <label>Y</label>
              <input type="number" step="any" value={a2y} onChange={(e) => setA2y(e.target.value)} style={modalStyles.input(false)} />
            </div>
            <div style={modalStyles.row}>
              <strong style={{ width: 32 }}>A3</strong>
              <label>X</label>
              <input type="number" step="any" value={a3x} onChange={(e) => setA3x(e.target.value)} style={modalStyles.input(false)} />
              <label>Y</label>
              <input type="number" step="any" value={a3y} onChange={(e) => setA3y(e.target.value)} style={modalStyles.input(false)} />
            </div>
            {!ok && (
              <div style={{ color: '#ef4444', fontSize: 12, marginBottom: 8 }}>
                Enter valid numbers forming a non-flat triangle.
              </div>
            )}
          </>
        ) : (
          <>
            <div style={modalStyles.row}>
              <label>L12 (A1 ↔ A2, m)</label>
              <input type="number" step="any" value={l12} onChange={(e) => setL12(e.target.value)} style={modalStyles.input(false)} />
            </div>
            <div style={modalStyles.row}>
              <label>L13 (A1 ↔ A3, m)</label>
              <input type="number" step="any" value={l13} onChange={(e) => setL13(e.target.value)} style={modalStyles.input(false)} />
            </div>
            <div style={modalStyles.row}>
              <label>L23 (A2 ↔ A3, m)</label>
              <input type="number" step="any" value={l23} onChange={(e) => setL23(e.target.value)} style={modalStyles.input(false)} />
            </div>
            <div style={modalStyles.row}>
              <label>A2 Side of A1</label>
              <select value={a2Side} onChange={(e) => setA2Side(e.target.value)}
                style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}>
                <option value="left">Left (-X axis)</option>
                <option value="right">Right (+X axis)</option>
              </select>
            </div>
            <button type="button" style={{ ...modalStyles.btn('#0f766e', '#fff'), width: '100%', marginBottom: 10 }}
              onClick={computeFromTape}>Compute Coordinates</button>
          </>
        )}

        {statusMsg && (
          <div style={{
            fontSize: 12, marginBottom: 10, padding: '8px 10px', borderRadius: 8,
            background: statusMsg.err ? '#fef2f2' : '#f0fdf4',
            color: statusMsg.err ? '#b91c1c' : '#15803d'
          }}>
            {statusMsg.text}
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <button type="button" style={modalStyles.btn('#e2e8f0', '#334155')} onClick={onClose}>Close</button>
          <button type="button"
            style={{ ...modalStyles.btn('#2563eb', '#fff'), opacity: ok && !saving ? 1 : 0.5 }}
            disabled={!ok || saving} onClick={handleSave}>
            {saving ? 'Syncing...' : 'Save & Sync Tag'}
          </button>
        </div>
      </div>
    </div>
  );
};

// ==========================================
// MODAL 3: COMPASS ALIGNMENT & CALIBRATION
// ==========================================
const CompassModal = ({ heading, hardwareStatus, onAlign, onSetOffset, onSaveCal, onClearCal, onClose }) => {
  const [targetDeg, setTargetDeg] = useState('0');
  const [manualOffset, setManualOffset] = useState(String(hardwareStatus?.headingOffset ?? 0));
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn, successText) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ err: false, text: successText });
    } catch (error) {
      setMsg({ err: true, text: error.response?.data?.error || 'Shore Station offline.' });
    } finally {
      setBusy(false);
    }
  };

  const calSys = hardwareStatus?.calSys;
  const calMag = hardwareStatus?.calMag;

  return (
    <div style={modalStyles.overlay} onClick={onClose}>
      <div style={modalStyles.card} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ margin: '0 0 6px' }}>Compass Alignment & Calibration</h3>
        <p style={{ margin: '0 0 12px', color: '#64748b', fontSize: 12 }}>
          Point the boat nose along <strong>+Y (A1 → A3)</strong> and click Align to lock heading to your map—saved in Boat Tag flash across reboots.
        </p>

        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 10, marginBottom: 12, fontSize: 13 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
            <span>Live Heading:</span><strong>{Number(heading || 0).toFixed(1)}°</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
            <span>Saved Offset:</span><strong>{Number(hardwareStatus?.headingOffset ?? 0).toFixed(1)}°</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>BNO055 Cal (Sys / Mag):</span>
            <strong style={{ color: calSys === 3 && calMag === 3 ? '#15803d' : '#d97706' }}>
              {calSys !== null ? `${calSys}/3  /  ${calMag}/3` : 'Waiting...'}
            </strong>
          </div>
        </div>

        <button type="button" disabled={busy}
          style={{ ...modalStyles.btn('#2563eb', '#fff'), width: '100%', marginBottom: 10 }}
          onClick={() => run(() => onAlign(0), 'Aligned nose to 0° (+Y) and saved to Boat Tag flash.')}>
          Align Boat Nose to 0° (+Y)
        </button>

        <div style={modalStyles.row}>
          <label style={{ fontSize: 12 }}>Align nose to angle (°):</label>
          <input type="number" step="any" value={targetDeg} onChange={(e) => setTargetDeg(e.target.value)}
            style={{ ...modalStyles.input(false), width: 78 }} />
          <button type="button" disabled={busy}
            style={{ ...modalStyles.btn('#0f766e', '#fff'), flex: '0 0 auto', padding: '7px 12px' }}
            onClick={() => run(() => onAlign(Number(targetDeg)), `Aligned nose to ${targetDeg}° and saved.`)}>
            Align
          </button>
        </div>

        <div style={modalStyles.row}>
          <label style={{ fontSize: 12 }}>Manual offset (°):</label>
          <input type="number" step="any" value={manualOffset} onChange={(e) => setManualOffset(e.target.value)}
            style={{ ...modalStyles.input(false), width: 78 }} />
          <button type="button" disabled={busy}
            style={{ ...modalStyles.btn('#475569', '#fff'), flex: '0 0 auto', padding: '7px 12px' }}
            onClick={() => run(() => onSetOffset(Number(manualOffset)), `Heading offset set to ${manualOffset}°.`)}>
            Set
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 10, marginBottom: 10 }}>
          <button type="button" disabled={busy} style={modalStyles.btn('#16a34a', '#fff')}
            onClick={() => run(onSaveCal, 'Sent SAVE_CAL to Boat Tag flash.')}>Save BNO Cal</button>
          <button type="button" disabled={busy} style={modalStyles.btn('#f1f5f9', '#b91c1c')}
            onClick={() => run(onClearCal, 'Cleared saved BNO calibration.')}>Clear Cal</button>
        </div>

        {msg && (
          <div style={{
            fontSize: 12, marginBottom: 10, padding: '8px 10px', borderRadius: 8,
            background: msg.err ? '#fef2f2' : '#f0fdf4',
            color: msg.err ? '#b91c1c' : '#15803d'
          }}>
            {msg.text}
          </div>
        )}

        <button type="button" style={{ ...modalStyles.btn('#e2e8f0', '#334155'), width: '100%' }} onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
};

// ==========================================
// MAIN MAP COMPONENT
// ==========================================
const CartesianPlane = ({ position, path, navigateMode, onNavigateModeChange, targetPosition }) => {
  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const [dimensions, setDimensions] = useState({ width: 800, height: 600 });
  const [showRange, setShowRange] = useState(false);
  const [showAnchors, setShowAnchors] = useState(false);
  const [showCompass, setShowCompass] = useState(false);

  const {
    anchors,
    hardwareStatus,
    startNavigation,
    simulationMode,
    addWaypoint,
    heading,
    isConnected,
    mapRange: range,
    setMapRange,
    softResetUWB,
    alignHeading,
    setHeadingOffset,
    saveCompassCalibration,
    clearCompassCalibration,
    updateAnchors
  } = useBoat();

  const displayAnchors = anchors && anchors.length >= 3 ? anchors : DEFAULT_ANCHORS;
  const hideBoat = !isConnected && position && position.x === 0 && position.y === 0;

  useEffect(() => {
    const updateDimensions = () => {
      if (containerRef.current) {
        const { width, height } = containerRef.current.getBoundingClientRect();
        setDimensions({ width, height });
      }
    };
    updateDimensions();
    window.addEventListener('resize', updateDimensions);
    return () => window.removeEventListener('resize', updateDimensions);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height } = dimensions;
    canvas.width = width;
    canvas.height = height;

    const view = computeView(width, height, range.x, range.y);
    drawMap(canvas.getContext('2d'), view, {
      width,
      height,
      position,
      path,
      targetPosition,
      heading,
      dim: !isConnected,
      hideBoat
    });
  }, [dimensions, range, position, path, targetPosition, heading, isConnected, hideBoat]);

  const applyRange = (r) => {
    setMapRange(r);
    setShowRange(false);
  };

  const handleQuickResetUWB = async () => {
    try {
      await softResetUWB();
    } catch (error) {
      console.error('Soft UWB reset failed:', error.message);
    }
  };

  const handleCanvasClick = (e) => {
    if (!navigateMode) return;
    const view = computeView(dimensions.width, dimensions.height, range.x, range.y);

    const rect = canvasRef.current.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    const x = view.minX + (clickX - view.left) / view.scaleX;
    const y = view.minY + (view.bottom - clickY) / view.scaleY;

    const tol = 1e-6;
    if (x < view.minX - tol || x > view.maxX + tol || y < view.minY - tol || y > view.maxY + tol) return;

    const roundedX = Math.round(x * 100) / 100;
    const roundedY = Math.round(y * 100) / 100;

    const pointA = { x: roundedX, y: roundedY };
    startNavigation(pointA);

    if (simulationMode) {
      addWaypoint(roundedX, roundedY);
    }

    console.log('Point A set, navigating to:', pointA);
    onNavigateModeChange(false);
  };

  const calBadge = hardwareStatus?.calSys !== null
    ? ` (${hardwareStatus.calSys}/${hardwareStatus.calMag})`
    : '';

  return (
    <div className={`cartesian-plane ${navigateMode ? 'navigate-mode' : ''}`} ref={containerRef} style={{ position: 'relative' }}>
      {navigateMode && (
        <div className="navigate-overlay">
          <p>Click inside the grid to set the navigation target (Point A)</p>
        </div>
      )}

      <div style={{
        position: 'absolute', top: 8, right: 8, zIndex: 5,
        display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end'
      }}>
        {!simulationMode && (
          <button
            type="button"
            onClick={handleQuickResetUWB}
            title="Soft-reset DWM3000 & flush filter without resetting the compass"
            style={modalStyles.toolbarBtn}
          >
            Reset UWB
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowCompass(true)}
          title="Align heading to map and manage BNO055 flash calibration"
          style={modalStyles.toolbarBtn}
        >
          Compass{calBadge}
        </button>
        <button
          type="button"
          onClick={() => setShowAnchors(true)}
          title="Edit anchor positions and sync to Boat Tag flash"
          style={modalStyles.toolbarBtn}
        >
          Anchors
        </button>
        <button
          type="button"
          onClick={() => setShowRange(true)}
          title="Change the X and Y range of the map"
          style={modalStyles.toolbarBtn}
        >
          Map Range ({range.x} × {range.y})
        </button>
      </div>

      <canvas
        ref={canvasRef}
        onClick={handleCanvasClick}
        style={{ cursor: navigateMode ? 'crosshair' : 'default' }}
      />

      {showRange && (
        <RangeModal range={range} onApply={applyRange} onClose={() => setShowRange(false)} />
      )}

      {showAnchors && (
        <AnchorsModal
          anchors={displayAnchors}
          onSave={updateAnchors}
          onClose={() => setShowAnchors(false)}
        />
      )}

      {showCompass && (
        <CompassModal
          heading={heading}
          hardwareStatus={hardwareStatus}
          onAlign={alignHeading}
          onSetOffset={setHeadingOffset}
          onSaveCal={saveCompassCalibration}
          onClearCal={clearCompassCalibration}
          onClose={() => setShowCompass(false)}
        />
      )}
    </div>
  );
};

export default CartesianPlane;