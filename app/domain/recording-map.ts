import { voices } from './catalog.js';
import { sampleKey } from './multisample.ts';
import { validRecordingLayer, type RecordingLayer } from './recording-layers.ts';

type Mapping = {
  id: string;
  root: number;
  file: string;
  name?: string;
  license: string;
  layer: RecordingLayer;
};

export function recordingMap(value: unknown): Mapping[] {
  if (!Array.isArray(value) || !value.length || value.length > voices.length * 128)
    throw Error('录音映射须为非空 JSON 数组');
  const keys = new Set<string>();
  return value.map((row, index) => {
    // Name the first invalid field so scripts can fix the mapping without guessing.
    const field = !row
      ? '整项'
      : !voices.some(({ id }) => id === row.id)
        ? 'id'
        : !Number.isInteger(row.root) || row.root < 0 || row.root > 127
          ? 'root'
          : typeof row.file !== 'string' ||
              !/\.(wav|flac|ogg|mp3)$/i.test(row.file) ||
              /[\x00-\x1f:]/.test(row.file) ||
              /^[\\/]/.test(row.file) ||
              row.file.split(/[\\/]/).some((segment) => !segment || segment === '..')
            ? 'file'
            : row.name !== undefined && typeof row.name !== 'string'
              ? 'name'
              : typeof row.license !== 'string' || !row.license.trim()
                ? 'license'
                : !validRecordingLayer(row.layer)
                  ? 'layer'
                  : null;
    if (field) throw Error(`录音映射第 ${index + 1} 项无效 · ${field}`);
    const key = sampleKey(row);
    if (keys.has(key)) throw Error(`录音映射第 ${index + 1} 项与另一层重复`);
    keys.add(key);
    const { id, root, file, name, license, layer } = row;
    return { id, root, file: file.replaceAll('\\', '/'), name, license, layer };
  });
}
