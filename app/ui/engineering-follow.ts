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

export function sample(path: Target[], t: number) {
  let lo = 0,
    hi = path.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (path[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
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

// Screen pixels. Bound a missed frame as well as sustained seek speed.
export function followStep(dx: number, dy: number, seconds: number, width: number, scale: number) {
  const dt = Math.min(0.05, Math.max(0, seconds));
  const distance = Math.hypot(dx, dy);
  if (distance <= 2 || !dt) return;
  const speed = Math.max(width * 1.25, scale * 24);
  const fraction = Math.min(-Math.expm1(-dt / 0.13), (speed * dt) / distance);
  return { x: dx * fraction, y: dy * fraction };
}
