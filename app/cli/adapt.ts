import { writeDiagnostics } from '../domain/write-diagnostics.ts';
import { activityProject, activityScope } from './activity.ts';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve, extname, join } from 'node:path';
import { homedir } from 'node:os';
import { serialize } from '../native/storage.js';
import { validate } from '../domain/validate.js';
import { uid } from '../domain/score.js';
import { readMidi, readNbs } from '../domain/codecs.js';
import { voiceId } from '../domain/edit.js';
import { health, suggest, adaptScore, scaleView, importTrack } from '../domain/adapt.ts';
import { transform, wave } from '../domain/adapt-audio.ts';
import { decode } from './audio.js';

const help = `rsnote adapt <操作> 工程.rsn [选项]
  health                      全工程音乐体检、问题位置与变速建议
  import --file 歌.mid|歌.nbs [--voice ID] [--track N] [--fold|--phrases]   追加原始谱
  fit [--speed 0.5..2|auto] [--pitch -24..24] [--original] [--gap 8] [--grid] [--fold|--phrases] [--sync-ref]  整曲变速与移调
  ref [--speed 0.5..2] [--pitch -12..12]   仅处理整首原曲
  loop --start 刻 --end 刻     设置循环，配合 play --start ... --end ... --loops N
写工程需 --out 新.rsn 或 --dry-run。可用 --revision 校验版本。--original 从导入音高重新适配，--grid 忽略起音余量，默认保留音高，--phrases 按乐句移八度，--fold 逐音折回。所有输出禁止覆盖。`;
const actions = {
  health: '',
  import: 'file voice track fold phrases',
  fit: 'speed pitch original gap grid fold phrases sync-ref',
  ref: 'speed pitch',
  loop: 'start end',
};
import type { Score } from '../domain/adapt.ts';

interface Change {
  revision: string;
  added?: number;
  loop?: number[];
  speed?: number;
  pitch?: number;
  stats?: ReturnType<typeof adaptScore>['stats'];
  warning?: string;
}
type Args = Partial<
  Record<'file' | 'out' | 'voice' | 'revision', string> &
    Record<'start' | 'end' | 'track' | 'pitch' | 'gap', number> &
    Record<'dry-run' | 'original' | 'fold' | 'phrases' | 'grid' | 'sync-ref', boolean> & {
      speed: number | 'auto';
    }
>;
function parse([cmd, path, ...args]: string[]) {
  if (!Object.hasOwn(actions, cmd) || !path || !/[.](rsn|bak)$/i.test(path)) throw Error(help);
  const allowed = new Set(actions[cmd].split(' ').filter(Boolean).concat('revision'));
  if (cmd !== 'health') allowed.add('out');
  if (cmd !== 'health') allowed.add('dry-run');
  const v: Args = Object.create(null);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i],
      key = arg.slice(2);
    if (!arg.startsWith('--') || !allowed.has(key) || key in v)
      throw Error('无效或重复选项 ' + arg);
    if (['dry-run', 'original', 'fold','phrases', 'grid', 'sync-ref'].includes(key)) v[key] = true;
    else {
      const val = args[++i];
      if (!val || val.startsWith('--')) throw Error('选项缺少参数 ' + arg);
      if (
        ['start', 'end', 'track', 'pitch', 'speed', 'gap'].includes(key) &&
        !(key === 'speed' && val === 'auto' && cmd === 'fit')
      ) {
        if (!/^-?\d+(?:\.\d+)?$/.test(val) || !Number.isFinite(+val))
          throw Error('数值无效 ' + arg);
        v[key] = +val;
      } else v[key] = val;
    }
  }
  return { cmd, path, v };
}
function load(path: string, limit = 16) {
  if (!path) throw Error('需要 --file');
  const s = statSync(path);
  if (!s.isFile() || s.size > limit * 1048576) throw Error('文件无效或过大');
  return readFileSync(path);
}
const json = (path: string, limit = 16) =>
  JSON.parse(
    load(path, limit)
      .toString('utf8')
      .replace(/^\uFEFF/, ''),
  );
