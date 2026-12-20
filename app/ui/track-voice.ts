import { midi, voice } from '../domain/score.js';
import { update } from './history.js';
import { state } from './session.js';
import { voiceName } from './instruments.js';
import { retargetTrack } from '../domain/voice-slots.ts';

type Note = { k: number; i: number };
const transposedKey = (n: Note, i: number) => midi(n.k, n.i) - midi(0, i);

export function outsideRange(notes: Note[], i: number) {
  return notes.filter((n) => {
    const k = transposedKey(n, i);
    return k < 0 || k > 24;
  }).length;
}

// A deliberate whole-track change includes notes hidden by clip trimming.
export function changeTrackVoice(index: number, i: number, keep: boolean) {
  const track = state.p.tracks[index];
  const notes: Note[] = track.clips.flatMap((clip) => clip.ns);
  if(keep && notes.some(n=>midi(n.k,i)<0||midi(n.k,i)>127)){
    alert('保留调音次数会超出 MIDI 0–127，请关闭该选项');
    return false;
  }
  if (!keep && (state.p.buildSoundScheme ?? state.p.buildRange) === 'vanilla' && outsideRange(notes, i)) {
    alert('有音超出目标音域，请换音色或开启“保留调音次数”');
    return false;
  }
  if (track.i === i && notes.every((n) => n.i === i)) return true;
  update('整轨换音色 · ' + voiceName(i), () => {
    if (!keep) return retargetTrack(track, i, voice[track.i]);
    for (const n of notes) n.i = i;
    if (track.name === voice[track.i]) track.name = voice[i];
    track.i = i;
  });
  return true;
}
