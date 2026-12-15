import { voices } from './catalog.js';
import { midi } from './pitch.ts';

import type { RecordingLayer } from './recording-layers.ts';

type Zone = { id?: string; root?: number; unpitched?: boolean; layer?: RecordingLayer };

export function sampleRoot(s: Zone) {
  return (
    s.root ??
    midi(
      12,
      voices.findIndex((v) => v.id === s.id),
    )
  );
}
export const sampleKey = (s: Zone) =>
  s.id + ':' + sampleRoot(s) +
  (s.layer ? ':' + JSON.stringify([s.layer.articulation, s.layer.velocity, s.layer.durationMs]) : '');

// Choose by band midpoint, then transpose to the playable center. A tie
// always favors the lower recording, independent of import order.
export function selectSample<T extends Zone>(
  samples: readonly T[] | undefined,
  i: number,
  target: number,
  center = target,
) {
  let sample: T | undefined;
  let root = midi(12, i);
  for (const s of samples ?? []) {
    if (s.id !== voices[i].id || s.layer) continue;
    const candidate = s.root ?? midi(12, i);
    const diff = Math.abs(candidate - target) - Math.abs(root - target);
    if (!sample || diff < 0 || (diff === 0 && candidate < root)) {
      root = candidate;
      sample = s;
    }
  }
  const shift = sample?.unpitched ? 0 : center - root;
  const kind = !sample ? 'synth' : shift ? 'transposed' : 'original';
  return { sample, root, shift, kind };
}
export function parseRoot(value: string) {
  if (!/^\d{1,3}$/.test(value) || Number(value) > 127) throw Error('根音须为 MIDI 0–127 的整数');
  return Number(value);
}
