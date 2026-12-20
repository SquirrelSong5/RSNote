import { formatRoots } from './recorded-public-sound.ts';
import { voices } from './catalog.js';
import releases from './releases.json' with { type: 'json' };
import { midi } from './pitch.ts';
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

// 「选音色」里挑录音乐器时用：Java 26.1 起有 20 个原版乐器位，之前 16 个。
export function slotCount(gameVersion?: string) {
  const version = releases.indexOf(gameVersion);
  return version >= 0 && version <= releases.indexOf('26.1') ? voices.length : 16;
}

type SlotProject = { gameVersion?: string; tracks: Track[]; samples?: readonly { id: string }[] };
// 给第 r 轨的录音挑一个原版乐器位，不改到别的轨。
// 本轨的乐器位没有别的轨在用时直接换掉它；否则找一个整个工程都没用、也没录音的位。
export function recordingSlot(project: SlotProject, r: number) {
  const others = project.tracks.filter((_, j) => j !== r);
  const free = (i: number) => slotUsage(others, i).affected === 0;
  const own = project.tracks[r].i;
  if (free(own)) return own;
  for (let i = 0; i < slotCount(project.gameVersion); i++)
    if (i !== own && free(i) && !project.samples?.some((s) => s.id === voices[i].id)) return i;
}

type Retarget = { i: number; name: string; clips: { ns: { i: number; k: number }[] }[] };
// 整轨移到另一个乐器位，音高不变。包括被片段裁掉的音。
export function retargetTrack(track: Retarget, i: number, defaultName = voices[track.i].name) {
  for (const clip of track.clips)
    for (const n of clip.ns) {
      n.k = midi(n.k, n.i) - midi(0, i);
      n.i = i;
    }
  if (track.name === defaultName) track.name = voices[i].name;
  track.i = i;
}

// 录音乐器的音域：只取这条轨实际写到的键。空轨取 G3–C5，四档力度合计仍在工程上限内。
// 逐键录音不变调，没写到的键不打进工程，工程才放得下整套钢琴的常用音。
export function trackRoots(track: Retarget) {
  const keys = track.clips.flatMap((c) => c.ns.map((n) => midi(n.k, n.i)));
  if (!keys.length) return '55-72';
  return formatRoots(keys);
}

/** [MIDI, 力度] pairs of a track, for fitting recording layers to the notes. */
export function trackNotes(track: { clips: { ns: { i: number; k: number; a?: number }[] }[] }) {
  return track.clips.flatMap((c) => c.ns.map((n): [number, number] => [midi(n.k, n.i), n.a ?? 1]));
}
