import { workflow, commands, profile, readDoc } from './workflow.js';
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

import { manageSkill } from '../native/skills.js';
import { skillTargets } from '../domain/skill-targets.ts';
import manifest from '../package.json' with { type: 'json' };
import { skillName } from '../native/skill-files.ts';

const help = `RSNote ${manifest.version} · 红石音乐命令行

  rsnote new --game 26.1.2 [--template blank|sample] [--name 名称] --out 新.rsn
  rsnote edit 工程.rsn --ops 操作.json --out 新.rsn   （--ops - 从标准输入读取）
  rsnote schema                         列出全部编曲操作与示例
  rsnote import 原曲.mp3 [--lyrics 歌词.lrc] [--shift 刻] (--game 26.1.2 或 --into 工程.rsn) --out 新.rsn
                原曲也支持 WAV、Ogg Vorbis、FLAC。--shift 负值提前，正值推迟原曲
  rsnote import 歌词.lrc (--game 26.1.2 或 --into 工程.rsn) --out 新.rsn
  rsnote import MIDI或NBS (--game 26.1.2 或 --into 工程.rsn) [--audio 原曲.wav [--shift 刻]] [--lyrics 歌词.lrc]
                [--track N] [--voice ID] [--fit phrase|note] --out 新.rsn
                多轨选配用 --parts 1=harp,3 替代 --track 和 --voice。MIDI 新建取首个选中源行首音的有效速度，追加保留工程速度
  rsnote triggers 工程.rsn [范围] [--audible] [--proposal 建议.rsnp]
  rsnote play 工程.rsn [范围] [--mix score|mix|ref] [--loops N] [--proposal 建议.rsnp]
  rsnote export 工程.rsn [范围] [--audible] [--proposal 建议.rsnp] --out 新.wav|.mid|.nbs
                WAV 可加 --mix score|mix|ref，指定 --track 时不含独立人声和音效
  rsnote apply 工程.rsn --proposal 建议.rsnp --out 新.rsn
  rsnote undo|redo 工程.rsn --out 新.rsn   从上一次原位修改的 .bak 恢复
  rsnote drafts | rsnote recover 草稿ID --out 新.rsn
  rsnote projects list [--search 关键词]  查询最近工程和草稿的名称、路径与 ID
  rsnote projects add 工程.rsn           登记到最近工程
  rsnote projects draft 工程.rsn         另存为独立本机草稿
  rsnote projects forget 文件ID --confirm 仅移除最近记录，保留文件和草稿
  rsnote assets status [26.1.2]         本机资源概览，指定版本检查试听来源、支撑材质和资源包格式
  rsnote assets list                    联网查询 Java 正式版
  rsnote assets cache 26.1.2            仅缓存音色与材质，不切换默认来源
  rsnote assets use 26.1.2|local|builtin  切换旧工程默认来源
  rsnote stems --help                   本地声部分离和独奏
  rsnote optimize --help                编曲与材料预算
  rsnote optimize 工程.rsn --preview minimal --out 试听.wav   未达标也可试听
  rsnote samples --help                 自定义音色、公共采样与存档资源包
                samples add 使用 --file 时可加 --license 授权说明
  rsnote build --help                   布线、校验、材料、分层、调音、空间试听和结构导出
  rsnote build configure 工程.rsn 布线选项 --out 新.rsn [--revision 版本]
  rsnote build check 工程.rsn [布线选项]   查看 valid、issues 和分线 lanes
  rsnote build bundle 工程.rsn [布线选项] --out 交付包.zip
  rsnote adapt --help                   节奏音域适配与辅助扒谱
  rsnote cues --help                    人声与独立音效
  rsnote stage --help                   舞台事件与数据包
  rsnote community --help               作品库、改编与分享
  rsnote doctor                         检查版本、位置与 Skill 状态
  rsnote voices                         列出音色 ID 和底座
  rsnote [inspect] 工程.rsn [范围]       读取概览和生效的布线设置，指定音轨时返回音符
  rsnote propose 工程.rsn --track N [范围] [修改] --out 新文件.rsnp
  rsnote skill status|install [--target 目标] [--name rsnote|rsnote-transcribe]

范围  --track 从 1 开始   --start 起始刻（含）  --end 结束刻（不含）
修改  --shift 偏移刻数（1 刻 = 0.1 秒）  --voice 音色 ID
      --revision 预期版本   --dry-run 仅检查，不写文件（适用于 propose、new、recover、
      edit、apply、import、undo、redo、export，其他命令见各自帮助）
布线  build 和 optimize 优先用显式参数，其次用工程设置，缺省 track、snake、stone
      未指定宽度时，蛇形折返短曲默认 48 格，长曲按实际范围和分线推荐宽度。
      直线默认 48 格。用 --width 48 固定宽度。
      --routing track|compact|instrument|group  按音轨、同刻复用、按音色、按分组（未分组各自独立）
      --layout snake|straight  --width 1..360000  --support 方块ID（build supports 工程.rsn 查询）
通用  --json 结构化输出及错误   --help 帮助   --version 版本

rsnote demo.rsn --track 1 --end 2
rsnote propose demo.rsn --track 1 --end 2 --shift 1 --out take.rsnp
rsnote skill install --target claude
默认 Skill 目录为 ~/.agents/skills/rsnote。下载采样和访问远程社区也需要网络。
inspect --full 返回完整工程。edit、apply、import --into、undo、redo 可用 --in-place --revision 版本 替代 --out（保留一份备份）。
`;
const optionNames = [
  'track',
  'start',
  'end',
  'shift',
  'revision',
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
];
function parse(args) {
  const options = Object.fromEntries(optionNames.map((k) => [k, { type: 'string' }]));
  // util.parseArgs otherwise treats a negative shift as the next option.
  const normalized = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--shift' && /^-\d+$/.test(args[i + 1]))
      normalized.push('--shift=' + args[++i]);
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
  const allowed = { list: ['search'], add: [], draft: [], forget: ['confirm'] };
  if (
    !Object.hasOwn(allowed, action) ||
    extra.length ||
    (action === 'list' ? value !== undefined : !value)
  )
    throw Error('请使用 projects list、add 工程.rsn、draft 工程.rsn 或 forget 文件ID --confirm');
  for (const key of Object.keys(v))
    if (key !== 'json' && !allowed[action].includes(key)) throw Error('此命令不接受 --' + key);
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
    return { id: doc.project.id, name, revision };
  }
  if (action === 'forget' && !v.confirm) throw Error('移除最近工程记录需要 --confirm');
  const library = new Library(profile, drafts, new Preferences(profile));
  const rows = await library.list();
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

