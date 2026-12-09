import os
import time
import psycopg2
import numpy as np
import requests
import math

# Database Configuration (matches config.js timescaledb)
# In Docker, TS_HOST is 'timescaledb'; natively on Pi 5, defaults to 'localhost'
ts_host = os.environ.get('TS_HOST', 'localhost')
ts_port = os.environ.get('TS_PORT', '5432')
ts_user = os.environ.get('TS_USER', 'boatuser')
ts_password = os.environ.get('TS_PASSWORD', 'your_password')
ts_db = os.environ.get('TS_DB', 'navigation')
TIMESCALEDB_URI = f"postgres://{ts_user}:{ts_password}@{ts_host}:{ts_port}/{ts_db}"

TELEMETRY_API_URL = os.environ.get('TELEMETRY_API_URL', 'http://localhost:5000/api/telemetry')

# Speed of light in meters per chip-tick (adjust based on your DWM3000 config)
# DWM3000 clock typically runs at 499.2 MHz * 128, meaning ~1 tick = 15.65 picoseconds
TICK_TO_METER = 299792458 * (15.65e-12)

# State to calculate heading
last_x = None
last_y = None
current_heading = 0.0

# Newton solver settings (bounded, stateless per update)
NEWTON_ITERS = 3
Z_FLOOR = 1e-6
SANITY_FACTOR = 10.0

# Lightweight cache so anchor constants are computed once per anchor layout
_solver_cache = {"key": None, "solver": None}


