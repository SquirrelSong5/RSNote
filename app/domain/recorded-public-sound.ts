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

export type PublicSelection = { roots?: string; articulation?: string; velocity?: number };
export type PublicDownloadRequest = PublicSelection & { key: string };

export function publicZones<T extends { root: number; layer?: RecordingLayer }>(
  zones: T[],
  { roots, articulation, velocity }: PublicSelection = {},
): T[] {
  const text = roots?.trim();
  const range = text && /^(\d{1,3})(?:-(\d{1,3}))?$/.exec(text);
  if (text && !range) throw Error('录音音域须使用 MIDI 单键或范围（如 60 或 60-72）');
  const low = range ? Number(range[1]) : 0;
  const high = range ? Number(range[2] ?? range[1]) : 127;
  if (low > high || high > 127) throw Error('录音音域须在 MIDI 0–127 之间');
  if (velocity !== undefined && (!Number.isFinite(velocity) || velocity < 0 || velocity > 1))
    throw Error('公共音色力度须在 0–1 之间');
  const selected = zones.filter(
    (zone) =>
      zone.root >= low &&
      zone.root <= high &&
      (!articulation || zone.layer?.articulation === articulation) &&
      (velocity === undefined ||
        (zone.layer && zone.layer.velocity[0] <= velocity && velocity <= zone.layer.velocity[1])),
  );
  if (!selected.length) throw Error('该音域或奏法缺少实录');
  return selected;
}

export function recordedFilename(source: string) {
  const name = decodeURIComponent(new URL(source).pathname.split('/').at(-1) ?? '');
  if (!name || /[\\/]/.test(name)) throw Error('公共录音文件名无效');
  return name;
}
