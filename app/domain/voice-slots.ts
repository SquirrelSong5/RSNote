import { voices } from './catalog.js';
import type { Sample } from './samples.ts';

// The score keeps catalog indices. Only event IDs identify project overrides.
export function slotSample<T extends Partial<Pick<Sample, 'id'>>>(
  samples: readonly T[] | undefined,
  i: number,
) {
  const id = voices[i].id;
  return samples?.find((sample) => sample.id === id);
}

type Track = { i: number; clips: { ns: { i: number }[] }[] };
export function slotUsage(tracks: Track[], i: number) {
  let affected = 0;
  let notes = 0;
  for (const track of tracks) {
    const before = notes;
    for (const clip of track.clips) for (const note of clip.ns) if (note.i === i) notes++;
    // Count empty tracks that will write this slot and trimmed notes too.
    if (track.i === i || notes !== before) affected++;
  }
  return { affected, notes };
}
