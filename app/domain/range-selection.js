import { vis, modify, clipSpans, spanOf, voice } from './score.js';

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