function run(args) {
  const modules = {
    cues: () => import('./cues.ts'),
    stems: () => import('./stems.ts'),
    optimize: () => import('./optimize.ts'),
    samples: () => import('./samples.ts'),
    build: () => import('./build.ts'),
    adapt: () => import('./adapt.ts'),
    stage: () => import('./stage.ts'),
    community: () => import('./community.ts'),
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
      'rsnote skill status|install [--target 目标] [--name rsnote|rsnote-transcribe]',
      '默认 agents 和 rsnote。扒谱可单独安装，同名内容不同则保留原件。',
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
  const allowed = { doctor: [], voices: [], skill: ['target', 'name'] };
  if (!Object.hasOwn(allowed, cmd) || p.length !== (cmd === 'skill' ? 1 : 0))
    throw Error('命令或参数数量错误，请运行 rsnote --help');
  for (const k of Object.keys(v))
    if (k !== 'json' && !allowed[cmd].includes(k)) throw Error('此命令不接受 --' + k);
  const name = skillName(v.name);
  const skills = (target, action) => manageSkill(RSNOTE_SKILLS[name], target, action, name);
  if (cmd === 'doctor')
    return {
      version: manifest.version,
      executable: process.execPath,
      voices: voices.length,
      skills: Object.keys(skillTargets).map((t) => skills(t, 'status')),
    };
  if (cmd === 'skill') {
    const result = skills(v.target, p[0]);
    if (v.json) return result;
    return (
      { missing: '未安装', installed: '已安装 · 请重新打开助手', conflict: '已有不同内容，未覆盖' }[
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
Promise.resolve()
  .then(() => run(args))
  .then((result) => {
    console.log(
      typeof result === 'string'
        ? result
        : JSON.stringify(result, null, args.includes('--json') ? 0 : 2),
    );
  })
  .catch((error) => {
    console.error(
      args.includes('--json')
        ? JSON.stringify({ error: error.message })
        : 'rsnote · ' + error.message,
    );
    process.exitCode = 1;
  });
