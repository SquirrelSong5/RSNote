import releases from './releases.json' with { type: 'json' };
import { voices } from './catalog.js';

export const soundRanges = ['vanilla', 'extended', 'heads'] as const;
export type SoundRange = (typeof soundRanges)[number];
export const soundModes = ['legacy', 'recordings', 'hybrid'] as const;
export type SoundMode = (typeof soundModes)[number];
export const headSince = '1.20';
export function rangeError(range: SoundRange, gameVersion?: string) {
  const version = releases.indexOf(gameVersion);
  const since = range === 'heads' ? headSince : '1.16.5';
  if (range === 'heads' && ['1.19.3', '1.19.4'].includes(gameVersion))
    return '此版本的头颅声音依赖实验功能，请选择 Java ' + headSince + ' 或更新正式版';
  if (version < 0 || version > releases.indexOf(since))
    return '请明确指定 Java ' + since + ' 或更新正式版';
  return '';
}
/** Instruments that have their own base block in this version. */
export function baseSlots(gameVersion?: string) {
  const version = releases.indexOf(gameVersion);
  return version >= 0 && version <= releases.indexOf('26.1') ? voices.length : 16;
}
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
