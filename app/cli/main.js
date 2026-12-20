import { writeDiagnostics } from '../domain/write-diagnostics.ts';
import { workflow, commands, profile, readDoc, writeNew } from './workflow.js';
import { listVersions, readVersion } from '../native/project-history.ts';
import { beginActivity, finishActivity } from './activity.ts';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { voices } from '../domain/catalog.js';
import { uid } from '../domain/score.js';
import { supportsFor } from '../domain/support.ts';
import formats from '../domain/pack-formats.json' with { type: 'json' };
import { assets, mediaAt, packVersion, textures } from '../native/minecraft.js';
import { Library, registerProject } from '../native/library.js';
import { Preferences } from '../native/preferences.js';
import { Drafts } from '../native/storage.js';

import { manageSkill, skillNotice, updateSkills } from '../native/skills.js';
import { skillTargets } from '../domain/skill-targets.ts';
import manifest from '../package.json' with { type: 'json' };
import { bundledSkills, skillName } from '../native/skill-files.ts';
import { fileURLToPath } from 'node:url';
import { release } from 'node:os';
import { feedbackKinds, feedbackReport, isFeedbackKind } from '../domain/feedback.ts';
import { readErrors, recordError } from '../native/feedback-log.ts';

// The bundled Vorbis encoder is valid JS that V8 rejects as asm.js. Keep stderr parseable for --json.
const emitWarning = process.emitWarning;
process.emitWarning = (warning, ...rest) =>
  /Invalid asm\.js/.test(String(warning?.message ?? warning))
    ? undefined
    : emitWarning.call(process, warning, ...rest);

