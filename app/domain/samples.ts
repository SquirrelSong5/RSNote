import { sampleKey, sampleRoot } from './multisample.ts';
import { validRecordingLayer, type RecordingLayer } from './recording-layers.ts';
import { iowaArchiveEntry } from './sample-recordings-iowa.ts';
import { recordingDurationLimit } from './recording-limits.ts';
export type Sample = {
  id: string;
  root?: number;
  unpitched?: boolean;
  name: string;
  file: string;
  source: string;
  license: string;
  original: string;
  ogg: string;
  sha256: string;
  layer?: RecordingLayer;
  recordedDurationMs?: number;
};
export type SamplePack = {
  hideHeads?: boolean;
  visibleHeadsOnly?: boolean;
  cues?: import('./cues.ts').Cue[];
  name: string;
  gameVersion: string;
  samples: Sample[];
};
export type SampleInput = {
  id: string;
  root?: number;
  unpitched?: boolean;
  name?: string;
  file?: string;
  key?: string;
  license?: string;
  source?: string;
  bytes?: Uint8Array;
  layer?: RecordingLayer;
};
export { publicSounds } from './sample-catalog.ts';
export const sourceLimit = 4 * 1024 * 1024;
function short(s: unknown) {
  return typeof s === 'string' && s.length <= 512 && !/[\x00-\x1f]/.test(s);
}
function audio(data: string, limit = sourceLimit) {
  return (
    typeof data === 'string' &&
    data.length > 0 &&
    data.length <= Math.ceil(limit / 3) * 4 &&
    data.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(data)
  );
}
export function validateSamples(list: Sample[] | undefined, ids: readonly string[]) {
  if (list === undefined) return;
  if (!Array.isArray(list) || list.length > ids.length * 128) throw Error('音色数量无效');
  const used = new Set();
  let size = 0;
  for (const s of list) {
    const archive = s && iowaArchiveEntry(s.sha256, s.source);
    if (
      !s ||
      !ids.includes(s.id) ||
      (s.root !== undefined && (!Number.isInteger(s.root) || s.root < 0 || s.root > 127)) ||
      (s.unpitched !== undefined && typeof s.unpitched !== 'boolean') ||
      (s.layer !== undefined &&
        (!validRecordingLayer(s.layer) || s.root === undefined || s.unpitched ||
          !Number.isFinite(s.recordedDurationMs) || s.recordedDurationMs <= 0 ||
          s.recordedDurationMs > recordingDurationLimit(s.sha256, s.source))) ||
      (archive && (!s.layer || s.root !== archive.root || s.layer.source !== archive.source ||
        !/\.aiff?$/i.test(s.file) || s.original?.length !== Math.ceil(archive.bytes / 3) * 4 ||
        Math.abs(s.recordedDurationMs - archive.recordedDurationMs) > 1)) ||
      used.has(sampleKey(s)) ||
      ![s.name, s.source, s.license, s.file].every(short) ||
      !s.name.trim() ||
      !s.file.trim() ||
      (!archive && !/\.(wav|flac|ogg|opus|mp3)$/i.test(s.file)) ||
      /[\\/]/.test(s.file) ||
      !audio(s.original, archive?.bytes) ||
      !audio(s.ogg) ||
      !s.ogg.startsWith('T2dnUw') ||
      typeof s.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/.test(s.sha256)
    )
      throw Error('音色文件或槽位无效');
    used.add(sampleKey(s));
    size += s.original.length + s.ogg.length;
  }
  if (size > 32 * 1024 * 1024)
    throw Error('工程音色编码总量超过 32 MiB。请仅导入本曲所需的音高与层，或用无损 FLAC 另存原录音后重新导入');
}
export function mergeSamples(list: Sample[], additions: Sample[], replace = false) {
  const ids = new Set(additions.map(sampleKey));
  if (ids.size !== additions.length) throw Error('此次导入含重复的根音或录音层');
  if (!replace && list.some((s) => ids.has(sampleKey(s))))
    throw Error('已有自定义音色，请明确选择替换');
  return [...list.filter((s) => !ids.has(sampleKey(s))), ...additions];
}
export function sampleInfo(list: Sample[]) {
  return list.map(({ name, id, source, license, file, sha256, root, unpitched, layer, recordedDurationMs }) => ({
    root: sampleRoot({ id, root }),
    sampleKey: sampleKey({ id, root, layer }),
    unpitched,
    name,
    id,
    source,
    license,
    file,
    sha256,
    layer,
    recordedDurationMs,
  }));
}
