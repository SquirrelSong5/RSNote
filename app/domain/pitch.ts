import { voices } from './catalog.js';

export const midi = (k: number, i = 0) => 54 + k + 12 * voices[i].octave;
export const keyFor = (key: number, i = 0) => key - midi(0, i);
