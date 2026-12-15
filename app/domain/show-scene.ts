import type { CircuitPlan, CircuitBlock } from './circuit.ts';
import {
  emptyShow,
  type Show,
  type XYZ,
  type PathKey,
  type Seat,
  type Cloud,
  type CloudKey,
} from './show.ts';

export const zero: XYZ = [0, 0, 0];
export const xyz = (f: (i: number) => number): XYZ => [f(0), f(1), f(2)];
export const add = (a: XYZ, b: XYZ, k = 1) => xyz((i) => a[i] + b[i] * k);
export const dot = (a: XYZ, b: XYZ) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const centre = (b: CircuitBlock): XYZ => [b.x, b.y, b.z];

function upperBound(keys: { t: number }[], t: number) {
  let lo = 0,
    hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (keys[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function path(keys: PathKey[], t: number) {
  const i = upperBound(keys, t);
  if (!i) return keys[0].v;
  const a = keys[i - 1],
    b = keys[i];
  return !b || a.hold ? a.v : add(a.v, add(b.v, a.v, -1), (t - a.t) / (b.t - a.t));
}
export function pose(v: Seat, t: number) {
  const at = path(v.position, t);
  const [yaw, pitch] = path(v.look, t).map((n) => (n * Math.PI) / 180);
  const c = Math.cos(yaw),
    s = Math.sin(yaw),
    u = Math.cos(pitch),
    w = Math.sin(pitch);
  const right: XYZ = [c, 0, s],
    up: XYZ = [-s * w, u, c * w],
    forward: XYZ = [s * u, w, -c * u];
  const rotate = (p: XYZ) => xyz((i) => right[i] * p[0] + up[i] * p[1] - forward[i] * p[2]);
  const eye = v.offset ? add(at, rotate(path(v.offset, t))) : at;
  return { at, eye, rotate, right, up, forward, fov: v.fov };
}
export type Camera = ReturnType<typeof pose>;
export type Dot = { id: string; pos: XYZ; r: number; rgb: number; birth: number };
export const anchorKey = (id: string, t: number) => id + '@' + t;
export function sceneFor(plan: CircuitPlan, show: Show = emptyShow()) {
  const { x, y, z } = plan.size,
    distance = Math.max(6, x * 0.72, z * 0.68);
  const fallback: Seat = {
    id: '全景',
    position: [{ t: 0, v: [x / 2, y / 2 + distance * 0.5, z / 2 + distance] }],
    look: [{ t: 0, v: [0, -26.565, 0] }],
    fov: 56,
  };
  const views = show.views.length ? show.views : [fallback];
  const anchors = new Map<string, XYZ>();
  const hits = new Set<string>();
  const ambiguous = new Set<string>();
  if (show.layers.some((l) => l.note || l.pulse))
    for (const b of plan.blocks)
      if (b.id === 'note_block') {
        const key = anchorKey(b.noteId, 2 * b.t);
        if (anchors.has(key)) ambiguous.add(key);
        anchors.set(key, centre(b));
        hits.add(anchorKey('*', 2 * b.t));
        hits.add(anchorKey(String(b.r + 1), 2 * b.t));
      }
  const missing = show.layers
    .filter((l) => l.note && !anchors.has(anchorKey(l.note.id, l.note.t)))
    .map((l) => l.id);
  for (const key of ambiguous) anchors.delete(key);
  const conflicts = show.layers
    .filter((l) => l.note && ambiguous.has(anchorKey(l.note.id, l.note.t)))
    .map((l) => l.id);
  // Index sparse channels once. A seek reconstructs emission times without scanning the full score.
  const channels = new Map<Cloud, Map<string, CloudKey[]>>();
  for (const l of show.layers) {
    const indices = new Map<string, CloudKey[]>();
    for (const key of l.keys ?? [])
      for (const k of Object.keys(key)) {
        if (k === 't') continue;
        if (!indices.has(k)) indices.set(k, []);
        indices.get(k).push(key);
      }
    channels.set(l, indices);
  }
  return { plan, show, views, anchors, hits, missing, conflicts, channels };
}
export type ShowScene = ReturnType<typeof sceneFor>;
function random(n: number) {
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1;
}
function channel<K extends Exclude<keyof CloudKey, 't'>>(
  channels: Map<string, CloudKey[]>,
  t: number,
  k: K,
  initial: NonNullable<CloudKey[K]>,
  origin = 0,
) {
  const keys = channels.get(k);
  if (!keys) return initial;
  const i = upperBound(keys, t),
    prev = keys[i - 1],
    next = keys[i];
  const a = prev?.[k] ?? initial;
  if (!next || k === 'points' || k === 'color') return a;
  if (!prev && t <= origin) return initial;
  const start = prev?.t ?? origin,
    b = next[k],
    f = (t - start) / (next.t - start);
  return (
    typeof a === 'number'
      ? a + ((b as number) - a) * f
      : add(a as XYZ, add(b as XYZ, a as XYZ, -1), f)
  ) as NonNullable<CloudKey[K]>;
}
function localDots(scene: ShowScene, l: Cloud, t: number, actor: Camera, out: Dot[]) {
  const origin = l.actor
    ? actor.at
    : l.note
      ? scene.anchors.get(anchorKey(l.note.id, l.note.t))
      : l.route
        ? path(l.route, t)
        : zero;
  // A missing anchor cannot silently fall back to the stage origin.
  if (!origin) return;
  const channels = scene.channels.get(l);
  let move = channel(channels, t, 'move', zero, l.interpolateFrom),
    scale = channel(channels, t, 'scale', 1, l.interpolateFrom),
    spread = channel(channels, t, 'scatter', zero, l.interpolateFrom);
  const pulse = l.pulse;
  if (pulse) {
    for (let d = 0; d < pulse.decay; d++)
      if (scene.hits.has(anchorKey(String(pulse.track ?? '*'), t - d))) {
        const amplitude = 1 - d / pulse.decay;
        move = add(move, pulse.move ?? zero, amplitude);
        scale += (pulse.scale ?? 0) * amplitude;
        spread = add(spread, pulse.scatter ?? zero, amplitude);
        break;
      }
  }
  const spin = channel(channels, t, 'spin', zero, l.interpolateFrom),
    cos = spin.map(Math.cos),
    sin = spin.map(Math.sin);
  const r = channel(channels, t, 'radius', l.radius, l.interpolateFrom),
    rgb = parseInt(channel(channels, t, 'color', l.color).slice(1), 16);
  const points = channel(channels, t, 'points', l.points);
  points.forEach((v, j) => {
    const p = xyz((i) => v[i] * scale + spread[i] * random((l.seed ?? 0) + j * 3 + i));
    for (let i = 0; i < 3; i++) {
      const a = (i + 1) % 3,
        b = (i + 2) % 3;
      [p[a], p[b]] = [p[a] * cos[i] - p[b] * sin[i], p[a] * sin[i] + p[b] * cos[i]];
    }
    const local = add(add(p, l.at), move);
    out.push({
      id: l.id,
      pos: add(origin, l.turn ? actor.rotate(local) : local),
      r,
      rgb,
      birth: t,
    });
  });
}
// Evaluate the current pose or reconstruct only still-living emissions at their birth poses.
export function sampleShow(scene: ShowScene, seat: Seat, t: number) {
  if (!Number.isInteger(t) || t < 0 || t > 720000) throw Error('请指定绝对游戏刻 0–720000');
  const camera = pose(seat, t),
    dots: Dot[] = [];
  for (const l of scene.show.layers) {
    if (l.hidden) continue;
    const [start, end] = l.life;
    if (!l.emit) {
      if (t >= start && t < end) localDots(scene, l, t, camera, dots);
      continue;
    }
    const { period, ttl } = l.emit;
    const first = start + Math.max(0, Math.ceil((t - ttl + 1 - start) / period)) * period;
    for (let u = first; u <= t && u < end; u += period) localDots(scene, l, u, pose(seat, u), dots);
  }
  return { camera, dots };
}
