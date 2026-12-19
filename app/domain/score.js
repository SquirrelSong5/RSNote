import { keyFor, midi } from './pitch.ts';
import { voices } from './catalog.js';
import { recordingRequest, usesRecording } from './recording-layers.ts';
import { requestedSoundRoute } from './sound-scheme.ts';
const uid = () => crypto.randomUUID(),
  clamp = (v, l, h) => Math.max(l, Math.min(v, h)),
  pad = (n) => String(n).padStart(2, '0'),
  fmt = (t) =>
    pad(Math.floor(t / 600)) + ':' + pad(Math.floor(t / 10) % 60) + '.' + Math.floor(t % 10),
  // List times read like a music player, 0:12. The exact tick goes in a tooltip.
  clock = (t) => Math.floor(t / 600) + ':' + pad(Math.floor(t / 10) % 60),
  bytes = (s) => {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(s);
    let b = atob(s),
      u = new Uint8Array(b.length);
    for (let j = 0; j < u.length; j++) u[j] = b.charCodeAt(j);
    return u;
  };
const voice = voices.map((v) => v.name);
const base = voices.map((v) => v.label);
const oct = voices.map((v) => v.octave),
  pitch = (k, i = 0) =>
    'C C♯ D D♯ E F F♯ G G♯ A A♯ B'.split(' ')[midi(k, i) % 12] + (Math.floor(midi(k, i) / 12) - 1);
// New notes and single-note auditions share one velocity, so a preview picks the
// same recording layer that a freshly written note will play.
const defaultVelocity = 0.5;
const track = (name, i) => ({ name, i, clips: [], mute: false, solo: false }),
  clip = (a, b, ns = []) => ({ id: uid(), a, b, ns }),
  note = (t, i, k, a = defaultVelocity) => ({ id: uid(), t, i, k, a });
const blank = () => ({
  id: uid(),
  name: '未命名工程',
  tracks: [track('旋律', 0)],
  ref: null,
  lyrics: [],
  marks: [],
  bpm: 100,
  meter: 4,
  origin: 0,
  shift: 0,
});
function groupNotes(ns) {
  let cs = [],
    c;
  for (let n of ns.sort((a, b) => a.t - b.t)) {
    if (!c || n.t > c.b + 9 || n.t - c.a > 115) {
      if (c) c.b = Math.min(c.b, n.t);
      cs.push((c = clip(n.t, n.t + 5)));
    }
    c.ns.push(n);
    c.b = n.t + 5;
  }
  return cs;
}
const vis = (c, n) => n.t >= c.a && n.t < c.b;
// Stored notes are musical gestures. Only the playback/export boundary emits note-block hits.
const durationNames = { natural: '自然', hold: '延音', fade: '渐弱', repeat: '轮奏' };
const maxSpan = 6000;
const spanOf = (n) => n.tail?.ticks ?? 1;
function validTail(t) {
  return (
    t === undefined ||
    (t &&
      ['hold', 'fade', 'repeat', 'recording'].includes(t.kind) &&
      Number.isInteger(t.ticks) &&
      t.ticks >= (t.kind === 'recording' ? 1 : 2) &&
      t.ticks <= maxSpan &&
      (t.kind !== 'repeat' || (Number.isInteger(t.step) && t.step >= 1 && t.step < t.ticks)))
  );
}
// Approximate useful decay times for the bundled samples, before pitch scaling.
const spacing = [
  2.3, 2.5, 1.8, 2.3, 1.6, 2.2, 3.8, 1, 1, 1, 1.2, 1.4, 1, 1.8, 1.8, 1, 1.2, 1.5, 1.2, 1.5,
];
function pulseStep(n, t) {
  if (t.kind === 'recording') return Infinity;
  if (t.kind === 'repeat') return t.step;
  return clamp(Math.round(spacing[n.i] * 2 ** ((12 - n.k) / 12)), 1, t.ticks - 1);
}
function hits(n, span = spanOf(n)) {
  const out = [{ offset: 0, level: 1 }],
    tail = n.tail;
  if (!tail || tail.kind === 'recording' || span <= 1) return out;
  const step = pulseStep(n, tail);
  for (let d = step; d < span; d += step) {
    const level =
      tail.kind === 'repeat'
        ? 1
        : tail.kind === 'fade'
          ? Math.pow(0.14, d / Math.max(step, Math.floor((tail.ticks - 1) / step) * step))
          : 0.43;
    out.push({ offset: d, level });
  }
  return out;
}
function clipSpans(c) {
  const spans = new Map();
  if (!c.ns.some((n) => n.tail)) return spans;
  // The next written onset on this key takes priority over automatic pulses.
  const next = new Map();
  for (const n of c.ns.filter((n) => vis(c, n)).sort((a, b) => b.t - a.t)) {
    if (n.tail) spans.set(n.id, Math.max(1, Math.min(n.tail.ticks,
      (n.tail.kind === 'recording' ? c.b : (next.get(midi(n.k, n.i)) ?? c.b)) - n.t)));
    next.set(midi(n.k, n.i), n.t);
  }
  return spans;
}
function spansFor(tr) {
  const map = new Map();
  for (const c of tr.clips) for (const [key, value] of clipSpans(c)) map.set(key, value);
  return map;
}
/**
 * @typedef {import('./circuit.ts').CircuitProject['tracks'][number]} PlaybackTrack
 * @param {{ recordings?: boolean | ((note: PlaybackTrack['clips'][number]['ns'][number], track: PlaybackTrack) => boolean) }} [options]
 */
