import { writeDiagnostics } from '../domain/write-diagnostics.ts';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { exampleLayout, LayoutError, readLayoutRule } from '../domain/layout-rule.ts';
import {
  composeSpatialLayout,
  emptySpatialLayout,
  exampleSpatialLayout,
  readSpatialLayout,
  spatialKinds,
  spatialPorts,
  type SpatialDirection,
  type SpatialLayout,
  type SpatialModule,
} from '../domain/spatial-layout.ts';
import { readSpatialStructure } from '../domain/spatial-structure.ts';
import { uid } from '../domain/score.js';
import { serialize } from '../native/storage.js';
import { readDoc } from './workflow.js';
import { projectPlan, summary } from './build-plan.ts';
import { readLayoutInput } from './layout-input.ts';

const help = `rsnote layout 子命令 [--json]
  library --help    本机布局库、导入导出与跨曲映射
  example [--spatial] [--out 规则.json]
  init [--out 三维布局.json]    生成空的三维规则
  modules [三维布局.json]    查看模块类型，提供布局时列出各模块的端口
  check 三维布局.json    校验模块、连接、占位和抵达刻，返回 valid、issues、blocks、arrivals
  import-structure 结构.nbt [--name 模块名称] [--out 模块.json]
  read 规则.json|工程.rsn [--out 规则.json]
  edit 规则.json --patch 顶层字段.json --out 新规则.json
  preview 工程.rsn [--rule 规则.json]
  apply 工程.rsn --rule 规则.json --out 新工程.rsn [--revision 版本]
  clear 工程.rsn --out 新工程.rsn [--revision 版本]
旧规则 tracks 和三维布局的 track 均从 0 起，CLI --track 1 对应 0。preview 按工程声部只读校验，返回 valid 和 issues。
应用后用 rsnote build diagnose、plan、preview 与 export。所有输出只写新文件。`;
function json(path: string) {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > 4 * 1024 * 1024)
    throw new LayoutError('input', '$', '需要不超过 4 MiB 的 JSON 文件');
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    throw new LayoutError('json', '$', e.message);
  }
}

function describeModules(layout: SpatialLayout) {
  const connections = new Map<string, Map<SpatialDirection, string[]>>();
  for (const { from, port, to } of layout.links) {
    if (!connections.has(from)) connections.set(from, new Map());
    const ports = connections.get(from);
    if (!ports.has(port)) ports.set(port, []);
    ports.get(port).push(to);
  }
  return layout.modules.map((module: SpatialModule) => {
    const { input, outputs } = spatialPorts(module);
    return {
      id: module.id,
      kind: module.kind,
      ports: {
        input,
        outputs: outputs.map((port) => ({
          ...port,
          linkedTo: connections.get(module.id)?.get(port.name) ?? [],
        })),
      },
    };
  });
}

