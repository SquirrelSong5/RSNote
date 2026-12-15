import { importTrack, type ImportedNote, type ScoreTrack } from './adapt.ts';
import { readMidi, readNbs } from './codecs.js';

export type Part = { name: string; ns: ImportedNote[] };

export function readParts(name: string, bytes: ArrayBuffer | Uint8Array): Part[] {
  const rows: Part[] = /\.nbs$/i.test(name) ? readNbs(bytes) : readMidi(bytes);
  if (!rows.length) throw Error('没有找到音符');
  if (rows.length > 256) throw Error('最多预览 256 条音轨');
  if (
    rows.reduce((sum, r) => sum + r.ns.length, 0) > 60000 ||
    rows.some(
      (r) =>
        r.name.length > 1024 ||
        r.ns.some((n) => !Number.isFinite(n.time) || n.time > 359995 || n.time < 0 || n.a > 1),
    )
  )
    throw Error('乐谱超过容量或参数无效');
  return rows;
}

// Compare original events, even if the user has since changed the instrument or octave.
export function partKey(track: ScoreTrack) {
  const sources = track.clips.flatMap((c) => c.ns.map((n) => n.source));
  if (!sources.length || sources.some((s) => !s?.format)) return undefined;
  return JSON.stringify(
    sources.map((s) => [s.format, s.track, s.layer, s.ch, s.tick, s.time, s.i, s.k, s.a]),
  );
}

export function scoreTempo(track: ScoreTrack) {
  const bpm = 60000000 / Number(track.clips[0].ns[0].source?.micros);
  return bpm >= 20 && bpm <= 350 ? bpm : undefined;
}

export function mapParts(rows: Part[], selection: Map<number, number>, phrases: boolean|'preserve') {
  return rows.flatMap((row, j) =>
    selection.has(j) ? [importTrack(row, selection.get(j), phrases)] : [],
  );
}