const help = `RSNote ${manifest.version} · 红石音乐命令行

  rsnote new --game 26.1.2 [--template blank|sample] [--name 名称] --out 新.rsn
  rsnote edit 工程.rsn --ops 操作.json (--in-place --revision 版本 | --out 新.rsn | --dry-run)   （--ops - 从标准输入读取）
  rsnote schema                         列出全部编曲操作与示例
  rsnote import 原曲.mp3 [--lyrics 歌词.lrc] [--shift 刻] (--game 26.1.2 或 --into 工程.rsn) --out 新.rsn
                原曲也支持 WAV、Ogg Vorbis、Opus、FLAC。--shift 负值提前，正值推迟原曲
  rsnote import 歌词.lrc (--game 26.1.2 或 --into 工程.rsn) --out 新.rsn
  rsnote import MIDI或NBS (--game 26.1.2 或 --into 工程.rsn) [--audio 原曲.wav [--shift 刻]] [--lyrics 歌词.lrc]
                [--track N] [--voice ID] [--fit preserve|phrase|note] --out 新.rsn
                --dry-run --json 预览逐轨音数、越界、重合、偏移和重复状态，追加默认跳过已有声部。\n                多轨选配用 --parts 1=harp,3 替代 --track 和 --voice。MIDI 新建取首个选中源行首音的有效速度，追加保留工程速度
  rsnote triggers 工程.rsn [范围] [--audible] [--proposal 建议.rsnp [采纳]]
  rsnote play 工程.rsn [范围] [--mix score|mix|ref] [--loops N] [--proposal 建议.rsnp [采纳]]
  rsnote export 工程.rsn [范围] [--audible] [--proposal 建议.rsnp [采纳]] --out 新.wav|.mid|.nbs
                WAV 可加 --mix score|mix|ref，指定 --track 时不含独立人声和音效
                --side before|after 对比原稿或建议，默认 after，两侧同起点同长度
  rsnote apply 工程.rsn --proposal 建议.rsnp [采纳] --out 新.rsn
  rsnote history 工程.rsn [--revision 版本]   查看最近 32 步可撤销和重做的修改
  rsnote undo|redo 工程.rsn [--steps 1..32] --out 新.rsn
  rsnote restore 工程.rsn --to 历史版本 --out 新.rsn   可用 --in-place --revision 版本 原位恢复
  rsnote drafts | rsnote recover 草稿ID --out 新.rsn
  rsnote projects list [--search 关键词]  查询最近工程的名称、路径与 ID，unsaved 表示有未保存的修改
  rsnote projects add 工程.rsn           登记到最近工程
  rsnote projects draft 工程.rsn         复制成一份未保存的新工程（本机自动备份）
  rsnote projects forget 记录ID --confirm 文件只从列表移除；未保存的工程进最近删除，保留 30 天
  rsnote projects removed [--search 关键词] 查看最近删除
  rsnote projects restore 草稿ID          从最近删除放回列表
  rsnote projects history 工程.rsn [--entry 编号 --out 新.rsn]  列出或取出历史版本（每次保存、命令行历史、.bak、自动备份）
  rsnote assets status [26.1.2]         本机资源概览，指定版本检查试听来源、支撑材质和资源包格式
  rsnote assets list                    联网查询 Java 正式版
  rsnote assets cache 26.1.2            仅缓存音色与材质，不切换默认来源
  rsnote assets use 26.1.2|local|builtin  切换旧工程默认来源
  rsnote stems --help                   本地声部分离和独奏
  rsnote samples --help                 自定义音色、公共采样与存档资源包
                samples add 使用 --file 时可加 --license 授权说明
  rsnote build --help                   布线、校验、材料、分层、调音、空间试听和结构导出
  rsnote build configure 工程.rsn 布线选项 --out 新.rsn [--revision 版本]
  rsnote build sound 工程.rsn --json      查看保存的声音方案、逐轨逐音覆盖和实际分配
  rsnote build --help                    查看游戏声音的设置、覆盖及乐谱和游戏里试听
  rsnote build plan 工程.rsn [布线选项]     生成完整线路，保留可听范围内的延音触发
  rsnote build materials 工程.rsn          查看材料清单
  rsnote build check 工程.rsn [布线选项]   查看 valid、issues 和分线 lanes
  rsnote build bundle 工程.rsn [布线选项] --out 交付包.zip
  rsnote adapt --help                   整曲变速、移调与音乐体检
  rsnote cues --help                    人声与独立音效
  rsnote layout --help                  三维模块、连接、校验与跨工程自定义红石布局
  rsnote structure --help               自由编辑方块、带类型 NBT 与离线 Java 世界副本
  rsnote stage --help                   舞台事件与数据包
  rsnote show --help                    结构演出预览、观众视角与审阅
  rsnote community --help               作品库、改编与分享
  rsnote timing --help                  音尾、按刻收音与独立时序数据
  rsnote desktop --help                 当前选区、未保存快照、窗口编辑、偏好和引导
  rsnote doctor                         检查版本、位置与 Skill 状态
  rsnote feedback [--kind install|broken|sound|idea] [--log]  生成反馈问题的内容和 GitHub 链接
  rsnote voices                         列出音色 ID 和底座
  rsnote [inspect] 工程.rsn [范围]       读取概览和生效的布线设置，指定音轨时返回音符
  rsnote propose 工程.rsn --track N [范围] [修改] --out 新文件.rsnp
  rsnote propose 工程.rsn --tracks 1,3 [范围] [修改] --out 新文件.rsnp   多轨时间段试改
  rsnote propose 工程.rsn --ops 操作.json [--tracks 1,3] [范围] --out 新文件.rsnp
                操作限 note.set、note.add、note.copy、note.delete，--ops - 从标准输入读取
  rsnote skill status|read|install|update [--target 目标] [--name rsnote|rsnote-transcribe]

范围  --track 从 1 开始   --start 起始刻（含）  --end 结束刻（不含）
修改  --shift 偏移刻数（1 刻 = 0.1 秒）  --transpose 半音（可为负）  --voice 音色 ID
采纳  --only 1,3 按操作序号   --tracks 1,3 按轨   --accept-start 刻 --accept-end 刻 按原稿范围
      --revision 预期版本   --dry-run 仅检查，不写文件（适用于 propose、new、recover、
      edit、apply、import、undo、redo、restore、export，其他命令见各自帮助）
布线  build 优先用显式参数，其次用工程设置，缺省 track、snake、stone
      未指定宽度时，蛇形折返短曲默认 48 格，长曲按实际范围和分线推荐宽度。
      直线默认 48 格。用 --width 48 固定宽度。
      --routing track|compact|instrument|group  按音轨、同刻复用、按音色、按分组（未分组各自独立）
      --layout snake|straight  --width 1..360000  --support 方块ID（build supports 工程.rsn 查询）
通用  --json 结构化输出及错误   --help 帮助   --version 版本

rsnote demo.rsn --track 1 --end 2
rsnote propose demo.rsn --track 1 --end 2 --shift 1 --out take.rsnp
rsnote skill install --target claude
默认 Skill 目录为 ~/.agents/skills/rsnote。下载采样和访问远程社区也需要网络。
改当前窗口用 desktop edit，改同一工作文件先 inspect 读最新版本，每轮用 --in-place --revision 版本 写回。另存才用 --out。
inspect --full 返回完整工程。edit、apply、import --into、undo、redo 可用 --in-place --revision 版本 替代 --out（保留一份备份）。
`;
const optionNames = [
  'track',
  'start',
  'end',
  'shift',
  'revision',
  'steps',
  'to',
  'voice',
  'out',
  'target',
  'game',
  'template',
  'name',
  'ops',
  'into',
  'lyrics',
  'audio',
  'parts',
  'fit',
  'proposal',
  'loops',
  'mix',
  'search',
  'tracks',
  'transpose',
  'only',
  'accept-start',
  'accept-end',
  'side',
  'kind',
  'entry',
];
function parse(args) {
  const options = Object.fromEntries(optionNames.map((k) => [k, { type: 'string' }]));
  // util.parseArgs otherwise treats a negative shift or transpose as the next option.
  const normalized = [];
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '--shift' || args[i] === '--transpose') && /^-\d+$/.test(args[i + 1]))
      normalized.push(args[i] + '=' + args[++i]);
    else normalized.push(args[i]);
  }
  const { positionals, values, tokens } = parseArgs({
    args: normalized,
    allowPositionals: true,
    tokens: true,
    options: {
      ...options,
      'dry-run': { type: 'boolean' },
      'in-place': { type: 'boolean' },
      confirm: { type: 'boolean' },
      full: { type: 'boolean' },
      audible: { type: 'boolean' },
      log: { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  const seen = new Set();
  for (const t of tokens)
    if (t.kind === 'option') {
      if (seen.has(t.name)) throw Error('重复参数 --' + t.name);
      seen.add(t.name);
    }
  return { positionals, values };
}

async function projects([action, value, ...extra], v) {
  const allowed = {
    list: ['search'],
    add: [],
    draft: [],
    removed: ['search'],
    restore: [],
    forget: ['confirm'],
    history: ['entry', 'out', 'dry-run'],
  };
  if (
    !Object.hasOwn(allowed, action) ||
    extra.length ||
    (['list', 'removed'].includes(action) ? value !== undefined : !value)
  )
    throw Error('请使用 projects list、add 工程.rsn、draft 工程.rsn 、removed、restore 草稿ID、forget 记录ID --confirm 或 history 工程.rsn');
  for (const key of Object.keys(v))
    if (key !== 'json' && !allowed[action].includes(key)) throw Error('此命令不接受 --' + key);
  if (action === 'history') {
    // 与桌面「文件 → 历史版本」同一份列表。编号在列表里，取出时写成新文件，原工程不变。
    const scope = { profile, path: resolve(value) };
    readDoc(scope.path);
    if (v.entry === undefined) {
      if (v.out !== undefined || v['dry-run']) throw Error('取出历史版本需要 --entry 编号');
      return listVersions(scope);
    }
    if (!/\.rsn$/i.test(v.out ?? '') && !v['dry-run']) throw Error('请用 --out 指定新的 .rsn 文件');
    const { raw, doc } = await readVersion(scope, v.entry);
    return { entry: v.entry, name: doc.project.name, revision: doc.project.revision, ...writeNew(v.out, raw, !!v['dry-run']) };
  }
  const drafts = new Drafts(join(profile, 'drafts'));
  if (action === 'add' || action === 'draft') {
    const path = resolve(value);
    const { doc } = readDoc(path);
    const { name, revision } = doc.project;
    if (action === 'add') {
      await registerProject(profile, path, name);
      return { path, name, revision };
    }
    // A file and its previous copies can share an ID with an active desktop draft.
    doc.project.id = uid();
    await drafts.write(doc);
    return { id: doc.project.id, name, revision, ...writeDiagnostics(doc.project) };
  }
  if (action === 'forget' && !v.confirm) throw Error('移除最近工程记录需要 --confirm');
  const library = new Library(profile, drafts, new Preferences(profile));
  if (action === 'restore') {
    await library.restoreDraft(value);
    return { restored: value };
  }
  const rows = await library.list(action === 'removed');
  if (action === 'forget') {
    if (!rows.some((row) => row.id === value)) throw Error('找不到最近工程记录');
    await library.forget(value);
    return { forgotten: value };
  }
  const query = v.search?.trim().toLowerCase() ?? '';
  return rows.filter((row) => (row.name + ' ' + (row.path ?? '')).toLowerCase().includes(query));
}

async function versionStatus(game) {
  const media = await mediaAt(profile, profile, game);
  const ids = supportsFor(game).map((b) => b.id);
  const faces = await textures(profile, game, ids);
  return {
    gameVersion: game,
    version: media.version,
    count: Object.keys(media.bank ?? {}).length,
    missing: voices.filter(({ id }) => !media.bank?.[id]).map(({ id }) => id),
    packVersion: (await packVersion(profile, game)) ?? formats[game] ?? null,
    missingSupportTextures: ids.filter((id) => !Object.hasOwn(faces, id)),
  };
}

// The packaged CLI embeds its Skills. A source checkout reads the same files beside it.
const skillFiles = () =>
  typeof RSNOTE_SKILLS === 'undefined'
    ? bundledSkills(fileURLToPath(new URL('..', import.meta.url)))
    : RSNOTE_SKILLS;
function run(args) {
  const modules = {
    desktop: () => import('./desktop.ts'),
    cues: () => import('./cues.ts'),
    stems: () => import('./stems.ts'),
    optimize: () => import('./optimize.ts'),
    samples: () => import('./samples.ts'),
    build: () => import('./build.ts'),
    adapt: () => import('./adapt.ts'),
    layout: () => import('./layout.ts'),
    structure: () => import('./structure.ts'),
    stage: () => import('./stage.ts'),
    show: () => import('./show.ts'),
    community: () => import('./community.ts'),
    timing: () => import('./timing.ts'),
  };
  const rest = args.filter((a) => a !== '--json');
  if (Object.hasOwn(modules, rest[0])) {
    if (args.length - rest.length > 1) throw Error('重复参数 --json');
    return modules[rest[0]]().then((m) =>
      m.run(rest.slice(1).map((a) => (a === '-h' ? '--help' : a))),
    );
  }
  const { positionals: p, values: v } = parse(args);
  if (v.help && p[0] === 'skill')
    return [
      'rsnote skill status|read|install|update [--target 目标] [--name rsnote|rsnote-transcribe]',
      '默认 agents 和基础编曲 rsnote。扒谱与改编单独用 --name rsnote-transcribe 安装。',
      'status 为 outdated 表示未改动的旧版，install 会更新。conflict 表示本地改过或来源不明，保留原件。',
      'update 一次更新各助手目录里未改动的旧版两项 Skill，不需要 --target 和 --name。',
      ...Object.entries(skillTargets).map(([id, { name, root, env }]) =>
        [id.padEnd(14), name.padEnd(20), '~/' + root + '/skills/<name>',
          root === '.agents' ? '（共享）' : env ? '（可设置 ' + env + '）' : ''].join(' ').trimEnd(),
      ),
    ].join('\n');
  if (!args.length || v.help || p[0] === 'help') return help;
  if (v.version) return v.json ? { version: manifest.version } : manifest.version;
  const cmd = p[0]?.toLowerCase().endsWith('.rsn')
    ? v.out || v['dry-run']
      ? 'propose'
      : 'inspect'
    : p.shift();
  if (cmd === 'projects') return projects(p, v);
  if (cmd === 'assets' && (p[0] === 'cache' || (p[0] === 'status' && p.length > 1))) {
    if (
      p.length !== 2 ||
      !p[1] ||
      ['local', 'builtin'].includes(p[1]) ||
      Object.keys(v).some((k) => k !== 'json')
    )
      throw Error('请指定一个 Java 版本，例如 rsnote assets ' + p[0] + ' 26.1.2');
    return p[0] === 'cache' ? assets(profile, 'cache', p[1]) : versionStatus(p[1]);
  }
  if (Object.hasOwn(commands, cmd) && cmd !== 'doctor') return workflow(cmd, p, v);
  const allowed = { doctor: [], voices: [], feedback: ['kind', 'log'], skill: ['target', 'name'] };
  if (!Object.hasOwn(allowed, cmd) || p.length !== (cmd === 'skill' ? 1 : 0))
    throw Error('命令或参数数量错误，请运行 rsnote --help');
  for (const k of Object.keys(v))
    if (k !== 'json' && !allowed[cmd].includes(k)) throw Error('此命令不接受 --' + k);
  const name = skillName(v.name);
  const skills = (target, action) => manageSkill(skillFiles()[name], target, action, name);
  if (cmd === 'feedback') {
    if (v.kind !== undefined && !isFeedbackKind(v.kind))
      throw Error('反馈类型可选 ' + Object.keys(feedbackKinds).join('、'));
    const report = feedbackReport({
      version: manifest.version,
      platform: process.platform,
      arch: process.arch,
      system: process.platform === 'darwin' ? '（Darwin ' + release() + '）' : release(),
      source: '命令行',
      kind: v.kind,
      errors: v.log ? readErrors(profile) : [],
    });
    return v.json ? report : report.text + '\n\n在 GitHub 提交：' + report.url;
  }
  if (cmd === 'doctor') {
    const notice = skillNotice(skillFiles());
    return {
      version: manifest.version,
      executable: process.execPath,
      voices: voices.length,
      skills: Object.keys(skillTargets).map((t) => skills(t, 'status')),
      ...(notice && { skillNotice: notice }),
    };
  }
  if (cmd === 'skill') {
    if (p[0] === 'update') {
      if (v.target !== undefined || v.name !== undefined) throw Error('skill update 会检查全部目标，不接受 --target 或 --name');
      const result = updateSkills(skillFiles());
      if (v.json) return result;
      return [
        result.updated.length ? ['已更新 · 请重新打开助手', ...result.updated] : ['没有需要更新的旧版 Skill'],
        ...(result.kept.length ? [['本地改过，已保留', ...result.kept]] : []),
      ].flat().join('\n');
    }
    if (!['status', 'read', 'install'].includes(p[0])) throw Error('skill 仅支持 status、read、install、update');
    if (p[0] === 'read') {
      if (v.target !== undefined) throw Error('读取内置 Skill 不需要 --target');
      const files = skillFiles()[name];
      return v.json ? { name, files } : files['SKILL.md'];
    }
    const result = skills(v.target, p[0]);
    if (v.json) return result;
    return (
      { missing: '未安装', installed: '已安装 · 请重新打开助手', outdated: '已装旧版，运行 skill install 或 skill update 更新',
        conflict: '本地改过或来源不明，未覆盖' }[
        result.status
      ] +
      '  ' +
      result.path
    );
  }
  if (cmd === 'voices')
    return voices.map(({ id, name, block, label }, index) => ({ index, id, name, block, label }));
}
const args = process.argv.slice(2);
const first = args.find(arg => arg !== '--json') ?? 'help';
beginActivity(profile, args.includes('--help') || args.includes('-h') ? 'help'
  : args.includes('--version') || args.includes('-v') ? 'version' : first, args);
Promise.resolve()
  .then(() => run(args))
  .then((result) => {
    // Every command reports the written file as an absolute path, whatever form --out took.
    if (result && typeof result === 'object' && typeof result.out === 'string' && result.out)
      result = { ...result, out: resolve(result.out) };
    console.log(
      typeof result === 'string'
        ? result
        : JSON.stringify(result, null, args.includes('--json') ? 0 : 2),
    );
    finishActivity('done', result?.out);
  })
  .catch((error) => {
    finishActivity('failed');
    recordError(profile, '命令行', first, error.message);
    console.error(
      args.includes('--json')
        ? JSON.stringify({
            error: error.message,
            ...(error.path && error.code && error.name === 'LayoutError'
              ? { code: error.code, path: error.path }
              : {}),
            ...(error.name === 'StructureError'
              ? { code: error.code, position: error.position, operation: error.operation }
              : {}),
            ...(error.name === 'BuildSoundError' ? { code: error.code } : {}),
            ...(error.issues ? { issues: error.issues } : {}),
          })
        : 'rsnote · ' + error.message,
    );
    process.exitCode = 1;
  });
