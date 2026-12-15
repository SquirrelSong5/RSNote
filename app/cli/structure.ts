import { createHash } from 'node:crypto';
import { readFileSync, readSync, statSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  assertActiveContentAllowed, createFreeStructure, editFreeStructure, inspectFreeStructure,
  readFreeStructure, type FreeStructure,
} from '../domain/free-structure.ts';
import { readFreeStructureNBT, writeFreeStructureNBT } from '../domain/free-structure-nbt.ts';
import { freeStructureFromCircuit } from '../domain/free-structure-score.ts';
import type { CircuitPlan, CircuitPosition as Point } from '../domain/circuit.ts';
import { applyWorldWrite, previewWorldWrite, readWorldSelection } from '../native/anvil-world.ts';
import { publish as publishFile } from '../native/layout-library.ts';
import { loadPlan, projectPlan } from './build-plan.ts';
import { readDoc } from './workflow.js';

export const commands = {
  schema: [],
  inspect: ['at'],
  edit: ['ops', 'origin', 'data-version', 'allow-active', 'revision', 'dry-run', 'out'],
  export: ['data-version', 'allow-active', 'out'],
  'world-read': ['dimension', 'from', 'to', 'include-air', 'out'],
  'world-write': ['dimension', 'at', 'map', 'overwrite', 'allow-active', 'create-empty-chunks', 'revision', 'dry-run', 'out'],
};

const help = `rsnote structure 子命令 [--json]
  schema                                返回操作形状、坐标和带类型 NBT 示例
  inspect 输入 [--at X,Y,Z]             查看结构、方块状态、NBT、坐标标注与 revision
  edit [输入] --ops 操作.json|- [--origin X,Y,Z] [--data-version N] [--revision 摘要]
       [--allow-active] (--dry-run | --out 新.json)
  export 输入 [--data-version N] [--allow-active] --out 新.json|新.nbt
  world-read 世界 --from X,Y,Z --to X,Y,Z [--dimension minecraft:overworld]
       [--include-air] [--out 新.json]
  world-write 世界 输入 --at X,Y,Z [--dimension minecraft:overworld] [--map 映射.json]
       [--overwrite] [--allow-active] [--create-empty-chunks] [--revision 预览指纹] (--dry-run | --out 新世界目录)
输入支持自由结构 .json、build plan 蓝图 .json、Java 结构 .nbt 和可选乐曲 .rsn。
edit 不提供输入时从空结构开始。--ops - 读取 UTF-8 标准输入，操作依次执行。
坐标区间含两端。操作中的坐标字段可用 ~ 或 ~N 相对 --origin，例 {"x":"~-2","y":64,"z":"~"}。
set、fill、clear、replace 直接修改指定位置。copy、move、paste 的覆盖策略默认 error。
世界选区输出以最小角为 (0,0,0)，world-write 将结构 (0,0,0) 对齐 --at。缺省位置保持原样。
world-write 先 --dry-run 获取 conflicts 和 fingerprint，核对后加 --revision 写入新的世界副本。
--overwrite 明确覆盖非空气冲突（包括清除）。--allow-active 明确许可命令方块等主动内容。
--create-empty-chunks 在已生成的原版维度内按需创建空地形区块。
原路径和已有输出保留。回退可使用原世界或前一个副本。结构写盘、信号推断与游戏实测分别报告。`;

type Options = Partial<Record<string, string | boolean>>;
type Operation = Record<string, unknown>;
const maxBytes = 128 * 1024 * 1024;
const axes = ['x', 'y', 'z'] as const;
const zero = { x: 0, y: 0, z: 0 };
const pos = (point: Point) => `${point.x},${point.y},${point.z}`;
const object = (value: unknown): value is Operation => value !== null && typeof value === 'object' && !Array.isArray(value);
const verification = { signalInference: 'not-run', gameTest: 'not-run' } as const;

function textOption(options: Options, key: string) {
  const value = options[key];
  return typeof value === 'string' ? value : undefined;
}

function required(options: Options, key: string) {
  const value = textOption(options, key);
  if (value === undefined) throw Error('请指定 --' + key);
  return value;
}

function point(value: string, key: string): Point {
  const parts = value.split(',');
  if (parts.length !== 3 || !parts.every((v) => /^-?\d+$/.test(v) && Number.isSafeInteger(Number(v))))
    throw Error(`--${key} 需要 X,Y,Z 整数坐标`);
  const [x, y, z] = parts.map(Number);
  return { x, y, z };
}

function version(options: Options) {
  const value = textOption(options, 'data-version');
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1)
    throw Error('--data-version 需要正整数 Java DataVersion');
  return Number(value);
}

