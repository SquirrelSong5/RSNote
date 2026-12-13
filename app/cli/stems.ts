import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { validate } from '../domain/validate.js';
import { analyze } from '../domain/adapt-audio.ts';
import { separate, stemAudio, stemNames, stemWave, type Stem } from '../domain/stems.ts';
import { decode } from './audio.js';

const help = `rsnote stems 工程.rsn|音频文件 --stem bass|melody|drums|treble|original [--start 刻 --end 刻] [--analyze] [--out 新.wav]
本地 DSP 近似分离，依次为低频、中频、瞬态、高频和原曲对照。支持 WAV、MP3、FLAC、Ogg Vorbis。
工程按原曲偏移对齐，音频从 0 刻起算，终点不含。默认处理整段交集，最多 300 秒或 1600 万采样。
至少指定 --out 或 --analyze，输出单声道 WAV 或返回候选音高、节拍与和弦。禁止覆盖。`;

function read(path: string) {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > 128 * 1024 * 1024) throw Error('需要不超过 128 MiB 的文件');
  return readFileSync(path);
}
function json(path: string) {
  return JSON.parse(
    read(path)
      .toString('utf8')
      .replace(/^\uFEFF/, ''),
  );
}

function source(path: string) {
  const ext = extname(path).toLowerCase();
  if (['.wav', '.ogg', '.mp3', '.flac'].includes(ext)) return { bytes: read(path), shift: 0 };
  if (ext !== '.rsn') throw Error(help);
  const { project: p } = validate(json(path));
  let encoded = p.ref?.data;
  if (p.ref?.sample) {
    const root =
      process.platform === 'darwin'
        ? join(homedir(), 'Library/Application Support')
        : (process.env.APPDATA ?? join(homedir(), 'AppData/Roaming'));
    encoded = json(join(process.env.RSNOTE_PROFILE || join(root, 'RSNote'), 'media.json')).ref;
  }
  if (!encoded || typeof encoded !== 'string') throw Error('工程缺少原曲');
  return { bytes: Buffer.from(encoded, 'base64'), shift: p.shift, revision: p.revision };
}

export async function run(args: string[]) {
  if (args.includes('--help')) return help;
  const [path, ...rest] = args;
  if (!path || path.startsWith('--')) throw Error(help);
  const options = new Map<string, string>();
  for (let i = 0; i < rest.length; i++) {
    const key = rest[i];
    if (!['--start', '--end', '--stem', '--out', '--analyze'].includes(key) || options.has(key))
      throw Error('无效或重复选项 ' + key);
    const value = key === '--analyze' ? 'true' : rest[++i];
    if (!value || value.startsWith('--')) throw Error('缺少参数 ' + key);
    options.set(key, value);
  }
  const stem = options.get('--stem') as Stem,
    out = options.get('--out');
  if (!Object.hasOwn(stemNames, stem) || (!out && !options.has('--analyze'))) throw Error(help);
  if (out && extname(out).toLowerCase() !== '.wav') throw Error('请指定 --out 新文件.wav');
  const tick = (key: string, fallback: number) => {
    const value = options.get(key);
    if (value === undefined) return fallback;
    if (!/^\d+$/.test(value) || +value > 360000) throw Error('无效时间刻 ' + key);
    return +value;
  };
  const start = tick('--start', 0),
    end = tick('--end', 360000);
  if (end <= start) throw Error('终点须晚于起点');
  const { bytes, shift, revision } = source(path);
  const audio = stemAudio(await separate(await decode(bytes), shift, start, end), stem);
  const analysis = options.has('--analyze') ? await analyze(audio) : undefined;
  if (out) writeFileSync(out, stemWave(audio), { flag: 'wx', flush: true });
  return {
    revision,
    method: '本地 DSP 近似分离',
    stem,
    label: stemNames[stem],
    start: audio.offset,
    seconds: audio.data.length / audio.sampleRate,
    sampleRate: audio.sampleRate,
    channels: 1,
    out: out && resolve(out),
    analysis,
  };
}
