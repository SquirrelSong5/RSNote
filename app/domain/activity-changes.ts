import type { ActivityNote } from './cli-activity.ts';
import { diffNotes } from './proposal-ops.ts';
import { midi, spanOf } from './score.js';

export type Score = Parameters<typeof diffNotes>[0];
export type Scope = { tracks?: number[]; start?: number; end?: number; side?: 'before' | 'after' };
export function position(track: number, n: { t: number; k: number; i: number }): ActivityNote {
  return { track, t: n.t, d: spanOf(n), k: n.k, midi: midi(n.k, n.i) };
}

export type EditOp = { track?: number; to?: number; start?: number; end?: number };
export function changedLocations(
  source: Score,
  result: Score,
  scope: Scope = {},
  ops: EditOp[] = [],
) {
  const before: ActivityNote[] = [],
    after: ActivityNote[] = [];
  const tracks = new Set<number>();
  let lo = Infinity,
    hi = 0;
  // Track moves change the index without changing a note ID.
  const destinations = new Map<string, number>();
  result.tracks.forEach((track, i) => {
    for (const clip of track.clips) for (const n of clip.ns) destinations.set(n.id, i + 1);
  });
  function add(list: ActivityNote[], track: number, n: { t: number; k: number; i: number }) {
    if (scope.tracks && !scope.tracks.includes(track)) return;
    if (n.t < (scope.start ?? 0) || n.t >= (scope.end ?? Infinity)) return;
    tracks.add(track);
    lo = Math.min(lo, n.t);
    hi = Math.max(hi, n.t + spanOf(n));
    if (list.length < 64) list.push(position(track, n));
  }
  for (const { track, n, m, id } of diffNotes(source, result)) {
    if (n) add(before, track, n);
    if (m) add(after, destinations.get(id) ?? track, m);
  }
  // Empty clips and track settings have a location even when no notes changed.
  if (!hi)
    for (const op of ops) {
      if (op.track) tracks.add(op.track);
      if (op.to) tracks.add(op.to);
      if (op.start !== undefined && op.end !== undefined) {
        lo = Math.min(lo, op.start);
        hi = Math.max(hi, op.end);
      }
    }
  return {
    before,
    after,
    tracks: (scope.tracks ?? [...tracks]).slice(0, 256),
    start: scope.start ?? (hi ? lo : undefined),
    end: scope.end ?? (hi || undefined),
    side: scope.side,
  };
}