function save(path: string, ext: string, data: string | Uint8Array) {
  if (!path || extname(path).toLowerCase() !== ext) throw Error('请指定 --out 新文件' + ext);
  writeFileSync(path, data, { flag: 'wx', flush: true });
  return resolve(path);
}
async function audio(p: Score) {
  let encoded = p.ref?.data;
  if (p.ref?.sample) {
    const dir =
      process.env.RSNOTE_PROFILE ||
      join(
        process.platform === 'darwin'
          ? join(homedir(), 'Library/Application Support')
          : (process.env.APPDATA ?? join(homedir(), 'AppData/Roaming')),
        'RSNote',
      );
    encoded = json(join(dir, 'media.json'), 128).ref;
  }
  if (!encoded) throw Error('工程缺少原曲');
  return decode(Buffer.from(encoded, 'base64'));
}
async function processed(p: Score, speed: number, pitch: number) {
  const result = await transform(await audio(p), speed, pitch);
  return { name: p.ref.name, proxy: true, data: Buffer.from(wave(result)).toString('base64') };
}
type Results = {
  health: ReturnType<typeof health> & ReturnType<typeof writeDiagnostics> & { tempo: ReturnType<typeof suggest> };
};
type Saved = Change & ReturnType<typeof writeDiagnostics> & { out: string | null; dryRun: boolean };
export function run(args: ['--help']): Promise<string>;
export function run<T extends keyof Results>(
  args: [T, ...string[]],
): Promise<Results[T] & { revision: string }>;
export function run(args: ['fit' | 'ref' | 'loop' | 'import', ...string[]]): Promise<Saved>;
export function run(args: string[]): Promise<string | Results[keyof Results] | Saved>;
export async function run(
  args: string[],
): Promise<string | ((Results[keyof Results] | Saved) & { revision: string })> {
  if (args.includes('--help')) return help;
  const { cmd, path, v } = parse(args);
  activityProject(path);
  const doc = validate(json(path, 128)),
    p = doc.project;
  if (v.revision !== undefined && v.revision !== p.revision) throw Error('工程版本已变化');
  const start = v.start ?? 0,
    end = v.end ?? 360000;
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end > 360000 ||
    start >= end
  )
    throw Error('起止刻无效');
  if(v.phrases&&v.fold) throw Error('--fold 与 --phrases 不能同时使用');
  const result: Change = { revision: p.revision };
  if (cmd === 'health') {
    const report = health(p);
    return { ...result, ...report, tempo: suggest(p), ...writeDiagnostics(p, report) };
  }
  if (v.out && v['dry-run']) throw Error('请仅指定 --out 或 --dry-run');
  if (cmd === 'import') {
    const raw = load(v.file),
      ext = extname(v.file).toLowerCase();
    if (!['.mid', '.midi', '.nbs'].includes(ext)) throw Error('需要 MIDI 或 NBS 文件');
    const rows = ext === '.nbs' ? readNbs(raw) : readMidi(raw);
    if (
      !rows.length ||
      (v.track !== undefined &&
        (!Number.isInteger(v.track) || v.track < 1 || v.track > rows.length))
    )
      throw Error('源轨不存在');
    const chosen = v.track ? [rows[v.track - 1]] : rows;
    if (p.tracks.length + chosen.length > 256) throw Error('导入后超过 256 轨');
    for (const row of chosen)
      p.tracks.push(importTrack(row, v.voice ? voiceId(v.voice) : -1, v.fold?false:v.phrases?true:"preserve"));
    result.added = chosen.length;
  } else if (cmd === 'loop') {
    if (v.start == null || v.end == null) throw Error('循环需要 --start 和 --end');
    activityScope({ start, end });
    doc.view.range = doc.view.loop = result.loop = [start, end];
    doc.view.cursor = start;
  } else {
    const speed = v.speed === 'auto' ? suggest(p).best.speed : (v.speed ?? 1),
      pitch = v.pitch ?? 0;
    result.speed = speed;
    result.pitch = pitch;
    if (cmd === 'ref') p.ref = await processed(p, speed, pitch);
    else {
      const { project, stats } = adaptScore(p, {
        speed,
        shift: pitch,
        original: v.original,
        gap: v.gap,
        exact: !v.grid,
        phrases: v.fold?false:v.phrases?true:"preserve",
      });
      result.stats = stats;
      if (v['sync-ref']) project.ref = await processed(p, speed, pitch);
      else if (p.ref && (speed !== 1 || pitch)) result.warning = '未同步原曲音频';
      doc.project = project;
      Object.assign(doc.view, scaleView(doc.view, speed));
    }
  }
  doc.project.revision = uid();
  const data = serialize(doc);
  return {
    ...result,
    revision: doc.project.revision,
    dryRun: !!v['dry-run'],
    out: v['dry-run'] ? null : save(v.out, '.rsn', data),
    ...writeDiagnostics(doc.project),
  };
}
