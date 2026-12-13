import { vis, modify, clipSpans, spanOf, voice } from './score.js';

export function rangeSelection(project, tracks, range, mode = 'notes') {
  const chosen = new Set(tracks);
  return project.tracks.map((r, j) => {
    const clips = chosen.has(j) ? r.clips.filter((c) => c.a < range[1] && c.b > range[0]) : [];
    const notes = clips.flatMap((c) =>
      c.ns.filter((n) => vis(c, n) && (mode === 'clips' || (n.t >= range[0] && n.t < range[1]))),
    );
    return {
      j,
      ids: notes.map((n) => n.id),
      clips: mode === 'clips' ? clips.map((c) => c.id) : [],
    };
  });
}
export function alignRange(project, range) {
  const bar = (600 / project.bpm) * project.meter,
    origin = project.origin || 0;
  return [
    Math.max(0, Math.floor(origin + Math.floor((range[0] - origin) / bar) * bar)),
    Math.min(360000, Math.ceil(origin + Math.ceil((range[1] - origin) / bar) * bar)),
  ];
}
// Work on a clone: rejection never partially applies a batch. Preserve every audible tail,
// including unselected notes that a transposed onset could otherwise cut short.
export function trialTransform(source, ids, { d = 0, k = 0, v = null } = {}) {
  if (![d, k].every(Number.isInteger) || (v !== null && (!Number.isInteger(v) || !voice[v])))
    return null;
  const q = structuredClone(source),
    spans = new Map();
  for (const r of source.tracks)
    for (const c of r.clips) {
      const effective = clipSpans(c);
      for (const n of c.ns) if (vis(c, n)) spans.set(n.id, effective.get(n.id) ?? spanOf(n));
    }
  if (!modify(q, ids, d, k, v)) return null;
  for (const r of q.tracks)
    for (const c of r.clips) {
      const effective = clipSpans(c);
      for (const n of c.ns)
        if (vis(c, n)) {
          if ((effective.get(n.id) ?? spanOf(n)) < (spans.get(n.id) ?? 1)) return null;
        }
    }
  return q;
}
