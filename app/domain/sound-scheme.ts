export const soundSchemes = ['vanilla', 'auto', 'no-heads', 'heads', 'custom'] as const;
export type SoundScheme = (typeof soundSchemes)[number];
export const soundRoutes = ['auto', 'vanilla', 'base', 'head'] as const;
export type SoundRoute = (typeof soundRoutes)[number];

export function setSoundScheme(project: { buildSoundScheme?: SoundScheme }, scheme: SoundScheme | null) {
  if (scheme === null) delete project.buildSoundScheme;
  else {
    if (!soundSchemes.includes(scheme)) throw Error('未知播放方案');
    project.buildSoundScheme = scheme;
  }
}

export function setSoundRoute(target: { soundRoute?: SoundRoute }, route: SoundRoute | null) {
  if (route === null) delete target.soundRoute;
  else {
    if (!soundRoutes.includes(route)) throw Error('未知发声方式');
    target.soundRoute = route;
  }
}

export function requestedSoundRoute(scheme: SoundScheme, track?: SoundRoute, note?: SoundRoute) {
  if (scheme === 'custom' && note !== undefined) return { route: note, source: 'note' } as const;
  if (scheme === 'custom' && track !== undefined) return { route: track, source: 'track' } as const;
  return { route: scheme === 'heads' ? 'head' : scheme === 'vanilla' ? 'vanilla' : 'auto', source: 'project' } as const;
}
