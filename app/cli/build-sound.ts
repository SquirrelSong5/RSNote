import {
  requestedSoundRoute,
  setSoundRoute,
  soundRoutes,
  soundSchemes,
  type SoundRoute,
  type SoundScheme,
} from '../domain/sound-plan.ts';
import { validId } from '../domain/validate.js';
import type { CircuitProject } from '../domain/circuit.ts';

export class BuildSoundError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'BuildSoundError';
    this.code = code;
  }
}

export function soundScheme(value: string | undefined): SoundScheme | null | undefined {
  if (value === undefined) return undefined;
  if (value === 'legacy') return null;
  if (!soundSchemes.includes(value as SoundScheme))
    throw new BuildSoundError('sound-scheme', '--sound-scheme 需要 ' + [...soundSchemes, 'legacy'].join('、'));
  return value as SoundScheme;
}

export function routeSelection(
  value: string | undefined,
  track: number | undefined,
  notes: string | undefined,
) {
  if (value === undefined && track === undefined && notes === undefined) return undefined;
  if (value === undefined || (track === undefined && notes === undefined))
    throw new BuildSoundError('sound-selection', '--sound-route 需要配合 --track 或 --notes');
  if (value !== 'clear' && !soundRoutes.includes(value as SoundRoute))
    throw new BuildSoundError('sound-route', '--sound-route 需要 ' + [...soundRoutes, 'clear'].join('、'));
  const ids = notes?.split(',').map((id) => id.trim());
  if (ids && (!ids.every(validId) || new Set(ids).size !== ids.length))
    throw new BuildSoundError('sound-selection', '--notes 需要用逗号分隔的不重复音符 ID');
  return { track, ids, route: value === 'clear' ? null : (value as SoundRoute) };
}

export function configureRoutes(project: CircuitProject, selection: NonNullable<ReturnType<typeof routeSelection>>) {
  const { track, ids, route } = selection;
  const tracks = track === undefined ? project.tracks : [project.tracks[track - 1]];
  if (!tracks[0]) throw new BuildSoundError('sound-selection', '找不到指定的音轨');
  if (!ids) {
    setSoundRoute(tracks[0], route);
    return selection;
  }
  const wanted = new Set(ids);
  const found = tracks.flatMap((tr) => tr.clips.flatMap((clip) => clip.ns.filter((note) => wanted.has(note.id))));
  if (found.length !== wanted.size) {
    for (const note of found) wanted.delete(note.id);
    throw new BuildSoundError('sound-selection', '找不到指定的全部音符 · ' + [...wanted].join(', '));
  }
  for (const note of found) setSoundRoute(note, route);
  return selection;
}

export function storedSound(project: CircuitProject) {
  const scheme = project.buildSoundScheme;
  return {
    scheme: scheme ?? null,
    range: project.buildRange ?? null,
    soundMode: project.buildSoundMode ?? null,
    tracks: project.tracks.map((tr, index) => ({
      track: index + 1,
      name: tr.name,
      route: tr.soundRoute ?? null,
      dynamics: tr.dynamics ?? false,
      requested: scheme ? requestedSoundRoute(scheme, tr.soundRoute) : undefined,
      notes: tr.clips.flatMap((clip) =>
        clip.ns.filter((note) => note.soundRoute !== undefined).map((note) => ({
          id: note.id,
          route: note.soundRoute,
          requested: scheme ? requestedSoundRoute(scheme, tr.soundRoute, note.soundRoute) : undefined,
        })),
      ),
    })),
  };
}
