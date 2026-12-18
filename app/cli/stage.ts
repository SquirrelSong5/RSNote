import { writeDiagnostics } from '../domain/write-diagnostics.ts';
import { activityProject } from './activity.ts';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { zipSync } from 'fflate';
import { validate } from '../domain/validate.js';
import { serialize } from '../native/storage.js';
import { uid } from '../domain/score.js';
import type { ShowOutput } from '../domain/show-pack.ts';
import {
  editStage,
  readStage,
  stagePack,
  stageVersions,
  type StageEvent,
  type StageProject,
  type StagePack,
} from '../domain/stage.ts';

type StageResult =
  | string
  | { revision: string; events: StageEvent[]; game?: string | null; out?: string | null }
  | (Omit<StagePack, 'files'> & { revision: string; out: string | null });

const help = `rsnote stage list 工程.rsn
rsnote stage edit 工程.rsn --add --kind light --tick 10 --level 8 --out 新.rsn
rsnote stage edit 工程.rsn --set 序号 [--tick 刻] [--kind 类型] [--level 强度] --out 新.rsn
rsnote stage edit 工程.rsn --remove 序号 --out 新.rsn
rsnote stage edit 工程.rsn --events 时间轴.json --out 新.rsn
rsnote stage export 工程.rsn [--game 26.1.2] [--show 配置.json] [--allow-functions] (--dry-run | --out 演出.zip)
--show 显式加入演出图层，配置示例 {"version":1,"seat":"前排","lyrics":[4,5,0]}。外部函数需另加 --allow-functions。
序号从 1 开始，按时间排序。整轨替换示例 [{"t":0,"kind":"pulse","level":15}]
light 灯光 / spark 火花 / note 音符 / pulse 红石脉冲。刻 0–359999，强度 1–15。
可用 --revision 锁定源版本，写入命令可用 --dry-run 代替 --out。只写新文件。
全服命令数据包遵循静音与独奏，非纯红石。请先在备份世界测试。目标 Java 版本
${stageVersions.join(' ')}`;

async function load(path: string, limit: number): Promise<unknown> {
  const info = await stat(path).catch((error) => {
    if (error.code === 'ENOENT') throw Error('找不到输入文件 ' + path);
    throw error;
  });
  if (!info.isFile() || info.size > limit * 1048576)
    throw Error(path + ' 须为文件且不超过 ' + limit + ' MiB');
  const data = await readFile(path, 'utf8');
  try {
    return JSON.parse(data.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw Error(path + ' 的 JSON 无效 · ' + error.message);
  }
}
export async function readShowOutput(path: string | undefined, allowFunctions: boolean | undefined) {
  const show = path === undefined ? undefined : (await load(path, 1) as ShowOutput);
  if (show?.calls?.length && !allowFunctions)
    throw Error('请核对外部函数并显式指定 --allow-functions');
  if (!show?.calls?.length && allowFunctions)
    throw Error('--allow-functions 需要 --show 中的 calls');
  return show;
}
function number(value: string) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(+value)) throw Error('请输入非负整数');
  return +value;
}
const fields = ['tick', 'kind', 'level'];
const actions = ['add', 'set', 'remove', 'events'];
const write = ['out', 'dry-run'];
export async function run(args: string[]): Promise<StageResult> {
  const {
    positionals,
    values: v,
    tokens,
  } = parseArgs({
    args,
    allowPositionals: true,
    tokens: true,
    options: {
      revision: { type: 'string' },
      game: { type: 'string' },
      show: { type: 'string' },
      'allow-functions': { type: 'boolean' },
      out: { type: 'string' },
      events: { type: 'string' },
      set: { type: 'string' },
      remove: { type: 'string' },
      tick: { type: 'string' },
      kind: { type: 'string' },
      level: { type: 'string' },
      add: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (v.help || !args.length) return help;
  const [cmd, path] = positionals;
  const allowed = new Map([
    ['list', []],
    ['export', [...write, 'game', 'show', 'allow-functions']],
    ['edit', [...write, ...actions, ...fields]],
  ]);
  if (positionals.length !== 2 || !allowed.has(cmd) || !/\.rsn$/i.test(path))
    throw Error('请指定操作和 .rsn 工程，详见 stage --help');
  const seen = new Set<string>();
  for (const token of tokens)
    if (token.kind === 'option') {
      const k = token.name;
      if (seen.has(k) || (k !== 'revision' && !allowed.get(cmd).includes(k)) || v[k] === '')
        throw Error('无效或重复参数 --' + k);
      seen.add(k);
    }
  if (cmd !== 'list') {
    if (
      v['dry-run']
        ? v.out !== undefined
        : !(cmd === 'edit' ? /\.rsn$/i : /\.zip$/i).test(v.out ?? '')
    )
      throw Error('请指定 --dry-run 或 --out ' + (cmd === 'edit' ? '新.rsn' : '新.zip'));
  }
  activityProject(path);
  const doc = validate(await load(path, 128)),
    q: StageProject = doc.project;
  if (v.revision !== undefined && v.revision !== q.revision) throw Error('源工程版本已变化');
  if (cmd === 'export') {
    const show = await readShowOutput(v.show, v['allow-functions']);
    const { files, ...info } = stagePack(q, v.game, { show });
    if (v.out) await writeFile(v.out, zipSync(files), { flag: 'wx' });
    return { ...info, revision: q.revision, out: v.out ?? null };
  }
  if (cmd === 'list')
    return { revision: q.revision, game: q.gameVersion ?? null, events: readStage(q.stage) };
  const changes = fields.filter((k) => seen.has(k));
  if (
    actions.filter((k) => seen.has(k)).length !== 1 ||
    ((v.events || v.remove) && changes.length) ||
    (v.set && !changes.length) ||
    (v.add && changes.length !== 3)
  )
    throw Error('请选择一种编辑操作并检查参数，详见 stage --help');
  let stage: StageEvent[];
  if (v.events) {
    stage = readStage(await load(v.events, 1));
  } else {
    const prev = readStage(q.stage);
    const index = v.add ? null : number(v.set ?? v.remove) - 1;
    const prior = index === null ? undefined : prev[index];
    const event = {
      t: v.tick === undefined ? prior?.t : number(v.tick),
      kind: v.kind ?? prior?.kind,
      level: v.level === undefined ? prior?.level : number(v.level),
    };
    stage = editStage(prev, index, v.remove ? null : event);
  }
  const revision = v.out ? uid() : q.revision;
  const project = { ...q, stage, revision };
  const data = serialize({ ...doc, project });
  if (v.out) await writeFile(v.out, data, { flag: 'wx' });
  return { revision, out: v.out ?? null, events: stage, ...writeDiagnostics(project) };
}
