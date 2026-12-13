import type { CircuitPosition } from '../domain/circuit.ts';

type Target = { t: number; x: number; y: number };

// Orthographic projection keeps the extent of each cube identical. Only the
// projected centres are needed, even for a chord spanning several lanes.
export function followPath(
  groups: Map<number, CircuitPosition[]>,
  project: (x: number, y: number, z: number) => number[],
) {
  const path: Target[] = [];
  // noteIndex inserts groups in playback order.
  for (const [t, notes] of groups) {
    let left = Infinity,
      right = -Infinity,
      top = Infinity,
      bottom = -Infinity;
    for (const b of notes) {
      const [x, y] = project(b.x, b.y, b.z);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    path.push({ t, x: (left + right) / 2, y: (top + bottom) / 2 });
  }
  return path;
}

function after(path: Target[], t: number) {
  let lo = 0,
    hi = path.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (path[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function sample(path: Target[], t: number) {
  const lo = after(path, t);
  if (!lo) return path[0];
  const a = path[lo - 1],
    b = path[lo];
  if (!b) return a;
  // Hold during long rests, allowing more travel time for distant entries.
  const gap = b.t - a.t;
  const span = Math.min(gap, 12 + Math.hypot(b.x - a.x, b.y - a.y) * 0.6);
  const u = Math.max(0, 1 - (b.t - t) / span);
  const f = gap <= 3 ? u : u * u * (3 - 2 * u);
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

// Ticks are 100 ms. A triangular window rounds bends and rejects alternating
// lane offsets. Lead by the damping time less half a highlighted tick.
export function followTarget(path: Target[], tick: number, seconds: number) {
  // Evaluate at the middle of the elapsed frame to avoid a frame-rate-dependent lead.
  const time = tick + 0.8 - Math.min(0.05, seconds) * 5;
  let x = 0,
    y = 0;
  for (let i = -3; i <= 3; i++) {
    const p = sample(path, time + i * 0.5);
    x += p.x * (4 - Math.abs(i));
    y += p.y * (4 - Math.abs(i));
  }
  return { x: x / 16, y: y / 16 };
}

// Screen pixels. Limit speed only during continuous motion.
export function followStep(dx: number, dy: number, seconds: number, width: number, scale: number) {
  const dt = Math.min(0.05, Math.max(0, seconds));
  const distance = Math.hypot(dx, dy);
  if (distance <= 2 || !dt) return;
  const speed = Math.max(width * 1.25, scale * 24);
  const fraction = Math.min(-Math.expm1(-dt / 0.13), (speed * dt) / distance);
  return { x: dx * fraction, y: dy * fraction };
}

// Rows run along world X, which need not be horizontal after a rotation.
export function followRoute(
  groups: Map<number, CircuitPosition[]>,
  project: (x: number, y: number, z: number) => number[],
  straight: boolean,
) {
  const [dx, dy] = project(1, 0, 0);
  const length = Math.hypot(dx, dy);
  const u = dx / length,
    v = dy / length;
  const path = followPath(groups, project);
  const rows = path.map(({ t }) => {
    let left = Infinity,
      right = -Infinity,
      low = Infinity,
      high = -Infinity;
    for (const b of groups.get(t)) {
      const [x, y] = project(b.x, b.y, b.z);
      const along = u * x + v * y,
        across = u * y - v * x;
      left = Math.min(left, along);
      right = Math.max(right, along);
      low = Math.min(low, across);
      high = Math.max(high, across);
    }
    return { t, left, right, low, high };
  });
  const track = rows.map(({ t, left, right }, i) => {
    if (straight) {
      // Two blocks per 1–4 ticks. Advance the leading and trailing lanes
      // at minimum pace through short rests, ignoring distant sections.
      const pace = length / 2;
      for (let j = i - 1; j >= 0 && t - rows[j].t <= 8; j--)
        right = Math.max(right, rows[j].right + pace * (t - rows[j].t));
      for (let j = i + 1; j < rows.length && rows[j].t - t <= 8; j++)
        left = Math.min(left, rows[j].left - pace * (rows[j].t - t));
    }
    return { t, x: (left + right) / 2, y: 0 };
  });
  return { path, rows, track, u, v };
}

export function followMotion() {
  let previous: number, holdUntil: number;
  return (
    route: ReturnType<typeof followRoute>,
    tick: number,
    dt: number,
    x: number,
    y: number,
    scale: number,
    width: number,
    height: number,
  ) => {
    const { path, rows, track, u, v } = route;
    // A fresh clock, a loop wrap or a skipped stretch discards the old
    // tracking error. During a rest stay at the next entry until it plays.
    const jump = previous == null || tick < previous || tick - previous > 2;
    previous = tick;
    if (jump) {
      const goal = path[after(path, Math.floor(tick) - 1)] ?? path.at(-1);
      holdUntil = goal.t;
      return { x: goal.x * scale - x, y: goal.y * scale - y };
    }
    if (tick <= holdUntil) return;
    const along = followTarget(track, tick, dt).x * scale - (u * x + v * y);
    // Fit the local band of lanes with a margin. The camera can remain
    // anywhere in the feasible interval, so a departing lane never pulls it back.
    let low = Infinity,
      high = -Infinity;
    for (let i = after(path, tick - 6); i < rows.length && rows[i].t <= tick + 6; i++) {
      low = Math.min(low, rows[i].low * scale);
      high = Math.max(high, rows[i].high * scale);
    }
    const radius = 0.4 * Math.min(width / Math.abs(v), height / Math.abs(u));
    const cross = u * y - v * x;
    const across =
      high - low > 2 * radius
        ? (low + high) / 2 - cross
        : Math.max(high - radius, Math.min(low + radius, cross)) - cross;
    return followStep(u * along - v * across, v * along + u * across, dt, width, scale);
  };
}
