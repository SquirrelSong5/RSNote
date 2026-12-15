import { voices } from '../domain/catalog.js';
import { blank, clip, note, track, uid } from '../domain/score.js';

export function threeRouteProject() {
  const notes = voices.slice(0, 16).flatMap((voice, i) =>
    voice.id === 'flute' ? [] : [note(i, i, 12)],
  );
  notes.push(note(16, 0, 33), note(17, 0, 33), note(18, 0, 67));
  return {
    ...blank(),
    revision: uid(),
    name: '原声、借底座与头颅',
    gameVersion: '1.21.11',
    buildSoundScheme: 'auto' as const,
    tracks: [{ ...track('三种发声', 0), clips: [clip(0, 20, notes)] }],
  };
}
