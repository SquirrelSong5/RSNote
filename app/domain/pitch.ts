import { voices } from './catalog.js';

export const midi = (k: number, i = 0) => 54 + k + 12 * voices[i].octave;
export const keyFor = (key: number, i = 0) => key - midi(0, i);

/** Note name from a MIDI number, for example C4 or F♯3. */
export const pitchName = (m: number) =>
  'C C♯ D D♯ E F F♯ G G♯ A A♯ B'.split(' ')[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
