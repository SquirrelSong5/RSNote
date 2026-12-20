import type { RecordingLayer } from './recording-layers.ts';

export type RecordedPublicZone = {
  root: number;
  source: string;
  sha256: string;
  bytes: number;
  recordedDurationMs?: number;
  layer: RecordingLayer;
};

export type RecordedPublicSound = {
  key: string;
  title: string;
  category: string;
  provider: string;
  homepage: string;
  license: string;
  revision: string;
  licenseUrl: string;
  zones: RecordedPublicZone[];
  gaps?: string[];
  requireRoots?: boolean;
  /** The piano RSNote suggests first in the desktop and the CLI catalog. */
  recommended?: boolean;
};

/**
 * roots: MIDI keys as a single key, a range or a comma list ("48,50,52-55").
 * notes: the [MIDI, velocity] pairs the track actually plays. When the chosen
 * keys would not fit the project budget, only the velocity layers these notes
 * hit are kept.
 */
export type PublicSelection = {
  roots?: string;
  articulation?: string;
  velocity?: number;
  notes?: [number, number][];
};
export type PublicDownloadRequest = PublicSelection & { key: string };

/** Embedded sound budget of one project, counted as Base64 text (see validateSamples). */
export const projectSoundBudget = 32 * 1024 * 1024;
// Each recording is stored as its Base64 original plus a mono Ogg copy for
// resource packs. Measured on Meta Piano the copy adds about 61 %, so 1.7 keeps
// the estimate on the safe side before anything is downloaded.
const storedRatio = (4 / 3) * 1.7;
export function estimatedStoredBytes(zones: readonly { bytes?: number }[]) {
  return zones.reduce((total, zone) => total + (zone.bytes ?? 0), 0) * storedRatio;
}

function parseRoots(text: string) {
  const keys = new Set<number>();
  for (const part of text.split(',')) {
    const range = /^\s*(\d{1,3})(?:-(\d{1,3}))?\s*$/.exec(part);
    if (!range) throw Error('录音音域须使用 MIDI 单键、范围或逗号分隔的列表（如 60、60-72 或 48,52,55-60）');
    const low = Number(range[1]);
    const high = Number(range[2] ?? range[1]);
    if (low > high || high > 127) throw Error('录音音域须在 MIDI 0–127 之间');
    for (let key = low; key <= high; key++) keys.add(key);
  }
  return keys;
}

/** Comma list of the given MIDI keys, with runs folded into ranges. */
export function formatRoots(keys: Iterable<number>) {
  const sorted = [...new Set(keys)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(j > i ? sorted[i] + '-' + sorted[j] : String(sorted[i]));
    i = j;
  }
  return parts.join(',');
}

export function publicZones<T extends { root: number; layer?: RecordingLayer; bytes?: number }>(
  zones: T[],
  { roots, articulation, velocity, notes }: PublicSelection = {},
): T[] {
  const text = roots?.trim();
  const keys = text ? parseRoots(text) : undefined;
  if (velocity !== undefined && (!Number.isFinite(velocity) || velocity < 0 || velocity > 1))
    throw Error('公共音色力度须在 0–1 之间');
  let selected = zones.filter(
    (zone) =>
      (!keys || keys.has(zone.root)) &&
      (!articulation || zone.layer?.articulation === articulation) &&
      (velocity === undefined ||
        (zone.layer && zone.layer.velocity[0] <= velocity && velocity <= zone.layer.velocity[1])),
  );
  if (
    notes !== undefined &&
    (!Array.isArray(notes) || notes.length > 2_000_000 ||
      !notes.every((n) => Array.isArray(n) && n.length === 2 && n.every(Number.isFinite)))
  )
    throw Error('音符列表无效');
  if (notes?.length && estimatedStoredBytes(selected) > projectSoundBudget) {
    // Too many layers for one project: keep the ones the written notes play.
    const played = selected.filter(
      (zone) =>
        !zone.layer ||
        notes.some(
          ([pitch, v]) => pitch === zone.root && zone.layer.velocity[0] <= v && v <= zone.layer.velocity[1],
        ),
    );
    if (played.length) selected = played;
  }
  if (!selected.length) throw Error('该音域或奏法缺少实录');
  return selected;
}

export function recordedFilename(source: string) {
  const name = decodeURIComponent(new URL(source).pathname.split('/').at(-1) ?? '');
  if (!name || /[\\/]/.test(name)) throw Error('公共录音文件名无效');
  return name;
}
