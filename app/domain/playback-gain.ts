import type { CircuitProject } from './circuit.ts';
import { loudness } from './loudness.ts';
import { trackSounds, type Trigger } from './sound-plan.ts';

type Played = Omit<Trigger, 'r'> & { r?: number };
type Project = CircuitProject & { revision?: string };

/**
 * One result for the editor, WAV and the resource pack. The pack reaches full
 * loudness in the game. Here full loudness is the highest velocity written, so
 * a song with one velocity throughout sounds exactly as before and dense
 * chords keep their headroom. Recordings already play at their own level.
 */
export function playbackGains(q: Project) {
  const { written, level, peak } = loudness(q);
  const { byId } = trackSounds(q);
  return (n: Played, recorded = false) => {
    if (n.a === 0) return 0;
    // Pulses of a long note are softened as a listening aid. The game repeats
    // them equally loud.
    const pulse = written.has(n.id) ? n.a / written.get(n.id) : 1;
    const heard = byId.get(n.id);
    // Muted tracks have no base or head yet, but a WAV of everything needs them.
    const relative = (heard ? heard.level : level({ r: -1, ...n } as Trigger)) ?? 1;
    return relative * pulse * (recorded ? 1 : peak);
  };
}

/** A single note that may be unsaved, or changing under the pointer. */
export function auditionGain(q: Project, n: Played, recorded = false) {
  if (n.a === 0) return 0;
  const { level, peak } = loudness(q);
  return (level({ r: -1, ...n } as Trigger) ?? 1) * (recorded ? 1 : peak || n.a);
}