function bytes(path: string) {
  if (path !== '-') {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > maxBytes) throw Error('输入需为不超过 128 MiB 的文件');
    return readFileSync(path);
  }
  const chunks: Buffer[] = [];
  let total = 0;
  let size = 0;
  do {
    const chunk = Buffer.alloc(65536);
    size = readSync(0, chunk);
    total += size;
    if (total > maxBytes) throw Error('标准输入超过 128 MiB');
    if (size) chunks.push(chunk.subarray(0, size));
  } while (size);
  return Buffer.concat(chunks, total);
}

function json(path: string): unknown {
  return JSON.parse(bytes(path).toString('utf8').replace(/^\uFEFF/, ''));
}

function source(path?: string): FreeStructure {
  if (!path) return createFreeStructure();
  const ext = extname(path).toLowerCase();
  if (ext === '.nbt') {
    const raw = bytes(path);
    return readFreeStructureNBT(raw[0] === 31 && raw[1] === 139 ? gunzipSync(raw, { maxOutputLength: maxBytes }) : raw);
  }
  const planOptions = { start: 0, end: Infinity, mode: 'full' } as const;
  if (ext === '.rsn' || ext === '.bak')
    return freeStructureFromCircuit(projectPlan(readDoc(path).doc.project, planOptions));
  if (ext !== '.json') throw Error('请使用自由结构 .json、蓝图 .json、Java 结构 .nbt 或乐曲 .rsn');
  const data = json(path);
  if (object(data) && data.format === 'rsnote-plan' && data.schema === 1 && Array.isArray(data.blocks))
    return freeStructureFromCircuit(data as unknown as CircuitPlan);
  if (object(data) && data.format === undefined && Array.isArray(data.blocks))
    return freeStructureFromCircuit(loadPlan(path, planOptions).plan);
  return readFreeStructure(data);
}

function publish(path: string, data: string | Uint8Array) {
  try {
    publishFile(path, data);
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('输出已存在 ' + path);
    throw error;
  }
  return { out: path, bytes: Buffer.byteLength(data) };
}

function jsonOutput(path: string, structure: FreeStructure) {
  if (extname(path).toLowerCase() !== '.json') throw Error('请指定 --out 新.json');
  return publish(path, JSON.stringify(structure, null, 2) + '\n');
}

function revision(structure: FreeStructure) {
  return createHash('sha256').update(JSON.stringify(structure)).digest('hex');
}

function withVersion(input: FreeStructure, dataVersion?: number) {
  if (dataVersion === undefined) return input;
  if (input.dataVersion !== undefined && input.dataVersion !== dataVersion)
    throw Error('--data-version 只能为未标记的结构补充版本，不能转换现有版本');
  return readFreeStructure({ ...input, dataVersion });
}

function relative(value: unknown, origin: Point | undefined): unknown {
  if (!object(value)) return value;
  const result = { ...value };
  for (const axis of axes) {
    const coordinate = value[axis];
    if (typeof coordinate !== 'string' || !coordinate.startsWith('~')) continue;
    if (!origin) throw Error('相对坐标需要 --origin');
    if (!/^~(?:[+-]?\d+)?$/.test(coordinate)) throw Error('相对坐标需要 ~ 或 ~N');
    result[axis] = origin[axis] + Number(coordinate.slice(1));
  }
  return result;
}

function operations(path: string, origin: Point | undefined) {
  const data = json(path);
  if (!Array.isArray(data)) throw Error('--ops 需要 JSON 操作数组');
  const directory = path === '-' ? process.cwd() : dirname(resolve(path));
  return data.map((raw: unknown) => {
    if (!object(raw)) throw Error('操作须为 JSON 对象');
    const op = { ...raw };
    for (const key of ['from', 'to', 'at', 'origin']) if (key in op) op[key] = relative(op[key], origin);
    for (const key of ['blocks', 'ports', 'positions']) {
      const values = op[key];
      if (Array.isArray(values)) op[key] = values.map((value) => relative(value, origin));
    }
    if (op.op === 'paste' && typeof op.file === 'string' && op.file) {
      if ('structure' in op) throw Error('paste 只能提供 file 或 structure 之一');
      op.structure = source(resolve(directory, op.file));
      delete op.file;
    }
    if (op.op === 'timing') {
      if (typeof op.file !== 'string' || !op.file || !Array.isArray(op.positions))
        throw Error('timing 操作需要 file 与 positions');
      const timing = json(resolve(directory, op.file));
      if (!object(timing) || timing.format !== 'RSNote-timing-1' || !Array.isArray(timing.notes))
        throw Error('timing 操作需要 timing handoff 导出的 RSNote-timing-1 文件');
      const notes = new Map(timing.notes.filter((note) => object(note) && typeof note.noteId === 'string')
        .map((note) => [note.noteId, note]));
      const ports = op.positions.map((entry, index) => {
        if (!object(entry) || !object(entry.at) || !notes.has(entry.noteId)) throw Error('timing 位置需要已有 noteId 和 at');
        const note = notes.get(entry.noteId);
        if (!Number.isSafeInteger(note.onsetTick) || !Number.isSafeInteger(note.track) || note.track < 1)
          throw Error('timing 音符的 onsetTick 或 track 无效');
        return {
          ...(relative(entry.at, origin) as Point), name: entry.name ?? `timing-${index + 1}`,
          kind: 'note', noteId: entry.noteId, tick: note.onsetTick, track: note.track - 1,
        };
      });
      if (Object.keys(op).some((key) => !['op', 'file', 'positions'].includes(key))) throw Error('timing 操作含未知字段');
      return { op: 'ports', ports, append: true };
    }
    return op;
  });
}

