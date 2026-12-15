import { basename, extname } from 'node:path';
import { readLyrics } from '../domain/codecs.js';
import { voiceId } from '../domain/edit.js';
import { mapParts, partKey, readParts, scoreTempo } from '../domain/materials.ts';
import type { Score } from '../domain/adapt.ts';
import { reference } from './audio.js';

type Options = Partial<
  Record<'into' | 'track' | 'voice' | 'parts' | 'fit' | 'audio' | 'lyrics' | 'shift', string>
>;
function select(count: number, v: Options) {
  const selected = new Map<number, number>();
  if (v.parts !== undefined) {
    if (v.track !== undefined || v.voice !== undefined)
      throw Error('--parts 不可与 --track 或 --voice 同用');
    for (const field of v.parts.split(',')) {
      const match = /^(\d+)(?:=([^=]+))?$/.exec(field);
      if (!match) throw Error('--parts 格式示例 1=harp,3');
      const j = Number(match[1]) - 1;
      if (j < 0 || j >= count || selected.has(j)) throw Error('源轨不存在或重复');
      selected.set(j, match[2] ? voiceId(match[2]) : -1);
    }
  } else {
    const forced = v.voice === undefined ? -1 : voiceId(v.voice);
    for (let j = 0; j < count; j++)
      if (v.track === undefined || +v.track === j + 1) selected.set(j, forced);
    if (!selected.size) throw Error('源轨不存在');
  }
  return selected;
}

export async function importData(
  p: Score & { name: string },
  file: string,
  v: Options,
  load: (path: string, limit?: number) => Buffer,
) {
  const music = /\.(mid|midi|nbs)$/i.test(file);
  const audio = music ? v.audio : /\.lrc$/i.test(file) ? undefined : file;
  if (!music && [v.audio, v.parts, v.track, v.voice, v.fit].some((x) => x !== undefined))
    throw Error('只有乐谱可指定 --audio、选轨、配器或适配');
  if (audio !== undefined && !/\.(wav|mp3|ogg|flac)$/i.test(audio))
    throw Error('原曲支持 WAV、MP3、Ogg Vorbis、FLAC');
  if (v.lyrics !== undefined && (!/\.lrc$/i.test(v.lyrics) || (!music && !audio)))
    throw Error('--lyrics 需要搭配乐谱或原曲，指定一份 .lrc 文件');
  if (v.shift !== undefined && (!audio || !/^-?\d+$/.test(v.shift) || Math.abs(+v.shift) > 360000))
    throw Error('--shift 需要原曲和 ±360000 范围内的整数刻');
  const lyrics = music || audio ? v.lyrics : file;
  if (music) {
    if (v.fit !== undefined && !['preserve','phrase', 'note'].includes(v.fit))
      throw Error('--fit 需要 preserve、phrase 或 note');
    const rows = readParts(file, load(file));
    const tracks = mapParts(rows, select(rows.length, v), !v.fit||v.fit==='preserve'?'preserve':v.fit==='phrase');
    if (!v.into) {
      p.tracks = tracks;
      p.bpm = scoreTempo(tracks[0]) ?? p.bpm;
    } else {
      if ((audio || lyrics) && v.parts === undefined && v.track === undefined) {
        const existing = new Set(p.tracks.map(partKey));
        if (tracks.some((t) => existing.has(partKey(t))))
          throw Error('工程已有相同声部，请用 --parts 明确选择，或只导入原曲与歌词');
      }
      p.tracks.push(...tracks);
    }
  }
  if (lyrics !== undefined)
    p.lyrics = readLyrics(load(lyrics).toString('utf8')) as [number, string][];
  if (audio) {
    p.ref = { name: basename(audio), ...(await reference(load(audio, 128))) };
    p.shift = Number(v.shift ?? 0);
  }
  if (!v.into) p.name = basename(file, extname(file));
}
