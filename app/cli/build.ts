import { packReport } from '../domain/pack-need.ts';
import { writeDiagnostics } from '../domain/write-diagnostics.ts';
import { activityScope } from './activity.ts';
import { join, resolve, extname } from 'node:path';
import { homedir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { existsSync, writeFileSync, unlinkSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { eventsFor, setSoundScheme, soundModes, soundRanges, type SoundMode, type SoundRange } from '../domain/sound-plan.ts';
import { circuitNeedsSoundPack } from '../domain/circuit-sound.ts';
import type { SamplePack } from '../domain/samples.ts';
import { supportBlocks, writeLitematic, writeStructures } from '../domain/circuit.ts';
import { uid } from '../domain/score.js';
import { supportError, supportsFor } from '../domain/support.ts';
import { buildSettings } from '../domain/build-settings.ts';
import { introFiles } from '../domain/intro.ts';
import { validate } from '../domain/validate.js';
import { readDoc } from './workflow.js';
import { mediaAt, textures } from '../native/minecraft.js';
import { play, render } from './audio.js';
import type { Options, Plan } from './build-plan.ts';
import { spatial } from './build-audio.ts';
import { loadPlan, projectPlan, summary, layers, diff, isRouting } from './build-plan.ts';
import { BuildSoundError, configureRoutes, routeSelection, soundScheme, storedSound } from './build-sound.ts';
import { preview } from './build-preview.ts';
import { buildSheet, structures } from '../ui/engineering-data.ts';
import { deliverProject } from '../domain/delivery.ts';
import { hasHeadSkin } from '../domain/head-skin.ts';
import { stagePack, type StageProject } from '../domain/stage.ts';
import { readShowOutput } from './stage.ts';
import { requireTarget, writePlacement, writeSchematic } from '../domain/schematic.ts';
import { packVersion } from '../native/minecraft.js';

import { gamePack, archive } from '../native/samples.ts';

const help = `rsnote build 子命令 工程.rsn [选项] [--json]
  supports           列出工程目标版本可用的支撑方块、名称和固定状态
  sound              查看工程保存的方案、轨道和音符覆盖，以及本次实际分配和诊断
  configure          布线或声音选项 --out 副本.rsn [--revision 版本]
  pack               [--hide-heads] --out 音域资源包.zip（有替换声音、头颅或配套音效时可用，须输入工程）
  intro              --out 片头音色.zip（独立按钮结构和音色表，须输入工程）
  bundle             [--hide-heads] [--show 配置.json] [--allow-functions] --out 交付包.zip
                     含结构、投影与配套音色。选择 --show 时附演出数据包，使用同一实体线路的坐标和时序。
  --hide-heads       仅 pack 和 bundle，需实际生成头颅且目标版本支持贴图（1.21.9 起）。
                     主资源包使用透明头颅贴图，头颅仍占位。交付包另附 visible-heads.zip 恢复外观。
  generate | plan    生成蓝图，返回清单或用 --out rsnote-plan.json 保存
  validate | check   验证布线、音色、时序，查看 valid 和 issues
  diagnose           按严重程度统计问题并列出位置
  materials          统计材料 [--out 材料.csv]
  layers | tune      分层施工或调音表 [--layer Y] [--out 清单.csv]
  diff 旧.rsn 新.rsn  对比谱面版本的触发、方块状态和材料
  export             --out rsnote-plan.json|线路.nbt|分片.zip|线路.litematic|工程.schem|放置.mcfunction|预览.html|试听.wav
  preview            --out 预览.html（须有目标版本原版材质缓存）
  listen | play | spatial  试听 [--source output|score] [--out 试听.wav]
                     默认 output，按同一蓝图在空间试听，可指定 --at X,Y,Z 和 --radius 48。
                     score 按原谱试听，即使输出诊断无效也可用。支持 --start/--end 和可选 --track。
工程布线选项（显式参数优先，其次沿用工程，默认 track、stone、snake）
  --sound-scheme vanilla|auto|no-heads|heads|custom|legacy
                     游戏声音：vanilla 只用游戏原声，auto 允许资源包；进阶：no-heads 音符盒上方要留空，
                     heads 每个音都用头颅，custom 按音轨或音符指定；legacy 旧版设置（保持不变）。
                     configure 保存方案，其他工程命令仅对本次生效。legacy 清除新方案。
  --range vanilla|extended|heads  旧音域选项，显式指定时本次采用旧方案
  --sound-mode legacy|recordings|hybrid  旧采样、精确实录、精确实录且允许扩展底座不足时使用头颅
                     --sound-scheme 与 --range / --sound-mode 互斥。
  --sound-route auto|vanilla|base|head|clear
                     用 --track 轨号（从 1 起）设置整轨，或用 --notes ID[,ID...] 设置一个或多个音符。
                     同时给 --track 与 --notes 时仅匹配该轨。音符 ID 由 inspect 工程.rsn --track 1 返回。
                     覆盖仅在 custom 生效，逐音优先于轨道。auto 显式采用自动分配，clear 恢复继承。
                     configure 写入副本，其他单工程建造命令仅在本次应用覆盖。
                     旧音域和实录参数用于 configure 时清除新方案，保存的轨道与音符覆盖可再次启用。
  --routing track|compact|instrument|group  按音轨、同刻复用、按音色、按分组（未分组各自独立）
  --support 方块ID  例如 stone、bricks，可用 rsnote build supports 工程.rsn 查询
  --layout straight|snake --width 1..360000
  有自定义布局快照时默认按快照生成，显式 --layout 切换回内置布局。自定义规则见 rsnote layout --help。
  未设宽度时蛇形按范围和分线自动推荐，短曲和直线默认 48 格。--width 48 固定为 48 格。
生成范围与延音（configure 不适用）
  --start 0 --end 结束刻（不含） --mode full|natural
configure、sound、supports、bundle、intro 和 pack 需要工程输入。生成和布线选项只作用于工程输入。
lanes 列出各分线入口 Z、触发数和从 0 开始的轨道、音色索引，见 trackNames 和 instruments。
所有输出只写新文件，多片结构返回各片路径与偏移。`;
const schemeFlags = ['sound-scheme'] as const;
const routeFlags = ['track', 'notes', 'sound-route'] as const;
const soundFlags = [...schemeFlags, ...routeFlags] as const;
const listenFlags = ['out', 'at', 'radius', 'source', ...soundFlags] as const;
const commands = {
  supports: [],
  sound: [...soundFlags],
  configure: ['out', 'revision', ...soundFlags],
  bundle: ['out', 'show', 'allow-functions', 'hide-heads', ...soundFlags],
  pack: ['out', 'hide-heads', ...soundFlags],
  intro: ['out', ...soundFlags],
  generate: ['out', ...soundFlags],
  plan: ['out', ...soundFlags],
  validate: [...soundFlags],
  check: [...soundFlags],
  diagnose: [...soundFlags],
  materials: ['out', ...soundFlags],
  layers: ['layer', 'out', ...soundFlags],
  tune: ['layer', 'out', ...soundFlags],
  diff: [...schemeFlags],
  export: ['out', ...soundFlags],
  preview: ['out', ...soundFlags],
  listen: [...listenFlags],
  play: [...listenFlags],
  spatial: [...listenFlags],
};
function integer(value: string | undefined, key: string, min = 0) {
  if (value === undefined) return;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(+value) || +value < min)
    throw Error('--' + key + ' 需要不小于 ' + min + ' 的整数');
  return +value;
}
function parse(args: string[]) {
  const wiring = ['layout', 'width', 'routing', 'support', 'range', 'sound-mode'] as const;
  const common = ['start', 'end', 'mode', ...wiring] as const;
  const stringOptions = [...common, ...schemeFlags, 'sound-route', 'notes', 'track', 'source', 'out', 'layer', 'at', 'radius', 'revision', 'show'] as const;
  const options = Object.fromEntries(
    stringOptions.map((key) => [key, { type: 'string' }]),
  ) as Record<(typeof stringOptions)[number], { type: 'string' }>;
  const {
    values: v,
    positionals: [cmd, ...paths],
    tokens,
  } = parseArgs({
    args,
    options: { ...options, 'allow-functions': { type: 'boolean' }, 'hide-heads': { type: 'boolean' } },
    allowPositionals: true,
    tokens: true,
  });
  if (!Object.hasOwn(commands, cmd) || paths.length !== (cmd === 'diff' ? 2 : 1))
    throw Error('命令或输入文件数量错误，请查看 rsnote build --help');
  const ext = extname(v.out ?? '').toLowerCase();
  const allowed = [...commands[cmd]];
  if (cmd === 'export' && ext === '.wav') allowed.push('at', 'radius');
  const hasProject = paths.some((p) => /\.(rsn|bak)$/i.test(p));
  if (['configure', 'sound', 'bundle', 'pack', 'intro', 'supports'].includes(cmd) && !/\.(rsn|bak)$/i.test(paths[0]))
    throw Error('请使用 .rsn 或 .bak 工程');
  if (cmd === 'configure') allowed.push(...wiring);
  else if (cmd !== 'supports' && paths.some((p) => !/\.json$/i.test(p))) allowed.push(...common);
  const seen = new Set();
  for (const t of tokens)
    if (t.kind === 'option') {
      if (!allowed.includes(t.name) || (soundFlags.includes(t.name as typeof soundFlags[number]) && !hasProject) ||
          seen.has(t.name) || (typeof t.value === 'string' && !t.value.trim()))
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
  if(v.range!==undefined&&!soundRanges.includes(v.range as SoundRange)) throw Error('--range 需要 vanilla、extended 或 heads');
  const soundMode = v['sound-mode'] as SoundMode | undefined;
  if (soundMode !== undefined && !soundModes.includes(soundMode))
    throw Error('--sound-mode 需要 legacy、recordings 或 hybrid');
  const legacy = v.range !== undefined || soundMode !== undefined;
  const selectedScheme = soundScheme(v['sound-scheme']);
  if (selectedScheme !== undefined && legacy)
    throw new BuildSoundError('sound-conflict', '--sound-scheme 与 --range / --sound-mode 互斥');
  const track = integer(v.track, 'track', 1);
  const selection = v.source === 'score' ? undefined : routeSelection(v['sound-route'], track, v.notes);
  if (v.source !== undefined && v.source !== 'score' && v.source !== 'output')
    throw new BuildSoundError('sound-source', '--source 需要 score 或 output');
  if (v.source === 'score') {
    if (!hasProject) throw new BuildSoundError('sound-source', '--source score 需要 .rsn 或 .bak 工程');
    if ([...wiring, 'mode', 'at', 'radius', 'sound-route', 'notes'].some((key) => seen.has(key)))
      throw new BuildSoundError('sound-conflict', '原谱试听仅接受 --start、--end、--track、--sound-scheme 和 --out');
  }
  const width = integer(v.width, 'width', 1);
  if (width > 360000) throw Error('--width 不能超过 360000');
  if (cmd === 'configure' && !selection && selectedScheme === undefined && !wiring.some((k) => seen.has(k)))
    throw Error('请指定声音方案、声音覆盖或布线选项');
  if (['export', 'preview', 'bundle','pack', 'intro', 'configure'].includes(cmd) && !v.out)
    throw Error('请用 --out 指定新文件');
  if (v.out) {
    const formats = {
      configure: ['.rsn'],
      bundle: ['.zip'],
      pack:['.zip'],
      intro: ['.zip'],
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
    selection,
    track,
    options: {
      start,
      end,
      range:v.range as SoundRange,
      soundMode: soundMode ?? (v.range === 'vanilla' ? 'legacy' : undefined),
      soundScheme: legacy ? null : selectedScheme,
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
  const { cmd, paths, ext, v, options, selection, track } = parse(args);
  const out = v.out ? resolve(v.out) : undefined;
  const profile = process.env.RSNOTE_PROFILE || join(
    process.platform === 'darwin'
      ? join(homedir(), 'Library/Application Support')
      : process.env.APPDATA ?? join(homedir(), 'AppData/Roaming'),
    'RSNote',
  );
  if (v.source === 'score') {
    const { doc: { project } } = readDoc(paths[0]);
    if (track !== undefined && track > project.tracks.length)
      throw new BuildSoundError('sound-selection', '找不到指定的音轨');
    const score = {
      ...project,
      buildSoundScheme: undefined,
      ...(track === undefined ? {} : {
        cues: [],
        tracks: project.tracks.map((tr, index) => index + 1 === track ? tr : { ...tr, clips: [] }),
      }),
    };
    const { start, end } = options;
    activityScope({ start, end: Number.isFinite(end) ? end : undefined, tracks: track ? [track] : undefined });
    const events = eventsFor(score, start, end, 'full', 'recordings');
    if (typeof events === 'string') throw new BuildSoundError('sound-source', events);
    const media = await mediaAt(profile, profile, project.gameVersion);
    const warnings: string[] = [];
    const data = await render(events.map((event) => ({ ...event, t: event.t - start, written: true })),
      score, media, start, Number.isFinite(end) ? end : undefined, 'score', warnings);
    if (!out) play(data, 1);
    return { source: 'score', hits: events.length, warnings, ...(out ? save([{ out, data }])[0] : { played: true }) };
  }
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
    const { doc, source } = readDoc(paths[0]);
    const { revision } = doc.project;
    if (v.revision && v.revision !== revision)
      throw new BuildSoundError('revision', '工程版本已变化');
    if ((doc.project.buildSpatial || doc.project.buildRule) && !options.layout && (options.routing || options.width))
      throw Error('请指定 --layout 切换到内置布局');
    const configureWiring = [v.layout, v.width, v.support, v.routing, v.range, v['sound-mode']]
      .some((value) => value !== undefined);
    const config = configureWiring ? buildSettings(doc.project, options) : undefined;
    if (config) {
      const problem = supportError(config.support, doc.project.gameVersion);
      if (problem) throw Error(problem);
    }
    const range = options.range ?? doc.project.buildRange ?? 'vanilla';
    const soundMode = options.soundMode ?? doc.project.buildSoundMode ?? 'legacy';
    if ((options.range !== undefined || options.soundMode !== undefined || v['sound-scheme'] === 'legacy') &&
        ((range === 'vanilla' && soundMode !== 'legacy') || (soundMode === 'hybrid' && range !== 'extended')))
      throw new BuildSoundError('sound-conflict', '实录方案需要扩展底座或头颅，混合仅适用于扩展底座。');
    const project = {
      ...doc.project,
      ...(options.layout ? { buildRule: undefined, buildSpatial: undefined } : {}),
      ...(options.range?{buildRange:options.range}:{}),
      ...(options.soundMode && (options.soundMode !== 'legacy' || doc.project.buildSoundMode)
        ? { buildSoundMode: options.soundMode }
        : {}),
      ...(config ? {
        buildRouting: config.routing,
        buildSupport: config.support,
        buildLayout: config.layout,
        buildWidth: config.width,
      } : {}),
      revision: uid(),
    };
    if (options.soundScheme !== undefined) setSoundScheme(project, options.soundScheme);
    const changed = selection ? configureRoutes(project, selection) : undefined;
    const document = { ...source, project };
    validate(document);
    const data = JSON.stringify(document);
    if (Buffer.byteLength(data) > 134217728) throw Error('工程超过 128 MiB');
    const file = save([{ out, data }])[0];
    return {
      ...file, ...config, range: project.buildRange, soundMode, revision,
      ...writeDiagnostics(project),
      soundScheme: project.buildSoundScheme ?? null, changed, outputRevision: project.revision,
    };
  }
  if (cmd === 'sound') {
    const { doc: { project } } = readDoc(paths[0]);
    const stored = storedSound(project);
    if (selection) configureRoutes(project, selection);
    const plan = projectPlan(project, options);
    return { ...summary(plan), stored, temporary: selection, sounds: plan.sounds ?? null };
  }
  const { plan: p, project } = loadPlan(paths[0], options, selection ? (project) => configureRoutes(project, selection) : undefined),
    info = {
      ...summary(p),
      // 按这次输出的游戏声音判定，和桌面「放进游戏」同一句。
      // 清单 .json 没有乐谱，判定不了，不输出。
      ...('clips' in (project.tracks[0] ?? {}) || !project.tracks.length ? (() => {
        const q = project as unknown as Parameters<typeof packReport>[0];
        if (!p.sounds) return packReport(q);
        // 没存音域的旧工程按原版音域建，但录音照样进资源包。只有 pureVanilla 才是「只用游戏原声」。
        const buildRange = p.pureVanilla ? 'vanilla' : p.range === 'vanilla' ? undefined : p.range;
        return packReport({ ...q, buildSoundScheme: p.sounds.soundScheme, buildSoundMode: p.sounds.soundMode, buildRange });
      })() : {}),
    };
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
    throw Object.assign(
      Error(p.issues.find((i) => i.level === 'error').message + ' · 请运行 build diagnose'),
      { issues: p.issues },
    );
  if (cmd === 'materials') {
    const file = out ? save([{ out, data: buildSheet(p, project, true) }])[0] : {};
    return { ...info, materials: p.materials, ...file };
  }
  if (cmd === 'intro') {
    const { manifest, files } = await introFiles(p, project);
    return { ...info, intro: manifest, ...save([{ out, data: archive(files) }])[0] };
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
  let data: string | Uint8Array;
  if ((cmd === 'bundle' || ['.zip', '.nbt', '.litematic'].includes(ext)) && p.gameVersion)
    requireTarget(p, p.gameVersion);
  const hideHeads = v['hide-heads'] ?? false;
  if (hideHeads && !hasHeadSkin(p.gameVersion))
    throw new BuildSoundError('sound-pack', '--hide-heads 需要支持头颅贴图的目标版本（1.21.9 起）');
  if (hideHeads && !p.blocks.some((block) => block.id === 'player_head'))
    throw new BuildSoundError('sound-pack', '--hide-heads 需要当前输出中实际包含头颅');
  if(cmd==='pack'){
    const hasCues = p.sounds?.soundScheme && !p.pureVanilla &&
      project.cues?.some((cue) => cue.t >= p.origin && cue.t < options.end);
    if (!circuitNeedsSoundPack(p) && !hasCues)
      throw new BuildSoundError('sound-pack', '当前输出没有需要资源包的声音');
    const pack: SamplePack = { ...(project as unknown as SamplePack), hideHeads, visibleHeadsOnly: false };
    const selected = p.sounds?.soundScheme ? {
      ...pack,
      cues: pack.cues?.filter((cue) => cue.t >= p.origin && cue.t < options.end),
    } : pack;
    data = circuitNeedsSoundPack(p)
      ? await (await import('../native/circuit-pack.ts')).writeCircuitPack(p, selected)
      : await gamePack({ ...selected, samples: [] }, await packVersion(profile, p.gameVersion));
  } else if (cmd === 'bundle') {
    const show = await readShowOutput(v.show, v['allow-functions']);
    if (show !== undefined && p.pureVanilla)
      throw Error('只用游戏原声时只交付实体线路，--show 需要借用方块或头颅');
    const performance = show === undefined ? undefined : stagePack(project as StageProject, p.gameVersion, {
      physical: true,
      start: p.origin,
      end: Math.min(360000, options.end),
      latency: p.latency,
      show,
      showPlan: p,
    });
    data = await deliverProject(
      p,
      project,
      options.end,
      async (files) => archive(files),
      async (pack) => gamePack(pack, await packVersion(profile, p.gameVersion)),
      (await import('../native/circuit-pack.ts')).writeCircuitPack,
      performance,
      hideHeads,
    );
    if (performance) {
      const { files, ...manifest } = performance;
      return { ...info, performance: manifest, ...save([{ out, data }])[0] };
    }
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
      return { ...info, ...audio, source: 'output', played: true };
    }
    return { ...info, ...audio, source: 'output', ...save([{ out, data: bytes }])[0] };
  }
  return { ...info, ...save([{ out, data }])[0] };
}