export async function run(args: string[]) {
  if (args[0] === 'library') return (await import('./layout-library.ts')).run(args.slice(1));
  if (!args.length || args.includes('--help')) return help;
  const {
    positionals,
    values: v,
    tokens,
  } = parseArgs({
    args,
    allowPositionals: true,
    tokens: true,
    options: {
      out: { type: 'string' },
      rule: { type: 'string' },
      patch: { type: 'string' },
      revision: { type: 'string' },
      spatial: { type: 'boolean' },
      name: { type: 'string' },
    },
  });
  const [cmd, file] = positionals;
  const allowed = {
    example: ['out', 'spatial'],
    init: ['out'],
    modules: [],
    check: [],
    'import-structure': ['name', 'out'],
    read: ['out'],
    edit: ['patch', 'out'],
    preview: ['rule'],
    apply: ['rule', 'out', 'revision'],
    clear: ['out', 'revision'],
  };
  const noFile = cmd === 'example' || cmd === 'init';
  const minPositionals = noFile || cmd === 'modules' ? 1 : 2;
  const maxPositionals = noFile ? 1 : 2;
  if (!Object.hasOwn(allowed, cmd) ||
      positionals.length < minPositionals || positionals.length > maxPositionals)
    throw new LayoutError('arguments', '$', help);
  const seen = new Set<string>();
  for (const t of tokens)
    if (t.kind === 'option') {
      if (!allowed[cmd].includes(t.name) || seen.has(t.name) || (t.name !== 'spatial' && !t.value?.trim()))
        throw new LayoutError('arguments', '--' + t.name, '参数不适用、为空或重复');
      seen.add(t.name);
    }
  const project = ['apply', 'clear', 'preview'].includes(cmd);
  if (
    (['apply', 'clear', 'edit'].includes(cmd) && !v.out) ||
    (cmd === 'apply' && !v.rule) ||
    (cmd === 'edit' && !v.patch)
  )
    throw new LayoutError('arguments', '$', help);
  if (v.out && !(project ? /\.rsn$/i : /\.json$/i).test(v.out))
    throw new LayoutError('arguments', '--out', '请检查输出扩展名');
  function save(data: string) {
    writeFileSync(v.out, data, { flag: 'wx', flush: true });
    return { out: v.out, bytes: Buffer.byteLength(data) };
  }
  if (cmd === 'init') {
    const empty = emptySpatialLayout();
    return v.out ? save(JSON.stringify(empty, null, 2) + '\n') : empty;
  }
  if (cmd === 'modules') {
    const layout = file ? readSpatialLayout(json(file)) : undefined;
    return {
      kinds: spatialKinds,
      ...(layout ? { modules: describeModules(layout) } : {}),
    };
  }
  if (cmd === 'check') {
    const result = composeSpatialLayout(readSpatialLayout(json(file)));
    return { ...result, valid: !result.issues.some((issue) => issue.level === 'error') };
  }
  if (cmd === 'import-structure') {
    if (!/\.nbt$/i.test(file))
      throw new LayoutError('spatial-input', '$', '需要原版结构 .nbt 文件');
    const stat = statSync(file), max = 2 * 1024 * 1024;
    if (!stat.isFile() || stat.size > max)
      throw new LayoutError('spatial-input', '$', '需要不超过 2 MiB 的 NBT 文件');
    let piece: ReturnType<typeof readSpatialStructure>;
    try {
      const raw = readFileSync(file);
      const bytes = raw[0] === 0x1f && raw[1] === 0x8b
        ? gunzipSync(raw, { maxOutputLength: max })
        : raw;
      piece = readSpatialStructure(bytes, v.name ?? basename(file).slice(0, -4));
    } catch (error) {
      throw new LayoutError('spatial-structure', '$', error.message);
    }
    return v.out ? save(JSON.stringify(piece, null, 2) + '\n') : piece;
  }
  if (!project) {
    let input: unknown;
    if (cmd !== 'example') {
      if (/\.(rsn|bak)$/i.test(file)) {
        const { doc: { project: q } } = readDoc(file);
        input = q.buildSpatial ?? q.buildRule;
      } else input = json(file);
    }
    let rule =
      cmd === 'example'
        ? (v.spatial ? exampleSpatialLayout() : exampleLayout())
        : readLayoutInput(input);
    if (cmd === 'edit') {
      const patch = json(v.patch);
      if (!patch || typeof patch !== 'object' || Array.isArray(patch))
        throw new LayoutError('invalid', '$', '补丁需要顶层对象');
      const updated = { ...rule, ...patch };
      rule = 'modules' in rule ? readSpatialLayout(updated) : readLayoutRule(updated);
    }
    return v.out ? save(JSON.stringify(rule, null, 2) + '\n') : rule;
  }
  const { doc } = readDoc(file);
  const q = doc.project;
  if (v.revision && q.revision !== v.revision)
    throw new LayoutError('revision', '$.revision', '工程版本已变化');
  if (cmd === 'clear') {
    delete q.buildRule;
    delete q.buildSpatial;
    q.revision = uid();
    return { ...save(serialize(doc)), outputRevision: q.revision, ...writeDiagnostics(q) };
  }
  const rule = readLayoutInput(v.rule ? json(v.rule) : q.buildSpatial ?? q.buildRule);
  if ('modules' in rule) {
    q.buildSpatial = rule;
    delete q.buildRule;
  } else {
    q.buildRule = rule;
    delete q.buildSpatial;
  }
  const info = summary(projectPlan(q, { start: 0, end: Infinity, mode: 'full' }));
  if (cmd === 'preview') return info;
  if (!info.valid)
    throw Object.assign(Error('规则无法应用，请检查 issues'), { issues: info.issues });
  q.revision = uid();
  return { ...info, ...save(serialize(doc)), outputRevision: q.revision, ...writeDiagnostics(q) };
}
