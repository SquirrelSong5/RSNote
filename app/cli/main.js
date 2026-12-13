import { workflow, commands } from './workflow.js';
import { parseArgs } from 'node:util';
import { voices } from '../domain/catalog.js';

import { manageSkill } from '../native/skills.js';
import manifest from '../package.json' with { type: 'json' };
import skill from '../skills/rsnote/SKILL.md';

const help = `RSNote ${manifest.version} · 红石音乐命令行

  rsnote new --game 26.1.2 --template blank|sketch|sample [--name 名称] --out 新.rsn
  rsnote edit 工程.rsn --ops 操作.json --out 新.rsn   （--ops - 从标准输入读取）
  rsnote schema                         列出全部编曲操作与示例
  rsnote import 素材 (--game 26.1.2 或 --into 工程.rsn) [--track N --voice ID] --out 新.rsn
  rsnote triggers 工程.rsn [范围] [--audible] [--proposal 建议.rsnp]
  rsnote play 工程.rsn [范围] [--mix score|mix|ref] [--loops N] [--proposal 建议.rsnp]
  rsnote export 工程.rsn [范围] [--audible] [--proposal 建议.rsnp] --out 新.wav|.mid|.nbs
  rsnote apply 工程.rsn --proposal 建议.rsnp --out 新.rsn
  rsnote undo|redo 工程.rsn --out 新.rsn   从上一次原位修改的 .bak 恢复
  rsnote drafts | rsnote recover 草稿ID --out 新.rsn
  rsnote assets list|status|use [26.1.2|local|builtin]
  rsnote doctor                         检查版本、位置与 Skill 状态
  rsnote voices                         列出音色 ID 和底座
  rsnote [inspect] 工程.rsn [范围]       读取概览，指定音轨时返回音符
  rsnote propose 工程.rsn --track N [范围] [修改] --out 新文件.rsnp
  rsnote skill status|install [--target agents|codex|claude|cursor]

范围  --track 从 1 开始   --start 起始刻（含）  --end 结束刻（不含）
修改  --shift 偏移刻数（1 刻 = 0.1 秒）  --voice 音色 ID
      --revision 预期版本   --dry-run 仅检查，不写建议
通用  --json 结构化输出及错误   --help 帮助   --version 版本

rsnote demo.rsn --track 1 --end 2
rsnote propose demo.rsn --track 1 --end 2 --shift 1 --out take.rsnp
rsnote skill install --target claude
默认 Skill 目录为 ~/.agents/skills/rsnote。仅获取官方资源需要网络。
inspect --full 返回完整工程。edit、apply、import --into、undo、redo 可用 --in-place --revision 版本 替代 --out（保留一份备份）。
`;
const targets = ['agents', 'codex', 'claude', 'cursor'];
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
  'proposal',
  'loops',
  'mix',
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

function run(args) {
  const { positionals: p, values: v } = parse(args);
  if (!args.length || v.help || p[0] === 'help') return help;
  if (v.version) return v.json ? { version: manifest.version } : manifest.version;
  const cmd = p[0]?.toLowerCase().endsWith('.rsn')
    ? v.out || v['dry-run']
      ? 'propose'
      : 'inspect'
    : p.shift();
  if (Object.hasOwn(commands, cmd) && cmd !== 'doctor') return workflow(cmd, p, v);
  const allowed = { doctor: [], voices: [], skill: ['target'] };
  if (!Object.hasOwn(allowed, cmd) || p.length !== (cmd === 'skill' ? 1 : 0))
    throw Error('命令或参数数量错误，请运行 rsnote --help');
  for (const k of Object.keys(v))
    if (k !== 'json' && !allowed[cmd].includes(k)) throw Error('此命令不接受 --' + k);
  const skills = (target, action) => manageSkill({ 'SKILL.md': skill }, target, action);
  if (cmd === 'doctor')
    return {
      version: manifest.version,
      executable: process.execPath,
      voices: voices.length,
      skills: targets.map((t) => skills(t, 'status')),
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