function changeReport(before: FreeStructure, after: FreeStructure) {
  const prior = new Map(before.blocks.map((block) => [pos(block), block]));
  const next = new Map(after.blocks.map((block) => [pos(block), block]));
  const counts = { added: 0, changed: 0, removed: 0 };
  const changes = [];
  for (const key of new Set([...prior.keys(), ...next.keys()])) {
    const old = prior.get(key), current = next.get(key);
    if (isDeepStrictEqual(old, current)) continue;
    counts[old ? (current ? 'changed' : 'removed') : 'added']++;
    if (changes.length < 1000) changes.push({ at: key, before: old ?? null, after: current ?? null });
  }
  return { counts, changes, portsChanged: !isDeepStrictEqual(before.ports, after.ports),
    omittedChanges: counts.added + counts.changed + counts.removed - changes.length };
}

function schema() {
  const from = { x: -17, y: 64, z: -2 }, to = { x: -15, y: 65, z: 0 };
  const at = { x: 0, y: 68, z: 0 }, block = { id: 'minecraft:stone' };
  return {
    format: 'rsnote-structure', version: 1,
    coordinates: { point: from, box: '两端均含，可反向', relative: { x: '~-2', y: 64, z: '~' } },
    rules: {
      air: '显式 minecraft:air 清除；缺省格不动。',
      overwrite: 'set/fill/clear/replace 明确改动指定内容；copy/move/paste 默认冲突失败，可用 overwrite 或 skip。',
      ports: 'name 唯一；kind 为 anchor/input/output/note；track 零基；tick 为绝对红石刻（1 刻 = 2 游戏刻）。',
      pasteFile: 'file 相对操作文件目录（标准输入时相对当前目录），可读 .json/.nbt/.rsn；也可内联 structure。',
      timing: 'file 取 timing handoff JSON，按 noteId 定位后追加音符标注；不写方块。',
    },
    operations: {
      set: { op: 'set', blocks: [{ ...from, id: 'minecraft:observer', props: { facing: 'east', powered: 'false' } }] },
      clear: { op: 'clear', from, to },
      forget: { op: 'forget', positions: [from] },
      fill: { op: 'fill', from, to, block },
      replace: { op: 'replace', from, to, match: block, block: { id: 'minecraft:glass' } },
      copy: { op: 'copy', from, to, at, conflict: 'error' },
      move: { op: 'move', from, to, at, conflict: 'overwrite' },
      paste: { op: 'paste', file: 'music.rsn', at, origin: zero, conflict: 'error' },
      ports: { op: 'ports', append: true, ports: [{ ...at, name: '入口', kind: 'input' }] },
      timing: { op: 'timing', file: 'timing.json', positions: [{ noteId: '从手递文件中复制', at, name: '乐器位置' }] },
    },
    nbt: {
      example: { type: 'compound', value: {
        id: { type: 'string', value: 'minecraft:barrel' },
        Items: { type: 'list', element: 'compound', value: [] },
        LootTableSeed: { type: 'long', value: '9223372036854775807' },
      } },
      types: ['byte', 'short', 'int', 'long', 'float', 'double', 'byteArray', 'string', 'list', 'compound', 'intArray', 'longArray'],
      longValues: 'long 与 longArray 元素均为十进制字符串',
    },
    worldMap: { 'minecraft:stone': 'minecraft:glass', 'minecraft:oak_log': { id: 'minecraft:spruce_log', props: { axis: 'y' } } },
  };
}