class UWBPositioner:
    """
    Chan + Scalar Newton 2D ToF/TWR positioner. Double precision.

    Stage 1 (Chan) computes the initial guess from ToF/TWR distance differences.
    Stage 2 (Scalar Newton) refines that guess using the ToF/TWR equations.
    Stateless per update: cold-start works with fresh anchor layouts, fixed
    NEWTON_ITERS=3 with Z_FLOOR clamp, geometry degradation check, and
    sanity-clamped centroid fallback.
    """
    def __init__(self, anchors, newton_iters=NEWTON_ITERS):
        self.A = np.asarray(anchors, dtype=np.float64)   # (n, 2)
        self.n = len(self.A)
        self.Sx = float(self.A[:, 0].sum())
        self.Sy = float(self.A[:, 1].sum())
        self.Sxy = float((self.A * self.A).sum())
        self.iters = newton_iters
        self.z_floor = Z_FLOOR
        self._precompute_chan()
        self._centroid = (float(self.A[:, 0].mean()), float(self.A[:, 1].mean()))
        self._field = max(
            float(self.A[:, 0].max() - self.A[:, 0].min()),
            float(self.A[:, 1].max() - self.A[:, 1].min()),
        ) if self.n else 0.0

    def _precompute_chan(self):
        """Precompute anchor-geometry-only constants once."""
        A = self.A
        self._A_lin = 2.0 * (A[1:] - A[0])          # (n-1, 2)
        self._K = (A * A).sum(axis=1)               # (n,)

    def _degenerate(self):
        """Detect degenerate anchor geometry (too few / collinear / no spread)."""
        if self.n < 3:
            return True
        if not np.isfinite(self._field) or self._field < 1e-9:
            return True
        centered = self.A - self.A.mean(axis=0)
        try:
            rank = int(np.linalg.matrix_rank(centered, tol=1e-9))
        except Exception:
            rank = 0
        if rank < 2:
            return True
        return False
    # ---------- Stage 1: Chan's Algorithm (3-Anchor Trilateration) ----------
    def _chan(self, R):
        P = self.A
        K = self._K
        # TWR conversion: raw R is round-trip (Two Way Ranging) distance;
        # one-way distance from boat to anchor = R / 2
        d2 = (np.asarray(R, dtype=np.float64) / 2.0) ** 2

        # Chan linearization: 2 linear equations from anchor 0 reference
        # 2*(P_i - P_0)·[x,y] = |P_i|^2 - |P_0|^2 - (d_i^2 - d_0^2)
        A_mat = 2.0 * (P[1:] - P[0])            # (2, 2) for 3 anchors
        b_vec = K[1:] - K[0] - (d2[1:] - d2[0]) # (2,)

        sol, *_ = np.linalg.lstsq(A_mat, b_vec, rcond=None)
        return float(sol[0]), float(sol[1])

    # ---------- Stage 2: Scalar Newton (bounded for trilateration) ----------
    def _newton(self, x, y, R):
        Sx, Sy, Sxy = self.Sx, self.Sy, self.Sxy
        # TWR conversion: raw R is round-trip distance; one-way distance
        # squared sum = Σ(R/2)² = (ΣR²) / 4
        SR = float((R * R).sum()) / 4.0
        n = self.n
        for _ in range(self.iters):                 # fixed count = deterministic
            z = n * (x * x + y * y) - 2.0 * x * Sx - 2.0 * y * Sy + Sxy - SR
            zx = 2.0 * n * x - 2.0 * Sx
            zy = 2.0 * n * y - 2.0 * Sy
            grad_sq = zx * zx + zy * zy
            if grad_sq <= self.z_floor:
                break
            scale = z / grad_sq
            dx = scale * zx
            dy = scale * zy
            # Bound step magnitude for trilateration (n=3) to prevent overshoot/divergence
            if n == 3:
                step = math.sqrt(dx * dx + dy * dy)
                max_step = 0.5 * self._field
                if step > max_step:
                    scale = max_step / step if step > 0 else 1.0
                    dx *= scale
                    dy *= scale
            x -= dx
            y -= dy
            # Iteration divergence guard: bail out if Newton step diverged beyond SANITY_FACTOR field from centroid
            cx, cy = self._centroid
            field = self._field if self._field > 0 else 1.0
            if (abs(x - cx) > SANITY_FACTOR * field or abs(y - cy) > SANITY_FACTOR * field):
                print("DIAG: newton_diverged returning centroid")
                return cx, cy
        return x, y

    # ---------- Public API ----------
    def solve(self, R):
        """
        Solve boat position from ToF/TWR two-way ranging distances.

        Stage 1: Chan `_chan(R)` computes the initial guess from ToF/TWR
        differences (TWR round-trip ranges converted to one-way distances).
        Stage 2: Scalar Newton `_newton(x, y, R)` refines using ToF/TWR equations.
        Fallbacks: geometry degradation check, sanity clamp, centroid fallback.
        Stateless cold-start: fresh R per update, no accumulated state.
        Added a diagnostic log for errors.
        """
        R = np.asarray(R, dtype=np.float64)
        if R.shape[0] != self.n:
            print(f"DIAG: shape_mismatch expected={self.n} got={R.shape[0]}")
            return self._centroid
        if self._degenerate():
            print("DIAG: degrade=true returning centroid")
            return self._centroid
        try:
            x, y = self._chan(R)
            print(f"DIAG: chan_guess x={x:.4f} y={y:.4f}")
        except Exception:
            print("DIAG: chan_exception returning centroid")
            return self._centroid
        if not (np.isfinite(x) and np.isfinite(y)):
            print("DIAG: nan_after_chan returning centroid")
            return self._centroid
        x, y = self._newton(x, y, R)
        if not (np.isfinite(x) and np.isfinite(y)):
            print("DIAG: nan_after_newton returning centroid")
            return self._centroid
        cx, cy = self._centroid
        field = self._field if self._field > 0 else 1.0
        if (abs(x - cx) > SANITY_FACTOR * field or abs(y - cy) > SANITY_FACTOR * field):
            print(f"DIAG: sanity_fallback x={x:.4f} y={y:.4f} cx={cx:.4f} cy={cy:.4f} field={field:.4f}")
            return self._centroid
        # Output bounds clamp: clip (x, y) to anchor min/max bounds
        anchor_xs = self.A[:, 0]
        anchor_ys = self.A[:, 1]
        x = float(np.clip(x, float(anchor_xs.min()), float(anchor_xs.max())))
        y = float(np.clip(y, float(anchor_ys.min()), float(anchor_ys.max())))
        print(f"DIAG: ok x={x:.4f} y={y:.4f}")
        return float(x), float(y)


def _get_solver(anchors):
    key = tuple(tuple(float(v) for v in a) for a in anchors)
    if _solver_cache["key"] != key:
        _solver_cache["key"] = key
        _solver_cache["solver"] = UWBPositioner(anchors)
    return _solver_cache["solver"]


