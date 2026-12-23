import { voices } from './catalog.js';
import { midi } from './pitch.ts';
import { selectSample } from './multisample.ts';
import { recordingRequest, selectRecording, usesRecording } from './recording-layers.ts';
import { baseSlots, rangeError, requestedSoundRoute, type SoundMode, type SoundRange } from './sound-scheme.ts';
import type { CircuitProject } from './circuit.ts';

// A note block always plays at volume 3.0, and the client clamps
// 3.0 × (volume in sounds.json) to 0–1. So a quarter of full loudness is
// volume 1/12, and a sound definition can only make a note quieter.
// attenuation_distance is multiplied by max(1, 3.0 × volume). A quieter
// definition needs 48 to be heard from as far away as an untouched one.
// Verified in the official 1.16.5, 1.20 and 26.1.2 clients, see docs/音色.md.
export const noteBlockVolume = 3;
export const noteBlockReach = 48;
export const velocityTiers = 4;

export function velocityTier(a: number) {
  return Math.max(1, Math.min(velocityTiers, Math.round(a * velocityTiers)));
}

export const levelSuffix = (level?: number) => (level === undefined ? '' : '.v' + Math.round(level * 100));

export function validLevel(level: unknown) {
  if (level === undefined) return true;
  for (let max = 2; max <= velocityTiers; max++)
    for (let tier = 1; tier < max; tier++) if (level === tier / max) return true;
  return false;
}

export function soundDefinition(name: string, level?: number) {
  return level === undefined ? name
    : { name, volume: Number((level / noteBlockVolume).toFixed(4)), attenuation_distance: noteBlockReach };
}

type Track = CircuitProject['tracks'][number];
type Note = Track['clips'][number]['ns'][number];
/**
 * How one note answers to velocity:
 * vanilla: a game sound, always at full loudness.
 * layer: velocity already picked one of several recordings.
 * gain: one recording, so the sound definition carries the loudness.
 * missing: no recording to play.
 */
export type VelocityKind = 'vanilla' | 'layer' | 'gain' | 'missing';

export function velocityKinds(
  q: CircuitProject,
  range: SoundRange = q.buildRange ?? 'vanilla',
  soundMode: SoundMode = q.buildSoundMode ?? 'legacy',
) {
  const scheme = q.buildSoundScheme;
  const slots = baseSlots(q.gameVersion);
  const bases = !rangeError('extended', q.gameVersion);
  const known = new Map<string, 'legacy' | 'layer' | 'gain' | 'missing'>();
  function recorded(n: Note) {
    const request = recordingRequest(n);
    if (!usesRecording(q.samples, n.i, request.articulation)) return 'legacy';
    const key = [n.i, request.pitch, request.articulation, request.velocity, request.durationMs].join();
    let kind = known.get(key);
    if (!kind) {
      const match = selectRecording(q.samples, n.i, request);
      if (match.kind !== 'recording') kind = match.kind;
      else {
        // Distinct recordings for soft and loud. One recording listed under
        // several ranges is still a single take.
        const { articulation } = match.sample.layer;
        const takes = new Set(q.samples.filter((s) => s.layer && s.id === match.sample.id &&
          s.root === match.root && s.layer.articulation === articulation &&
          s.layer.velocity.join() !== match.sample.layer.velocity.join()).map((s) => s.sha256));
        takes.delete(match.sample.sha256);
        kind = takes.size ? 'layer' : 'gain';
      }
      known.set(key, kind);
    }
    return kind;
  }
  // `dynamics` asks what a note would be if its track had dynamics.
  return (n: Note, track?: Track, dynamics = track?.dynamics): VelocityKind => {
    if (!voices[n.i]) return 'missing';
    if (scheme) {
      const { route } = requestedSoundRoute(scheme, track?.soundRoute, n.soundRoute);
      if (route === 'vanilla') return 'vanilla';
      const kind = recorded(n);
      if (kind !== 'legacy') return kind;
      // A recording picked for this voice plays instead of the original sound.
      const own = selectSample(q.samples, n.i, midi(n.k, n.i)).sample;
      return route === 'auto' && !dynamics && !own && bases && n.i < slots && n.k >= 0 && n.k <= 24 ? 'vanilla' : 'gain';
    }
    if (range === 'vanilla') return 'vanilla';
    if (soundMode === 'legacy') return 'gain';
    const kind = recorded(n);
    return kind === 'legacy' ? (range === 'heads' ? 'gain' : 'vanilla') : kind;
  };
}

/**
 * Loudness relative to the loudest packed note of the whole project, muted
 * tracks included, so a selection sounds exactly like the full song. A song
 * with one velocity throughout has no levels and exports as it always did.
 */
export function loudness(q: CircuitProject, range?: SoundRange, soundMode?: SoundMode) {
  const kindOf = velocityKinds(q, range, soundMode);
  // On a track with dynamics the loudest notes may stay with the game sound.
  // They still set the scale, because that sound plays at full loudness.
  // Automatic pulses of a long note arrive with a lowered velocity. The
  // block that repeats keeps the loudness of the written note.
  const written = new Map<string, number>();
  let max = 0, peak = 0;
  for (const tr of q.tracks) {
    for (const c of tr.clips)
      for (const n of c.ns) {
        if (n.tail) written.set(n.id, n.a);
        if (n.t >= c.a && n.t < c.b) peak = Math.max(peak, n.a);
        if (n.a > 0 && n.t >= c.a && n.t < c.b && velocityTier(n.a) > max && kindOf(n, tr) === 'gain')
          max = velocityTier(n.a);
      }
  }
  function level(n: Note & { r: number }) {
    const a = written.get(n.id) ?? n.a;
    const tier = velocityTier(a);
    if (tier >= max || kindOf({ ...n, a }, q.tracks[n.r]) !== 'gain') return undefined;
    return tier / max;
  }
  return { max, peak, level, written };
}