function parse(args: string[]) {
  const coordinateFlags = new Set(['--at', '--origin', '--from', '--to']);
  const normalized = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (coordinateFlags.has(arg) && /^-\d+,/.test(args[index + 1] ?? '')) normalized.push(arg + '=' + args[++index]);
    else normalized.push(arg);
  }
  return parseArgs({ args: normalized, allowPositionals: true, tokens: true, options: {
    help: { type: 'boolean' }, at: { type: 'string' }, ops: { type: 'string' }, origin: { type: 'string' },
    'data-version': { type: 'string' }, revision: { type: 'string' }, out: { type: 'string' },
    'allow-active': { type: 'boolean' }, 'dry-run': { type: 'boolean' }, dimension: { type: 'string' },
    from: { type: 'string' }, to: { type: 'string' }, 'include-air': { type: 'boolean' },
    map: { type: 'string' }, overwrite: { type: 'boolean' }, 'create-empty-chunks': { type: 'boolean' },
  } });
}

export function run(args: string[]) {
  const { values: options, positionals: [cmd, path, input, ...extra], tokens } = parse(args);
  if (!cmd || options.help) return help;
  if (!Object.hasOwn(commands, cmd)) throw Error('未知 structure 子命令，请查看 structure --help');
  const allowed: readonly string[] = commands[cmd as keyof typeof commands];
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (!allowed.includes(token.name) || seen.has(token.name) || options[token.name] === '')
      throw Error('选项不适用、为空或重复 --' + token.name);
    seen.add(token.name);
  }
  if (extra.length || (cmd !== 'world-write' && input) || (cmd === 'schema' && path)) throw Error('输入数量错误');
  if (cmd === 'schema') return schema();
  if (!path && cmd !== 'edit') throw Error('请指定输入路径');
  if (cmd === 'world-write' && !input) throw Error('请指定世界目录和结构输入');
  const dryRun = options['dry-run'] === true;
  const out = options.out;
  const allowActive = options['allow-active'] === true;
  if ((cmd === 'edit' || cmd === 'world-write') && dryRun === !!out) throw Error('请指定 --dry-run 或 --out 之一');
  if (cmd === 'world-read') {
    const from = point(required(options, 'from'), 'from'), to = point(required(options, 'to'), 'to');
    const world = readWorldSelection({ world: path, dimension: options.dimension, min: from, max: to, includeAir: options['include-air'] });
    const origin = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), z: Math.min(from.z, to.z) };
    return { origin, ...verification, ...(out ? jsonOutput(out, world) : { structure: world }) };
  }
  if (cmd === 'world-write') {
    const map = options.map === undefined ? undefined : json(options.map);
    if (map !== undefined && !object(map)) throw Error('--map 需要 JSON 对象');
    const write = { world: path, dimension: options.dimension, volume: source(input), anchor: point(required(options, 'at'), 'at'),
      map: map as Parameters<typeof previewWorldWrite>[0]['map'], overwrite: options.overwrite, allowActive,
      createEmptyChunks: options['create-empty-chunks'] };
    if (dryRun) return { ...previewWorldWrite(write), dryRun: true, structuralWrite: 'preview', ...verification };
    const report = applyWorldWrite({ ...write, out, expectedFingerprint: options.revision });
    return { ...report, out, structuralWrite: 'verified', ...verification };
  }
  const structure = source(path);
  if (cmd === 'inspect') {
    const target = options.at === undefined ? undefined : point(options.at, 'at');
    return {
      summary: inspectFreeStructure(structure), revision: revision(structure), ...verification,
      ...(target ? { at: target, block: structure.blocks.find((block) => pos(block) === pos(target)) ?? null,
        ports: (structure.ports ?? []).filter((port) => pos(port) === pos(target)) } : { structure }),
    };
  }
  if (cmd === 'export') {
    const output = required(options, 'out');
    const next = withVersion(structure, version(options));
    assertActiveContentAllowed(next, allowActive);
    const payload = extname(output).toLowerCase() === '.nbt'
      ? publish(output, gzipSync(writeFreeStructureNBT(next, { allowActive })))
      : jsonOutput(output, next);
    return { ...payload, revision: revision(next), structuralWrite: 'written', ...verification };
  }
  const currentRevision = revision(structure);
  if (options.revision !== undefined && currentRevision !== options.revision) throw Error('结构版本已变化');
  const edits = operations(required(options, 'ops'), options.origin === undefined ? undefined : point(options.origin, 'origin'));
  const next = withVersion(editFreeStructure(structure, edits), version(options));
  if (!dryRun) assertActiveContentAllowed(next, allowActive);
  const report = { ...changeReport(structure, next), summary: inspectFreeStructure(next), revision: currentRevision,
    outputRevision: revision(next), structuralWrite: dryRun ? 'preview' : 'written', ...verification };
  return dryRun ? { ...report, dryRun } : { ...report, ...jsonOutput(out, next) };
}
