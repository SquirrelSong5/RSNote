import { midi, voice } from '../domain/score.js';
import { tip } from './dom.js';
import { update } from './history.js';
import { state } from './session.js';
import { voiceName } from './instruments.js';
import { retargetTrack } from '../domain/voice-slots.ts';

type Note = { k: number; i: number };

function outsideRange(notes: Note[], i: number) {
  return notes.some((n) => {
    const k = midi(n.k, n.i) - midi(0, i);
    return k < 0 || k > 24;
  });
}

// A deliberate whole-track change includes notes hidden by clip trimming. Pitches stay.
export function changeTrackVoice(index: number, i: number) {
  const track = state.p.tracks[index];
  const notes: Note[] = track.clips.flatMap((clip) => clip.ns);
  if ((state.p.buildSoundScheme ?? state.p.buildRange) === 'vanilla' && outsideRange(notes, i)) {
    tip('有音超出' + voiceName(i) + '的音域，没有换');
    return false;
  }
  if (track.i === i && notes.every((n) => n.i === i)) return true;
  update('换音色 · ' + voiceName(i), () => retargetTrack(track, i, voice[track.i]));
  return true;
}
