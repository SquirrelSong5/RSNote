import { midi } from './pitch.ts';
import { sampleRoot, selectSample } from './multisample.ts';
import { voices } from './catalog.js';
import type { CircuitProject } from './circuit.ts';

type Band = {
  i: number;
  keys: number[];
  shift: number;
  slot: number;
  target: number;
  cost: number;
  unpitched?: boolean;
  level?: number;
};

// Minecraft resolves a single sound event per instrument. Reserve original
// events first, then keep each recorded voice on its own base when possible.
export function allocateRecordingSlots(
  groups: readonly { i: number }[],
  slots: number,
  reserved: ReadonlySet<number>,
) {
  const available = Array.from({ length: slots }, (_, slot) => slot).filter(
    (slot) => !reserved.has(slot),
  );
  const remaining = new Set(available);
  const capacity = Math.min(groups.length, available.length);
  const assigned = groups.map(({ i }, j) => (j < capacity && remaining.delete(i) ? i : -1));
  const free = [...remaining];
  for (let j = 0; j < capacity; j++) if (assigned[j] < 0) assigned[j] = free.shift();
  return { assigned, available, remaining: free };
}

// A band's keys are distinct MIDI numbers. The sample at 12 clicks must be
// within 12 semitones of every key, even if there is no recording there.
function band(q: CircuitProject, i: number, keys: number[]): Band {
  const lo = keys[0],
    hi = keys.at(-1),
    target = (lo + hi) / 2;
  const { root, sample } = selectSample(q.samples, i, target);
  if (sample?.unpitched)
    return { i, keys, slot: -1, target: root, shift: root - midi(12, i), cost: 0, unpitched: true };
  const center = Math.max(hi - 12, Math.min(lo + 12, root));
  return {
    i,
    keys,
    slot: -1,
    shift: center - midi(12, i),
    target,
    cost: keys.reduce((sum, k) => sum + (root - k) ** 2, 0),
  };
}

// Cover from the lowest uncovered key. Any interval covering that key ends
// no higher than key+24, so this minimizes slots before quality improvements.
export function partitionBands(q: CircuitProject, i: number, keys: number[]) {
  const groups: number[][] = [];
  // Fixed-pitch hits use one unchanged recording per root, regardless of span.
  // Never mix them with tuned samples, including when a sparse score skips a zone.
  let previous: number | undefined;
  const fixed =
    q.samples?.filter((s) => s.unpitched && s.id === voices[i].id).map(sampleRoot) ?? [];
  for (const key of keys) {
    const selected = fixed.length ? selectSample(q.samples, i, key) : undefined;
    const root = selected?.sample?.unpitched ? selected.root : undefined;
    const first = groups.at(-1)?.[0];
    const split =
      root === undefined &&
      first !== undefined &&
      (key > first + 24 || fixed.some((r) => r > first && r < key));
    if (!groups.length || root !== previous || split) groups.push([]);
    groups.at(-1).push(key);
    previous = root;
  }
  return groups
    .map((keys) => band(q, i, keys))
    .sort((a, b) => Math.abs(a.shift) - Math.abs(b.shift));
}

export function cover(q: CircuitProject, i: number, keys: number[], slot: number, free: number[]) {
  const bands = partitionBands(q, i, keys);
  for (const b of bands) b.slot = b === bands[0] && slot >= 0 ? slot : (free.shift() ?? -1);
  return bands;
}

// Spend only genuinely spare slots. Rank splits across all voices, avoiding
// a track-order bias. Onsets and repeated tail pulses have identical weight.
export function refine(q: CircuitProject, bands: Band[], free: number[]) {
  if (!q.samples?.length) return;
  while (free.length) {
    let best: { index: number; left: Band; right: Band; gain: number };
    for (const [index, b] of bands.entries()) {
      if (!b.cost) continue;
      for (let j = 1; j < b.keys.length; j++) {
        const left = band(q, b.i, b.keys.slice(0, j)),
          right = band(q, b.i, b.keys.slice(j));
        const gain = b.cost - left.cost - right.cost;
        if (gain > (best?.gain ?? 0)) best = { index, left, right, gain };
      }
    }
    if (!best) break;
    const { index, left, right } = best;
    const [near, far] =
      Math.abs(left.shift) <= Math.abs(right.shift) ? [left, right] : [right, left];
    near.slot = bands[index].slot;
    far.slot = free.shift();
    left.level = right.level = bands[index].level;
    bands.splice(index, 1, left, right);
  }
}
