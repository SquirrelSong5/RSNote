import { join, resolve, extname } from 'node:path';
import { homedir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { existsSync, writeFileSync, unlinkSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { supportBlocks, writeLitematic, writeStructures } from '../domain/circuit.ts';
import { uid } from '../domain/score.js';
import { supportError, supportsFor } from '../domain/support.ts';
import { budgetSettings } from '../domain/optimize.ts';
import { serialize } from '../native/storage.js';
import { readDoc } from './workflow.js';
import { textures } from '../native/minecraft.js';
import { play } from './audio.js';
import type { Options, Plan } from './build-plan.ts';
import { spatial } from './build-audio.ts';
import { loadPlan, summary, layers, diff, isRouting } from './build-plan.ts';
import { preview } from './build-preview.ts';
import { buildSheet, structures } from '../ui/engineering-data.ts';
import { deliverProject } from '../domain/delivery.ts';
import { requireTarget, writePlacement, writeSchematic } from '../domain/schematic.ts';
import { packVersion } from '../native/minecraft.js';

import { makePack, archive } from '../native/samples.ts';

const help = `rsnote build 子命令 工程.rsn [选项] [--json]
  supports           列出工程目标版本可用的支撑方块、名称和固定状态
  configure          布线选项 --out 副本.rsn [--revision 版本]（至少指定一项布线选项）
  bundle             --out 交付包.zip（含原版结构、投影和自定义音色包）
  generate | plan    生成蓝图，返回清单或用 --out rsnote-plan.json 保存
  validate | check   验证布线、音色、时序，查看 valid 和 issues
  diagnose           按严重程度统计问题并列出位置
  materials          统计材料 [--out 材料.csv]
  layers | tune      分层施工或调音表 [--layer Y] [--out 清单.csv]
  diff 旧.rsn 新.rsn  对比谱面版本的触发、方块状态和材料
  export             --out rsnote-plan.json|线路.nbt|分片.zip|线路.litematic|工程.schem|放置.mcfunction|预览.html|试听.wav
  preview            --out 预览.html（须有目标版本原版材质缓存）
  listen | play | spatial  空间试听 [--at X,Y,Z] [--radius 48] [--out 试听.wav]
工程布线选项（显式参数优先，其次沿用工程，默认 track、stone、snake）
  --routing track|compact|instrument|group  按音轨、同刻复用、按音色、按分组（未分组各自独立）
  --support 方块ID  例如 stone、bricks，可用 rsnote build supports 工程.rsn 查询
  --layout straight|snake --width 1..360000
  未设宽度时蛇形按范围和分线自动推荐，短曲和直线默认 48 格。--width 48 固定为 48 格。
生成范围与延音（configure 不适用）
  --start 0 --end 结束刻（不含） --mode full|natural
除 configure、bundle 外可读取清单 .json。生成和布线选项只作用于工程输入。
lanes 列出各分线入口 Z、触发数和从 0 开始的轨道、音色索引，见 trackNames 和 instruments。
所有输出只写新文件，多片结构返回各片路径与偏移。`;
const commands = {
  supports: [],
  configure: ['out', 'revision'],
  bundle: ['out'],
  generate: ['out'],
  plan: ['out'],
  validate: [],
  check: [],
  diagnose: [],
  materials: ['out'],
  layers: ['layer', 'out'],
  tune: ['layer', 'out'],
  diff: [],
  export: ['out'],
  preview: ['out'],
  listen: ['out', 'at', 'radius'],
  play: ['out', 'at', 'radius'],
  spatial: ['out', 'at', 'radius'],
};
function integer(value: string | undefined, key: string, min = 0) {
  if (value === undefined) return;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(+value) || +value < min)
    throw Error('--' + key + ' 需要不小于 ' + min + ' 的整数');
  return +value;
}
function parse(args: string[]) {
  const wiring = ['layout', 'width', 'routing', 'support'];
  const common = ['start', 'end', 'mode', ...wiring];
  const options = Object.fromEntries(
    [...common, 'out', 'layer', 'at', 'radius', 'revision'].map((k) => [
      k,
      { type: 'string' as const },
    ]),
  );
  const {
    values: v,
    positionals: [cmd, ...paths],
    tokens,
  } = parseArgs({ args, options, allowPositionals: true, tokens: true });
  if (!Object.hasOwn(commands, cmd) || paths.length !== (cmd === 'diff' ? 2 : 1))
    throw Error('命令或输入文件数量错误，请查看 rsnote build --help');
  const ext = extname(v.out ?? '').toLowerCase();
  const allowed = [...commands[cmd]];
  if (cmd === 'export' && ext === '.wav') allowed.push('at', 'radius');
  if (['configure', 'bundle', 'supports'].includes(cmd) && !/\.(rsn|bak)$/i.test(paths[0]))
    throw Error('请使用 .rsn 或 .bak 工程');
  if (cmd === 'configure') allowed.push(...wiring);
  else if (cmd !== 'supports' && paths.some((p) => !/\.json$/i.test(p))) allowed.push(...common);
  const seen = new Set();
  for (const t of tokens)
    if (t.kind === 'option') {
      if (!allowed.includes(t.name) || seen.has(t.name) || !t.value.trim())
        throw Error('选项不适用、为空或重复 --' + t.name);
      seen.add(t.name);
    }
  const start = integer(v.start, 'start') ?? 0,
    end = integer(v.end, 'end') ?? Infinity;
  if (start >= end) throw Error('--end 必须大于 --start');
  const { layout, routing, support, mode = 'full' } = v;
  if (layout !== undefined && layout !== 'straight' && layout !== 'snake')
    throw Error('--layout 需要 straight 或 snake');
  if (mode !== 'full' && mode !== 'natural') throw Error('--mode 需要 full 或 natural');
  if (routing !== undefined && !isRouting(routing))
    throw Error('--routing 需要 track、compact、instrument 或 group');
  if (support !== undefined && !supportBlocks.includes(support))
    throw Error('--support 需要有效的支撑方块 ID，请用 rsnote build supports 工程.rsn 查询');
  const width = integer(v.width, 'width', 1);
  if (width > 360000) throw Error('--width 不能超过 360000');
  if (cmd === 'configure' && !wiring.some((k) => seen.has(k)))
    throw Error('请指定 --routing、--support、--layout 或 --width');
  if (['export', 'preview', 'bundle', 'configure'].includes(cmd) && !v.out)
    throw Error('请用 --out 指定新文件');
  if (v.out) {
    const formats = {
      configure: ['.rsn'],
      bundle: ['.zip'],
      generate: ['.json'],
      plan: ['.json'],
      preview: ['.html'],
      materials: ['.csv'],
      layers: ['.csv'],
      tune: ['.csv'],
      export: ['.json', '.nbt', '.zip', '.litematic', '.schem', '.mcfunction', '.html', '.wav'],
    };
    if (!(formats[cmd] ?? ['.wav']).includes(ext)) throw Error('不支持的 --out 扩展名');
  }
  return {
    cmd,
    paths,
    ext,
    v,
    options: {
      start,
      end,
      layout: layout as Options['layout'],
      mode,
      width,
      routing: routing as Options['routing'],
      support,
    } satisfies Options,
  };
}

function save<T extends { out: string; data: string | Uint8Array }>(files: T[]) {
  for (const { out } of files) if (existsSync(out)) throw Error('文件已存在 ' + out);
  const written = [];
  try {
    for (const { out, data } of files) {
      writeFileSync(out, data, { flag: 'wx', flush: true });
      written.push(out);
    }
  } catch (err) {
    for (const path of written) unlinkSync(path);
    throw err;
  }
  return files.map(({ data, ...file }) => ({ ...file, bytes: Buffer.byteLength(data) }));
}

function listener(value: string | undefined, plan: Plan) {
  if (value === undefined) return plan.start;
  const parts = value.split(',');
  if (parts.length !== 3 || !parts.every((x) => /^-?\d+(\.\d+)?$/.test(x) && Number.isFinite(+x)))
    throw Error('--at 需要 X,Y,Z');
  const [x, y, z] = parts.map(Number);
  return { x, y, z };
}
export async function run(args: string[]) {
  if (!args.length || args.includes('--help') || args.includes('-h') || args[0] === 'help')
    return help;
  const { cmd, paths, ext, v, options } = parse(args);
  const out = v.out ? resolve(v.out) : undefined;
  if (cmd === 'supports') {
    const {
      doc: { project },
    } = readDoc(paths[0]);
    const { gameVersion, buildSupport = 'stone' } = project;
    return {
      gameVersion: gameVersion ?? null,
      buildSupport,
      issue: supportError(buildSupport, gameVersion) || null,
      supports: supportsFor(gameVersion).map(({ id, name, category, since, props }) => ({
        id,
        name,
        category,
        since,
        props,
      })),
    };
  }
  if (cmd === 'configure') {
    const { doc } = readDoc(paths[0]);
    const { revision } = doc.project;
    if (v.revision && v.revision !== revision) throw Error('工程版本已变化');
    const config = budgetSettings(doc.project, options);
    const problem = supportError(config.support, doc.project.gameVersion);
    if (problem) throw Error(problem);
    const project = {
      ...doc.project,
      buildRouting: config.routing,
      buildSupport: config.support,
      buildLayout: config.layout,
      buildWidth: config.width,
      revision: uid(),
    };
    const file = save([{ out, data: serialize({ ...doc, project }) }])[0];
    return { ...file, ...config, revision, outputRevision: project.revision };
  }
  const { plan: p, project } = loadPlan(paths[0], options),
    info = summary(p);
  if (['validate', 'check'].includes(cmd)) return info;
  if (cmd === 'diagnose') {
    const counts = { error: 0, warning: 0, info: 0 };
    for (const i of p.issues) counts[i.level]++;
    return {
      ...info,
      counts,
      diagnostics: p.issues.map((i) => ({
        ...i,
        block:
          i.x === undefined
            ? undefined
            : p.blocks.find((b) => b.x === i.x && b.y === i.y && b.z === i.z),
      })),
    };
  }
  if (cmd === 'diff') return diff(p, loadPlan(paths[1], options).plan);
  if (!info.valid)
    throw Error(p.issues.find((i) => i.level === 'error').message + ' · 请运行 build diagnose');
  if (cmd === 'materials') {
    const file = out ? save([{ out, data: buildSheet(p, project, true) }])[0] : {};
    return { ...info, materials: p.materials, ...file };
  }
  if (cmd === 'tune' || cmd === 'layers') {
    const rows = layers(p, integer(v.layer, 'layer'), cmd === 'tune');
    if (!out) return { ...info, layers: rows };
    const blocks = rows.flatMap((row) => row.blocks);
    return {
      ...info,
      rows: blocks.length,
      ...save([{ out, data: buildSheet({ ...p, blocks }, project, false) }])[0],
    };
  }
  if (!v.out && ['plan', 'generate'].includes(cmd)) return p;
  const profile =
    process.env.RSNOTE_PROFILE ||
    join(
      process.platform === 'darwin'
        ? join(homedir(), 'Library/Application Support')
        : (process.env.APPDATA ?? join(homedir(), 'AppData/Roaming')),
      'RSNote',
    );
  let data: string | Uint8Array;
  if ((cmd === 'bundle' || ['.zip', '.nbt', '.litematic'].includes(ext)) && p.gameVersion)
    requireTarget(p, p.gameVersion);
  if (cmd === 'bundle') {
    data = await deliverProject(
      p,
      project,
      options.end,
      async (files) => archive(files),
      async (pack) => makePack(pack, await packVersion(profile, p.gameVersion)),
    );
  } else if (ext === '.schem') data = gzipSync(writeSchematic(p, p.gameVersion));
  else if (ext === '.mcfunction') data = writePlacement(p, p.gameVersion);
  else if (ext === '.json') {
    data = JSON.stringify(p);
  } else if (ext === '.litematic') data = gzipSync(writeLitematic(p));
  else if (ext === '.zip') {
    const tiles = writeStructures(p);
    if (tiles.length < 2) throw Error('单片结构请用 --out 线路.nbt');
    data = (await structures(tiles, async (files) => archive(files))).data;
  } else if (ext === '.nbt') {
    const files = writeStructures(p).map(({ x, y, z, bytes }, i) => ({
      out: i === 0 ? out : out.slice(0, -4) + '_' + x + '_' + y + '_' + z + '.nbt',
      x,
      y,
      z,
      data: gzipSync(bytes),
    }));
    return { ...info, out, tiles: save(files) };
  } else if (ext === '.html') data = await preview(p, profile, textures);
  else {
    const { bytes, ...audio } = await spatial(
      p,
      profile,
      listener(v.at, p),
      integer(v.radius, 'radius', 1) ?? 48,
      project,
      options.end,
    );

    if (!out) {
      play(bytes, 1);
      return { ...info, ...audio, played: true };
    }
    return { ...info, ...audio, ...save([{ out, data: bytes }])[0] };
  }
  return { ...info, ...save([{ out, data }])[0] };
}