function* triggers(q, options = {}) {
  const { recordings = false } = options;
  for (const [r, tr] of q.tracks.entries())
    for (const c of tr.clips) {
      const spans = clipSpans(c);
      for (const n of c.ns)
        if (vis(c, n)) {
          const recorded = typeof recordings === 'function'
            ? recordings(n, tr)
            : recordings && usesRecording(q.samples, n.i, recordingRequest(n).articulation);
          if (recorded) {
            yield { ...n, r };
            continue;
          }
          if (!n.tail) {
            yield { ...n, r };
            continue;
          }
          for (const h of hits(n, spans.get(n.id)))
            yield { ...n, r, t: n.t + h.offset, a: n.a * h.level };
        }
    }
}
function roomFor(tr, c, n, recording = n.tail?.kind === 'recording') {
  // Extending a clip must not revive trimmed notes, cover another clip or cross a later key.
  let end = n.t + maxSpan;
  for (const other of tr.clips) if (other.a >= c.b) end = Math.min(end, other.a);
  for (const m of c.ns) if (m.t > n.t && (m.t >= c.b || (!recording && midi(m.k, m.i) === midi(n.k, n.i)))) end = Math.min(end, m.t);
  return Math.max(1, end - n.t);
}
function commitTail(c, n, tail) {
  const oldB = c.b;
  if (tail) n.tail = tail;
  else delete n.tail;
  // Remember the edge before auto-extension. Shortening the last note releases empty space.
  let end = c.originalEnd ?? oldB;
  for (const m of c.ns) if (m.t >= c.a && m.t < oldB) end = Math.max(end, m.t + spanOf(m));
  if (end > oldB) end = Math.min(end, Math.max(oldB, n.t + spanOf(n)));
  if (end > oldB) c.originalEnd ??= oldB;
  c.b = Math.max(c.a + 1, end);
  if (c.originalEnd >= c.b) delete c.originalEnd;
}
function tailText(n, span) {
  if (!n.tail) return '自然';
  if (n.tail.kind === 'recording') return '实录 · ' + (span / 10).toFixed(1) + ' 秒';
  return durationNames[n.tail.kind] + ' · ' + (span / 10).toFixed(1) + ' 秒';
}
// When an arrangement cut crosses a tail, keep all remaining pulses on the right.
function splitGesture(c, t, samples, scheme = undefined, trackRoute = undefined) {
  delete c.originalEnd;
  const b = structuredClone(c);
  b.id = uid();
  b.a = t;
  const spans = clipSpans(c);
  b.ns = b.ns.filter((n) => !n.tail || n.t >= t || n.t + spanOf(n) <= t);
  b.ns.forEach((n) => (n.id = uid()));
  for (const n of c.ns)
    if (n.tail && vis(c, n) && n.t < t && n.t + spanOf(n) > t &&
      ((scheme && requestedSoundRoute(scheme, trackRoute, n.soundRoute).route === 'vanilla') ||
        !usesRecording(samples, n.i, recordingRequest(n).articulation))) {
      for (const { offset, level } of hits(n, spans.get(n.id)))
        if (n.t + offset >= t) {
          const { tail, ...pulse } = n;
          b.ns.push({ ...pulse, id: uid(), t: n.t + offset, a: n.a * level });
        }
    }
  c.b = t;
  return b;
}
function free(r, a, b, skip = []) {
  return a >= 0 && b > a && !r.clips.some((c) => !skip.includes(c.id) && c.a < b && c.b > a);
}
function moveClip(c, dt) {
  if (c.originalEnd != null) c.originalEnd += dt;
  c.a += dt;
  c.b += dt;
  c.ns.forEach((n) => (n.t += dt));
}
function modify(q, ids, d, dk = 0, v = null) {
  let set = new Set(ids);
  for (let r of q.tracks) {
    let hits = new Set(),
      moves = [];
    for (let c of r.clips)
      for (let n of c.ns)
        if (vis(c, n)) {
          if (set.has(n.id)) moves.push({ n, c });
          else hits.add(n.t + '_' + midi(n.k, n.i));
        }
    for (let { n, c } of moves) {
      const t = n.t + d,
        key = midi(n.k, n.i) + dk;
      if (
        t < 0 ||
        t + spanOf(n) > 360000 ||
        key < 0 ||
        key > 127 ||
        (hits.has(t + '_' + key) && (d || dk))
      )
        return false;
      hits.add(t + '_' + key);
      n.t = t;
      n.k = keyFor(key, v ?? n.i);
      if (v != null) n.i = v;
      const a = Math.min(c.a, t),
        b = Math.max(c.b, t + 1);
      if (
        !free(r, a, b, [c.id]) ||
        ((a !== c.a || b !== c.b) && c.ns.some((o) => o !== n && !vis(c, o) && o.t >= a && o.t < b))
      )
        return false;
      c.a = a;
      c.b = b;
    }
    if (d || dk)
      for (const { n, c } of moves)
        if (n.tail) {
          const span = Math.min(spanOf(n), roomFor(r, c, n));
          if (n.t + span > c.b) {
            c.originalEnd ??= c.b;
            c.b = n.t + span;
          }
        }
  }
  return true;
}
const trackNotes = (tr) => tr.clips.flatMap((c) => c.ns.filter((n) => vis(c, n)));
function all(q) {
  const out = [];
  q.tracks.forEach((r, j) =>
    r.clips.forEach((c) =>
      c.ns.forEach((n) => {
        if (vis(c, n)) out.push({ ...n, r: j });
      }),
    ),
  );
  return out;
}
const heard = (r, q) => !q.tracks[r].mute && (!q.tracks.some((t) => t.solo) || q.tracks[r].solo);

export {
  defaultVelocity,
  midi,
  keyFor,
  clamp,
  uid,
  bytes,
  heard,
  triggers,
  hits,
  clipSpans,
  tailText,
  pulseStep,
  roomFor,
  durationNames,
  voice,
  fmt,
  clock,
  commitTail,
  validTail,
  maxSpan,
  spanOf,
  vis,
  all,
  free,
  moveClip,
  splitGesture,
  modify,
  trackNotes,
  base,
  pad,
  track,
  pitch,
  clip,
  note,
  spansFor,
  blank,
  groupNotes,
  oct,
};