def get_latest_blink_group():
    """Fetches the latest completed pulse heard by at least 3-4 anchors."""
    try:
        conn = psycopg2.connect(TIMESCALEDB_URI)
        cursor = conn.cursor()

        # Find the most recent blink sequence that has at least 4 anchor responses
        query = """
            SELECT blink_sequence
            FROM (
                    SELECT blink_sequence, COUNT(anchor_id) as cnt, MAX(timestamp) as max_ts
                    FROM raw_anchor_timestamps
                    WHERE tag_id != 'sim_frontend'
                    GROUP BY blink_sequence
                ) as grouped
            WHERE cnt >= 3
            ORDER BY max_ts DESC LIMIT 1;
        """
        cursor.execute(query)
        result = cursor.fetchone()
        if not result:
            conn.close()
            return None

        blink_seq = result[0]

        # Get the data for that specific sequence
        data_query = """
            SELECT r.anchor_id, r.raw_timestamp, a.x, a.y
            FROM raw_anchor_timestamps r
            JOIN anchor_positions a ON r.anchor_id = a.anchor_id
            WHERE r.blink_sequence = %s;
        """
        cursor.execute(data_query, (blink_seq,))
        rows = cursor.fetchall()
        conn.close()
        return rows
    except Exception as e:
        print(f"Database error: {e}")
        return None


def run_chan_solver(rows):
    """
    Parse raw anchor timestamps and solve boat position via Chan→Newton ToF/TWR pipeline.

    Raw timestamps are converted via R = t * TICK_TO_METER into two-way ranging
    distances (ToF/TWR), fed into the Chan (Stage 1) → Newton (Stage 2) pipeline.
    Stateless cold-start: fresh R per update, no accumulated state.
    Added a diagnostic log for errors.
    """
    if len(rows) < 3:
        print(f"DIAG: insufficient_rows={len(rows)}")
        return None

    # Parse rows: rows look like [('anchor_0', 148592034, 0.0, 0.0), ...]
    # Sort so Master Anchor (e.g., 'anchor_0') is always index 0
    rows = sorted(rows, key=lambda x: x[0])
    anchors = [[r[2], r[3]] for r in rows]
    raw_times = [r[1] for r in rows]
    R = [t * TICK_TO_METER for t in raw_times]
    print(f"DIAG: R={[round(v,6) for v in R]}")

    # ToF two-way ranging: convert raw timestamps to ranges (meters)
    R = [t * TICK_TO_METER for t in raw_times]

    try:
        solver = _get_solver(anchors)
        return solver.solve(R)
    except Exception as e:
        print(f"Solver error: {e}")
        A = np.asarray(anchors, dtype=np.float64)
        return float(A[:, 0].mean()), float(A[:, 1].mean())


def send_to_api(x, y, heading):
    try:
        payload = {
            "x": x,
            "y": y,
            "heading": heading
        }
        api_key = os.environ.get('BOAT_API_KEY', '')
        headers = {}
        if api_key:
            headers['x-api-key'] = api_key
        response = requests.post(TELEMETRY_API_URL, json=payload, timeout=2.0, headers=headers)
        if response.status_code == 200:
            print(f"Successfully sent to API: X: {x:.2f}, Y: {y:.2f}, Heading: {heading:.1f}°")
        else:
            print(f"API returned status {response.status_code}: {response.text}")
    except Exception as e:
        print(f"Error sending to API: {e}")

# Main Execution Loop
if __name__ == "__main__":
    print("Chan Algorithm Service Started...")
    print("Connecting to TimescaleDB and waiting for anchor data...")

    while True:
        data = get_latest_blink_group()
        if data:
            coords = run_chan_solver(data)
            if coords:
                x, y = coords

                # Calculate heading if we have a previous position
                if last_x is not None and last_y is not None:
                    dx = x - last_x
                    dy = y - last_y
                    # Only update heading if there's significant movement
                    if math.sqrt(dx**2 + dy**2) > 0.1:
                        # Calculate angle in degrees, 0 is North (Y+), 90 is East (X+)
                        angle_rad = math.atan2(dy, dx)
                        current_heading = (math.degrees(angle_rad) - 90) % 360
                        if current_heading < 0:
                            current_heading += 360

                last_x, last_y = x, y
                send_to_api(x, y, current_heading)

        time.sleep(0.05) # Run 20 times per second
