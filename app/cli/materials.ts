import { basename, extname } from 'node:path';
import { readLyrics } from '../domain/codecs.js';
import { voiceId } from '../domain/edit.js';
import { partKey, readParts, scoreTempo } from '../domain/materials.ts';
import { importTrack, type Score, type ScoreTrack } from '../domain/adapt.ts';
import { voices } from '../domain/catalog.js';
import { midi } from '../domain/score.js';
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

// Use the source pitch for range warnings and the resulting pitch for collisions,
// matching the score import dialog even after octave fitting.
function describe(track: ScoreTrack, index: number, existing: boolean, selected: boolean) {
  let notes = 0,
    outOfRange = 0,
    overlaps = 0,
    maxOffsetMs = 0;
  const seen = new Set<string>();
  for (const clip of track.clips)
    for (const n of clip.ns) {
      const source = n.source!;
      const k = source.midi - midi(0, n.i);
      if (k < 0 || k > 24) outOfRange++;
      maxOffsetMs = Math.max(
        maxOffsetMs,
        Math.round(Math.abs(source.time - Math.round(source.time)) * 100),
      );
      const key = n.t + '/' + midi(n.k, n.i);
      if (seen.has(key)) overlaps++;
      seen.add(key);
      notes++;
    }
  return {
    index,
    name: track.name,
    voice: voices[track.i].id,
    notes,
    outOfRange,
    overlaps,
    maxOffsetMs,
    existing,
    selected,
  };
}

export async function importData(
  p: Score & { name: string },
  file: string,
  v: Options & { 'dry-run'?: boolean },
  load: (path: string, limit?: number) => Buffer,
) {
  const music = /\.(mid|midi|nbs)$/i.test(file);
  const audio = music ? v.audio : /\.lrc$/i.test(file) ? undefined : file;
  if (!music && [v.audio, v.parts, v.track, v.voice, v.fit].some((x) => x !== undefined))
    throw Error('只有乐谱可指定 --audio、选轨、配器或适配');
  if (audio !== undefined && !/\.(wav|mp3|ogg|opus|flac)$/i.test(audio))
    throw Error('原曲支持 WAV、MP3、Ogg Vorbis、Opus、FLAC');
  if (v.lyrics !== undefined && (!/\.lrc$/i.test(v.lyrics) || (!music && !audio)))
    throw Error('--lyrics 需要搭配乐谱或原曲，指定一份 .lrc 文件');
  if (v.shift !== undefined && (!audio || !/^-?\d+$/.test(v.shift) || Math.abs(+v.shift) > 360000))
    throw Error('--shift 需要原曲和 ±360000 范围内的整数刻');
  const lyrics = music || audio ? v.lyrics : file;
  const tracks: ScoreTrack[] = [];
  const parts: ReturnType<typeof describe>[] = [];
  if (music) {
    if (v.fit !== undefined && !['preserve', 'phrase', 'note'].includes(v.fit))
      throw Error('--fit 需要 preserve、phrase 或 note');
    const rows = readParts(file, load(file));
    const choice = select(rows.length, v);
    const explicit = v.parts !== undefined || v.track !== undefined;
    const prior = new Set(v.into ? p.tracks.map(partKey) : []);
    const fit = !v.fit || v.fit === 'preserve' ? 'preserve' : v.fit === 'phrase';
    rows.forEach((row, j) => {
      // A source outside MIDI range must not block selecting a different NBS layer.
      const outside =
        !choice.has(j) && row.ns.some((n) => midi(n.k, n.i) < 0 || midi(n.k, n.i) > 127);
      const track = importTrack(row, choice.get(j) ?? -1, outside ? false : fit);
      const existing = prior.has(partKey(track));
      const selected = choice.has(j) && (explicit || !existing);
      parts.push(describe(track, j + 1, existing, selected));
      if (selected) tracks.push(track);
    });
  }
  const lines =
    lyrics === undefined
      ? undefined
      : (readLyrics(load(lyrics).toString('utf8')) as [number, string][]);
  const ref = audio ? { name: basename(audio), ...(await reference(load(audio, 128))) } : undefined;
  const shift = Number(v.shift ?? 0);
  const lyricsChanged = !!lines && JSON.stringify(lines) !== JSON.stringify(p.lyrics);
  const audioChanged =
    !!ref && (ref.name !== p.ref?.name || ref.data !== p.ref?.data || shift !== p.shift);
  const noChange = music && !tracks.length && !lyricsChanged && !audioChanged;
  if (noChange && !v['dry-run'])
    throw Error('工程已有相同声部，没有新增内容。要重复导入请用 --parts 或 --track 明确选择');
  if (music && !v.into) {
    p.tracks = tracks;
    p.bpm = scoreTempo(tracks[0]) ?? p.bpm;
  } else if (music) p.tracks.push(...tracks);
  if (lines) p.lyrics = lines;
  if (ref) {
    p.ref = ref;
    p.shift = shift;
  }
  if (!v.into) p.name = basename(file, extname(file));
  return { parts, addedTracks: tracks.length, noChange, audioChanged, lyricsChanged };
}
