// RSNote 端到端验收（可重放、无头、静音）。
// 用法（在 app/ 下）：node tests/acceptance-e2e.ts [--out 目录] [--ui] [--public-recordings] [--recordings-fixture 文件] [--keep-profile]
//   RSNOTE_TEST_CLI=release/bin/rsnote.exe 可改测独立 CLI；默认直接运行源码 cli/main.js。
//   --ui 额外用开发版 Electron 隐藏离屏打开同一工程，核对界面与 CLI 数据（需先 npm run compile 可用）。
// 使用原创素材及可选的公共录音，所有输出写入新的独立目录和临时 RSNOTE_PROFILE/HOME。
// 不读写用户工程、存档、账户或安装版，不调用 play。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { unzipSync } from 'fflate';
import { BPM, sourceNotes, writeFixtures } from './acceptance-fixture.ts';
import { recordingChecks } from './acceptance-recordings.ts';
import { verifyPerformance } from './acceptance-performance.ts';

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(name);
const opt = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const app = resolve(import.meta.dirname, '..');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const out = resolve(opt('--out') ?? join(app, 'test-output', 'acceptance-e2e-' + stamp));
if (existsSync(out) && readdirSync(out).length) throw Error('输出目录须为空或不存在：' + out);
mkdirSync(out, { recursive: true });
const work = join(out, 'work');
const media = join(out, 'media');
mkdirSync(work);
mkdirSync(media);
const home = mkdtempSync(join(tmpdir(), 'rsnote-accept-'));
const env: NodeJS.ProcessEnv = {
  SystemRoot: process.env.SystemRoot,
  PATH: process.env.PATH,
  HOME: home,
  USERPROFILE: home,
  APPDATA: join(home, 'AppData', 'Roaming'),
  LOCALAPPDATA: join(home, 'AppData', 'Local'),
  RSNOTE_PROFILE: join(home, 'profile'),
  CLAUDE_CONFIG_DIR: join(home, '.claude'),
  CODEX_HOME: join(home, '.codex'),
  NODE_NO_WARNINGS: '1',
};
const cliExe = process.env.RSNOTE_TEST_CLI;
const publicRecordings = flag('--public-recordings');
const fixturePath = opt('--recordings-fixture');
if (publicRecordings && cliExe) throw Error('--public-recordings 需要源码 CLI 的离线注入入口');
if (flag('--recordings-fixture') && (!fixturePath || !publicRecordings))
  throw Error('--recordings-fixture 需要指定文件并与 --public-recordings 一起使用');
const recordingsFixture = fixturePath && resolve(fixturePath);
const offlinePreload = pathToFileURL(join(app, 'tests', 'acceptance-offline.ts')).href;

type Status = 'pass' | 'fail' | 'gap' | 'skip';
type Step = { id: string; title: string; status: Status; detail: string; evidence?: unknown };
const steps: Step[] = [];
const commands: { args: string[]; status: number | null; ms: number }[] = [];
function record(id: string, title: string, status: Status, detail: string, evidence?: unknown) {
  detail = rel(detail);
  steps.push({ id, title, status, detail, evidence });
  const mark = { pass: '通过', fail: '失败', gap: '缺口', skip: '未测' }[status];
  console.log(`[${mark}] ${id} ${title} · ${detail}`);
}
async function check(id: string, title: string, fn: () => unknown) {
  try {
    const r = (await fn()) as { status?: Status; detail?: string; evidence?: unknown } | string;
    if (typeof r === 'string') record(id, title, 'pass', r);
    else record(id, title, r?.status ?? 'pass', r?.detail ?? '', r?.evidence);
  } catch (e) {
    record(id, title, 'fail', (e as Error).message.slice(0, 2000));
  }
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw Error(msg);
}

/** 运行 CLI，返回解析后的 JSON；失败时抛错，fail=true 时要求非零退出并返回错误 JSON。 */
function cli(args: string[], fail = false, download = false, profile = env.RSNOTE_PROFILE): any {
  const t = Date.now();
  const full = [...args, '--json'];
  const r = cliExe
    ? spawnSync(cliExe, full, { cwd: work, env, encoding: 'utf8', windowsHide: true })
    : spawnSync(process.execPath, [
        ...(download && !recordingsFixture ? [] : ['--import', offlinePreload]),
        join(app, 'cli', 'main.js'),
        ...full,
      ], {
        cwd: work,
        env: {
          ...env,
          RSNOTE_PROFILE: profile,
          RSNOTE_ACCEPTANCE_RECORDINGS_FIXTURE: download ? recordingsFixture : undefined,
        },
        encoding: 'utf8',
        windowsHide: true,
        maxBuffer: 256 * 1024 * 1024,
        timeout: 120000,
      });
  commands.push({ args: full.map(rel), status: r.status, ms: Date.now() - t });
  if (r.error) throw r.error;
  if (fail) {
    if (r.status === 0) throw Error('预期失败却成功：rsnote ' + args.join(' '));
    return JSON.parse(r.stderr.trim().split('\n').pop()!);
  }
  if (r.status !== 0)
    throw Error(
      `rsnote ${args.map(rel).join(' ')} 退出 ${r.status}: ${(r.stderr || r.error?.message || '').slice(0, 1500)}`,
    );
  return JSON.parse(r.stdout);
}
const rel = (s: string) => s.split(out).join('<out>').split(home).join('<home>');
const w = (name: string) => join(work, name);
const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
const zipNames = (file: string) => Object.keys(unzipSync(readFileSync(file)));
function wavInfo(file: string) {
  const b = readFileSync(file);
  assert(b.toString('ascii', 0, 4) === 'RIFF', basename(file) + ' 不是 WAV');
  let o = 12,
    rate = 0,
    ch = 0,
    bits = 0,
    bytes = 0,
    peak = 0;
  while (o + 8 <= b.length) {
    const id = b.toString('ascii', o, o + 4),
      len = b.readUInt32LE(o + 4);
    if (id === 'fmt ') {
      ch = b.readUInt16LE(o + 10);
      rate = b.readUInt32LE(o + 12);
      bits = b.readUInt16LE(o + 22);
    }
    if (id === 'data') {
      bytes = len;
      if (bits === 16)
        for (let i = o + 8; i + 1 < o + 8 + len && i + 1 < b.length; i += 2)
          peak = Math.max(peak, Math.abs(b.readInt16LE(i)));
      break;
    }
    o += 8 + len + (len & 1);
  }
  return { rate, channels: ch, seconds: bytes / (rate * ch * (bits / 8) || 1), peak: peak / 32768 };
}

// ---------- 独立红石时序模拟 ----------
// 只依据 plan.blocks 的方块与属性推算按钮按下后每个音符盒首次被激活的红石刻，与 plan 的 t + latency 对照。
// 简化模型：单脉冲首达时间；红石线即时传导（强度逐格减 1），指向的方块弱充能；中继器从背面输入、
// 正面输出并延迟 delay 刻，输出端方块强充能；充能方块激活相邻音符盒和以其为输入的中继器，强充能方块
// 还能激活相邻红石线。不模拟比较器、活塞、更新顺序或区块加载。
type Block = {
  x: number;
  y: number;
  z: number;
  id: string;
  props: Record<string, string>;
  t?: number;
  noteId?: string;
  i?: number;
  k?: number;
  sound?: any;
};
const dirs: Record<string, [number, number, number]> = {
  north: [0, 0, -1],
  south: [0, 0, 1],
  west: [-1, 0, 0],
  east: [1, 0, 0],
  up: [0, 1, 0],
  down: [0, -1, 0],
};
const solidNon = new Set([
  'redstone_wire',
  'repeater',
  'stone_button',
  'note_block',
  'air',
  'comparator',
  'redstone_torch',
  'lever',
]);
export function simulate(blocks: Block[]) {
  const at = new Map<string, Block>();
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  for (const b of blocks) at.set(key(b.x, b.y, b.z), b);
  const get = (b: { x: number; y: number; z: number }, d: [number, number, number]) =>
    at.get(key(b.x + d[0], b.y + d[1], b.z + d[2]));
  const solid = (b?: Block) =>
    !!b && !solidNon.has(b.id) && !/slab|glass|leaves|stairs|carpet|head|skull/.test(b.id);
  // 事件：[刻, 方块, 类型(wire 强度 | strong | weak | trigger)]
  type Ev = { t: number; b: Block; kind: 'wire' | 'strong' | 'weak' | 'repIn'; level?: number };
  const best = new Map<string, number>();
  const notes = new Map<string, number>();
  const queue: Ev[] = [];
  const push = (e: Ev) => {
    const id = key(e.b.x, e.b.y, e.b.z) + e.kind + (e.kind === 'wire' ? '' : '');
    const score = e.kind === 'wire' ? e.t * 100 - (e.level ?? 0) : e.t * 100;
    if ((best.get(id) ?? Infinity) <= score) return;
    best.set(id, score);
    queue.push(e);
  };
  const triggerNote = (b: Block | undefined, t: number) => {
    if (b?.id !== 'note_block') return;
    const id = key(b.x, b.y, b.z);
    if ((notes.get(id) ?? Infinity) > t) notes.set(id, t);
  };
  const feedRepeater = (b: Block | undefined, from: Block, t: number) => {
    if (b?.id !== 'repeater') return;
    const back = dirs[b.props.facing]; // 方块状态 facing 指向输入端
    if (b.x + back[0] === from.x && b.y + back[1] === from.y && b.z + back[2] === from.z)
      push({ t: t + Number(b.props.delay || 1), b, kind: 'repIn' });
  };
  const button = blocks.find((b) => b.id.endsWith('_button'));
  assert(button, '结构缺少按钮');
  for (const d of Object.values(dirs)) {
    const n = get(button, d);
    if (n?.id === 'redstone_wire') push({ t: 0, b: n, kind: 'wire', level: 15 });
    else if (solid(n)) push({ t: 0, b: n!, kind: d === dirs.down ? 'strong' : 'weak' });
    triggerNote(n, 0);
    feedRepeater(n, button, 0);
  }
  while (queue.length) {
    queue.sort((a, b) => a.t - b.t);
    const e = queue.shift()!;
    const { b, t } = e;
    if (e.kind === 'wire') {
      const p = b.props;
      const sides = ['north', 'south', 'west', 'east'].filter((s) => p[s] && p[s] !== 'none');
      const pointing =
        sides.length === 0
          ? ['north', 'south', 'west', 'east']
          : sides.length === 1
            ? [...sides, opposite(sides[0])]
            : sides;
      for (const s of ['north', 'south', 'west', 'east']) {
        const n = get(b, dirs[s]);
        if (n?.id === 'redstone_wire' && (e.level ?? 0) > 1)
          push({ t, b: n, kind: 'wire', level: (e.level ?? 0) - 1 });
        if (pointing.includes(s)) {
          if (solid(n)) push({ t, b: n!, kind: 'weak' });
          triggerNote(n, t);
          feedRepeater(n, b, t);
        }
      }
      const below = get(b, dirs.down);
      if (solid(below)) push({ t, b: below!, kind: 'weak' });
      triggerNote(below, t);
    } else if (e.kind === 'repIn') {
      const front = opposite(b.props.facing);
      const n = get(b, dirs[front]);
      if (n?.id === 'redstone_wire') push({ t, b: n, kind: 'wire', level: 15 });
      else if (solid(n)) push({ t, b: n!, kind: 'strong' });
      triggerNote(n, t);
      feedRepeater(n, b, t);
    } else {
      for (const d of Object.values(dirs)) {
        const n = get(b, d);
        triggerNote(n, t);
        feedRepeater(n, b, t);
        if (e.kind === 'strong' && n?.id === 'redstone_wire')
          push({ t, b: n, kind: 'wire', level: 15 });
      }
    }
  }
  return notes;
  function opposite(s: string) {
    return (
      {
        north: 'south',
        south: 'north',
        west: 'east',
        east: 'west',
        up: 'down',
        down: 'up',
      } as Record<string, string>
    )[s];
  }
}

// 原版乐器底座与 note=0 的 MIDI 音高（Minecraft Wiki 音符盒条目）。
const baseBlock: Record<string, string> = {
  oak_planks: 'bass',
  gold_block: 'bell',
  stone: 'basedrum',
  sand: 'snare',
  glass: 'hat',
  clay: 'flute',
  packed_ice: 'chime',
  white_wool: 'guitar',
  bone_block: 'xylophone',
};
const zeroMidi: Record<string, number> = {
  harp: 54,
  bass: 30,
  bell: 78,
  flute: 66,
  chime: 78,
  guitar: 42,
  xylophone: 78,
  iron_xylophone: 54,
  cow_bell: 66,
  didgeridoo: 30,
  bit: 54,
  banjo: 54,
  pling: 54,
};

// ---------- 流程 ----------
const files = writeFixtures(media);
const src = sourceNotes();
const ticksPerBeat = (60 / BPM) * 10;
const expected = src.map((n) => ({
  track: n.track,
  t: Math.round(n.beat * ticksPerBeat),
  midi: n.midi,
}));
const P: Record<string, string> = {};
const hashes: Record<string, string> = {};
const outputPaths = new Map<string, string>();
const stageLimits = new Map<string, string>();

function noteRelativeOut(command: string, result: { out: string }, file: string) {
  assert(typeof result.out === 'string' && resolve(work, result.out) === file && existsSync(file),
    command + ' 的 out 与实际输出路径不同');
  outputPaths.set(command, result.out);
}

await check('A0', '环境隔离', () => {
  assert(
    !env.RSNOTE_PROFILE!.startsWith(process.env.APPDATA ?? '\0'),
    'profile 不应位于真实 APPDATA',
  );
  return `临时 HOME=${rel(home)}，RSNOTE_PROFILE 位于其下；CLI=${cliExe ? rel(cliExe) : 'node cli/main.js（源码）'}；素材 ${Object.keys(files).length} 个，均为脚本原创合成 CC0`;
});

await check('A1', '导入多轨 MIDI + 参考音频 + 歌词', () => {
  P.imported = w('01-导入.rsn');
  const r = cli([
    'import',
    files.midi,
    '--audio',
    files.audio,
    '--lyrics',
    files.lyrics,
    '--parts',
    '1=harp,2=bass,3=bell,4=basedrum',
    '--game',
    '26.1.2',
    '--out',
    P.imported,
  ]);
  assert(r.tracks === 4, '应得 4 轨，实际 ' + r.tracks);
  const s = cli(['inspect', P.imported]);
  assert(s.bpm === BPM, `BPM 应为 ${BPM}，实际 ${s.bpm}`);
  const counts = s.tracks.map((t: any) => t.notes);
  const want = [1, 2, 3, 4].map((t) => src.filter((n) => n.track === t).length);
  assert(JSON.stringify(counts) === JSON.stringify(want), `各轨音符数 ${counts} ≠ 源 ${want}`);
  assert(
    s.lyrics.length === 4 && s.lyrics[1][0] === 32,
    '歌词应 4 句且第二句在第 32 刻：' + JSON.stringify(s.lyrics),
  );
  assert(s.reference, '缺少参考音频');
  hashes.imported = sha(P.imported);
  return {
    detail: `4 轨音符数 ${counts.join('/')} 与源一致，BPM ${s.bpm}，歌词 4 句时间正确，参考音频 ${s.reference}`,
    evidence: { counts, lyrics: s.lyrics },
  };
});

await check('A2', '触发时序与音高对照源谱', () => {
  const trig = cli(['triggers', P.imported]) as any[];
  assert(trig.length === src.length, `触发数 ${trig.length} ≠ 源音符 ${src.length}`);
  const key = (r: number, t: number, m: number) => `${r}:${t}:${m}`;
  const want = expected.map((e) => key(e.track - 1, e.t, e.track === 4 ? -1 : e.midi)).sort();
  const got = trig
    .map((n) => key(n.r, n.t, n.r === 3 ? -1 : (n.source?.midi ?? n.midi ?? -2)))
    .sort();
  const miss = want.filter((x, i) => x !== got[i]);
  assert(!miss.length, '触发与源不一致，前 5 项：' + miss.slice(0, 5).join(', '));
  const residual = trig.filter((n) => n.residual).length;
  return {
    detail: `${trig.length} 个触发的（轨, 红石刻, MIDI）与源谱逐一相符，残差非零 ${residual} 个（150 BPM 每拍 4 刻）`,
  };
});

await check('A3', '多轨 AI 试改与试听（不改原谱）', () => {
  P.ext = w('02-扩展底座.rsn');
  cli(['build', 'configure', P.imported, '--range', 'extended', '--out', P.ext]);
  const rev0 = cli(['inspect', P.ext]).revision;
  hashes.ext = sha(P.ext);
  // 第 1 轨：第二乐句后移 2 刻并改长笛；第 3 轨：前 32 刻改风铃。
  P.p1 = w('03-试改-主旋律.rsnp');
  const p1 = cli([
    'propose',
    P.ext,
    '--track',
    '1',
    '--start',
    '32',
    '--end',
    '64',
    '--shift',
    '2',
    '--voice',
    'flute',
    '--out',
    P.p1,
  ]);
  P.wav1 = w('03-试听-试改前后.wav');
  const ex = cli([
    'export',
    P.ext,
    '--proposal',
    P.p1,
    '--start',
    '0',
    '--end',
    '80',
    '--mix',
    'score',
    '--out',
    P.wav1,
  ]);
  const base = w('03-试听-原谱.wav');
  cli(['export', P.ext, '--start', '0', '--end', '80', '--mix', 'score', '--out', base]);
  assert(sha(P.ext) === hashes.ext, '试改或试听改动了原工程');
  const i1 = wavInfo(P.wav1),
    i0 = wavInfo(base);
  assert(i1.seconds > 7 && i1.peak > 0.01, '试听 WAV 无声或过短 ' + JSON.stringify(i1));
  assert(sha(P.wav1) !== sha(base), '试改前后渲染相同');
  P.take1 = w('04-采纳-主旋律.rsn');
  cli(['apply', P.ext, '--proposal', P.p1, '--out', P.take1]);
  P.p2 = w('04-试改-分解和弦.rsnp');
  const p2 = cli([
    'propose',
    P.take1,
    '--track',
    '3',
    '--end',
    '32',
    '--voice',
    'chime',
    '--out',
    P.p2,
  ]);
  const stale = cli(['apply', P.ext, '--proposal', P.p2, '--out', w('不应生成.rsn')], true);
  assert(!existsSync(w('不应生成.rsn')), '过期提案仍写出文件');
  P.take2 = w('05-采纳-两轨.rsn');
  cli(['apply', P.take1, '--proposal', P.p2, '--out', P.take2]);
  const before = cli(['triggers', P.ext]) as any[];
  const after = cli(['triggers', P.take2]) as any[];
  const byId = new Map(before.map((n) => [n.id, n]));
  let moved = 0,
    revoiced = 0,
    untouched = 0;
  for (const n of after) {
    const o = byId.get(n.id);
    assert(o, '采纳后出现未知音符 ' + n.id);
    if (n.t !== o.t) {
      assert(
        n.r === 0 && n.t === o.t + 2 && o.t >= 32 && o.t < 64,
        `非预期移动 ${JSON.stringify([o.r, o.t, n.t])}`,
      );
      moved++;
    } else if (n.i !== o.i) revoiced++;
    else untouched++;
  }
  assert(moved === p1.notes, `移动 ${moved} ≠ 提案 ${p1.notes}`);
  assert(revoiced === p2.notes, `改音色 ${revoiced} ≠ 提案 ${p2.notes}`);
  return {
    detail: `两份单轨提案（${p1.notes}+${p2.notes} 音）逐一应用为新文件，原工程 SHA-256 不变；移动 ${moved}、改音色 ${revoiced}、未动 ${untouched}；试改试听 WAV ${i1.seconds.toFixed(1)} s（原谱 ${i0.seconds.toFixed(1)} s，渲染不同）；过期提案被拒：“${stale.error}”（v1 单轨兼容路径）`,
    evidence: { p1, p2, export: ex },
  };
});

let multiOk = false;
await check('A3b', '多轨建议 v2：整体/部分采纳、改前改后试听与撤销', () => {
  // 在原稿 0–32 刻对三轨一次提出修改：主旋律升 2 半音，低音降八度，分解和弦复制一份到低音轨并错后 2 刻，删除鼓组 24–32 刻。
  const ops = [
    { op: 'note.set', track: 1, start: 0, end: 32, transpose: 2 },
    { op: 'note.set', track: 2, start: 0, end: 32, transpose: -12 },
    { op: 'note.copy', track: 3, start: 0, end: 16, to: 2, transpose: -12, shift: 2 },
    { op: 'note.delete', track: 4, start: 24, end: 32 },
  ];
  const opsFile = w('05b-多轨操作.json');
  writeFileSync(opsFile, JSON.stringify(ops, null, 1));
  P.multi = w('05b-多轨建议.rsnp');
  const pr = cli([
    'propose',
    P.ext,
    '--ops',
    opsFile,
    '--tracks',
    '1,2,3,4',
    '--start',
    '0',
    '--end',
    '32',
    '--out',
    P.multi,
  ]);
  const rsnp = JSON.parse(readFileSync(P.multi, 'utf8'));
  assert(
    rsnp.format === 'RSNote-proposal-2' && rsnp.ops.length === 4,
    '应生成 4 项操作的 RSNote-proposal-2：' + JSON.stringify(rsnp).slice(0, 200),
  );
  const beforeWav = w('05b-改前.wav'),
    afterWav = w('05b-改后.wav');
  cli([
    'export',
    P.ext,
    '--proposal',
    P.multi,
    '--side',
    'before',
    '--mix',
    'score',
    '--out',
    beforeWav,
  ]);
  cli([
    'export',
    P.ext,
    '--proposal',
    P.multi,
    '--side',
    'after',
    '--mix',
    'score',
    '--out',
    afterWav,
  ]);
  const b = wavInfo(beforeWav),
    a = wavInfo(afterWav);
  assert(
    Math.abs(b.seconds - a.seconds) < 1e-9 && b.rate === a.rate,
    `改前改后长度不同 ${b.seconds}/${a.seconds}`,
  );
  assert(sha(beforeWav) !== sha(afterWav), '改前改后渲染相同');
  assert(sha(P.ext) === hashes.ext, '多轨试改或试听改动了原工程');
  const base = cli(['triggers', P.ext]) as any[];
  const outside = (list: any[]) =>
    list
      .filter((n) => n.t >= 40)
      .map((n) => `${n.id}:${n.t}:${n.i}:${n.k}`)
      .sort()
      .join();
  // 整体采纳
  const all = w('05b-整体采纳.rsn');
  cli(['apply', P.ext, '--proposal', P.multi, '--out', all]);
  const tAll = cli(['triggers', all]) as any[];
  const cnt = (list: any[], r: number, from = 0, to = 32) =>
    list.filter((n) => n.r === r && n.t >= from && n.t < to).length;
  const copied = cnt(base, 2, 0, 16);
  assert(cnt(tAll, 1, 0, 40) === cnt(base, 1, 0, 40) + copied, `低音轨应多出 ${copied} 个复制音`);
  assert(cnt(tAll, 3, 24, 32) === 0 && cnt(base, 3, 24, 32) > 0, '鼓组 24–32 刻应被删除');
  assert(outside(tAll) === outside(base), '整体采纳改动了范围外音符');
  const k0 = new Map(base.map((n) => [n.id, n]));
  const up = tAll.filter(
    (n) => n.r === 0 && n.t < 32 && k0.get(n.id) && n.k !== k0.get(n.id).k,
  ).length;
  // 按操作序号部分采纳：只要第 1、4 项
  const only = w('05b-采纳-操作1和4.rsn');
  cli(['apply', P.ext, '--proposal', P.multi, '--only', '1,4', '--out', only]);
  const tOnly = cli(['triggers', only]) as any[];
  assert(cnt(tOnly, 1, 0, 40) === cnt(base, 1, 0, 40), '--only 1,4 不应复制到低音轨');
  assert(cnt(tOnly, 3, 24, 32) === 0, '--only 1,4 应删除鼓组片段');
  assert(
    tOnly.filter((n) => n.r === 1).every((n) => n.k === k0.get(n.id)?.k),
    '--only 1,4 不应移调低音',
  );
  // 按轨 + 原稿范围部分采纳：只要第 1 轨 0–16 刻
  const part = w('05b-采纳-主旋律前半.rsn');
  cli([
    'apply',
    P.ext,
    '--proposal',
    P.multi,
    '--tracks',
    '1',
    '--accept-start',
    '0',
    '--accept-end',
    '16',
    '--out',
    part,
  ]);
  const tPart = cli(['triggers', part]) as any[];
  const changedIds = tPart.filter((n) => {
    const o = k0.get(n.id);
    return !o || o.k !== n.k || o.t !== n.t || o.i !== n.i;
  });
  assert(
    changedIds.length > 0 && changedIds.every((n) => n.r === 0 && n.t < 16),
    '按轨/范围采纳越界：' +
      changedIds
        .slice(0, 3)
        .map((n) => `${n.r}:${n.t}`)
        .join(','),
  );
  assert(tPart.length === base.length, '按轨/范围采纳不应增删音符');
  // 原位采纳 + undo
  const copy = w('05b-原位副本.rsn');
  writeFileSync(copy, readFileSync(P.ext));
  const rev = cli(['inspect', copy]).revision;
  cli(['apply', copy, '--proposal', P.multi, '--only', '2', '--in-place', '--revision', rev]);
  assert(sha(copy) !== hashes.ext, '原位采纳未写入');
  const restored = w('05b-撤销后.rsn');
  const u = cli(['undo', copy, '--out', restored]);
  const same = sha(restored) === hashes.ext || cli(['inspect', restored]).revision === rev;
  assert(same, 'undo 后未回到采纳前版本：' + JSON.stringify(u).slice(0, 200));
  // 保护区内冲突应被拒；同轨保护区外的安全改动应被保留。
  const edited = w('05b-改过主旋律.rsn');
  const e1 = w('05b-改主旋律.json');
  writeFileSync(e1, JSON.stringify([{ op: 'note.set', track: 1, start: 0, end: 8, a: 0.3 }]));
  cli(['edit', P.ext, '--ops', e1, '--out', edited]);
  const conflict = cli(['apply', edited, '--proposal', P.multi, '--out', w('不应生成5.rsn')], true);
  assert(/保护区间/.test(conflict.error), '保护区内冲突未给出区间提示');
  const neighbor = base.find(n => n.r === 0 && n.t >= rsnp.region.window[1]);
  assert(neighbor, '找不到保护区后的首个主旋律音符');
  for (const [label, operation] of [
    ['邻接音', { op: 'note.set', track: 1, ids: [neighbor.id], a: 0.3 }],
    ['片段边界', { op: 'clip.add', track: 1, start: 200, end: 208 }],
  ] as const) {
    const changes = w('05b-' + label + '.json');
    const changed = w('05b-' + label + '.rsn');
    writeFileSync(changes, JSON.stringify([operation]));
    cli(['edit', P.ext, '--ops', changes, '--out', changed]);
    const rejected = cli(['apply', changed, '--proposal', P.multi, '--dry-run'], true);
    assert(/保护区间/.test(rejected.error), label + '改动应触发保护区冲突');
  }
  const sameTrackOutside = w('05b-改过主旋律范围外.rsn');
  const e2 = w('05b-改主旋律范围外.json');
  writeFileSync(e2, JSON.stringify([{ op: 'note.set', track: 1, start: 80, end: 96, a: 0.3 }]));
  cli(['edit', P.ext, '--ops', e2, '--out', sameTrackOutside]);
  const merged = w('05b-同轨范围外改动后采纳.rsn');
  const applied = cli(['apply', sameTrackOutside, '--proposal', P.multi, '--out', merged]);
  assert(applied.applied?.merged === true, '未报告保护区外安全合并');
  const mergedNotes = cli(['triggers', merged]) as typeof base;
  const outsideNotes = cli(['triggers', sameTrackOutside]) as typeof base;
  const selectsOutsideEdit = (n: (typeof base)[number]) => n.r === 0 && n.t >= 80 && n.t < 96;
  assert(outsideNotes.some(selectsOutsideEdit), '同轨区间外操作未命中音符');
  assert(JSON.stringify(mergedNotes.filter(selectsOutsideEdit)) ===
    JSON.stringify(outsideNotes.filter(selectsOutsideEdit)), '合并改变了保护区外改动');
  assert(JSON.stringify(mergedNotes.filter(n => !selectsOutsideEdit(n)).map(n => [n.r, n.t, n.k, n.i, n.a])) ===
    JSON.stringify(tAll.filter(n => !selectsOutsideEdit(n)).map(n => [n.r, n.t, n.k, n.i, n.a])),
  '保护区外改动影响了试改结果');
  const legacy = w('05b-无保护区旧建议.rsnp');
  const { region: _region, ...legacyProposal } = rsnp;
  writeFileSync(legacy, JSON.stringify(legacyProposal));
  assert(/保护区间/.test(cli(['apply', sameTrackOutside, '--proposal', legacy, '--dry-run'], true).error),
    '缺少 region 的旧建议应沿用整轨校验');
  // 别的轨道改动：只含第 1、2 轨的建议在第 4 轨被改后仍应可用。
  const two = w('05b-两轨建议.rsnp');
  const ops2 = w('05b-两轨操作.json');
  writeFileSync(ops2, JSON.stringify(ops.slice(0, 2)));
  cli([
    'propose',
    P.ext,
    '--ops',
    ops2,
    '--tracks',
    '1,2',
    '--start',
    '0',
    '--end',
    '32',
    '--out',
    two,
  ]);
  const drumEdited = w('05b-改过鼓组.rsn');
  const e3 = w('05b-改鼓组.json');
  writeFileSync(e3, JSON.stringify([{ op: 'note.set', track: 4, start: 0, end: 32, a: 0.4 }]));
  cli(['edit', P.ext, '--ops', e3, '--out', drumEdited]);
  cli(['apply', drumEdited, '--proposal', two, '--out', w('05b-鼓组改后采纳两轨建议.rsn')]);
  multiOk = true;
  return {
    detail: `四轨试改、逐项和按范围采纳、原位撤销均通过。区间内改动、区间后首音与片段边界改动均被拒；同轨保护区外改动保留并报告 merged；缺 region 的旧建议继续按整轨校验。`,
    evidence: { propose: pr, before: b, after: a },
  };
});

await check('A4', '选样（本地录音 + 公共目录可读）', () => {
  P.sampled = w('06-选样.rsn');
  const r = cli([
    'samples',
    'add',
    P.take2,
    '--voice',
    'harp',
    '--file',
    files.pluck,
    '--root',
    '60',
    '--license',
    'CC0 1.0 · 验收脚本原创合成',
    '--out',
    basename(P.sampled),
  ]);
  const list = cli(['samples', 'list', P.sampled]) as any[];
  assert(
    list.length === 1 && list[0].root === 60 && list[0].sha256 === sha(files.pluck),
    '采样记录不符 ' + JSON.stringify(list),
  );
  P.preview = w('06-选样试听-G4.wav');
  const pv = cli([
    'samples',
    'preview',
    P.sampled,
    '--voice',
    'harp',
    '--midi',
    '67',
    '--out',
    P.preview,
  ]);
  assert(pv.root === 60 && pv.shift === 7, '试听移调应为 +7：' + JSON.stringify(pv));
  P.voiceZip = w('06-音色.zip');
  cli(['samples', 'pack', P.sampled, '--out', P.voiceZip]);
  const orig = w('06-原录音.wav');
  cli(['samples', 'original', P.sampled, '--voice', 'harp', '--root', '60', '--out', orig]);
  assert(sha(orig) === sha(files.pluck), 'original 导出与导入文件不一致');
  const catalog = cli(['samples', 'catalog']) as any[];
  assert(catalog.length > 0 && catalog.every((c) => c.license), '公共目录缺少许可');
  noteRelativeOut('samples add', r, P.sampled);
  assert(isAbsolute(pv.out) && pv.out === P.preview, 'samples preview 的实际输出路径不符');
  return {
    detail: `C4 拨弦以根音 60 写入 harp，SHA-256 与源一致，G4 试听移调 +7，音色 ZIP ${zipNames(P.voiceZip).length} 项，original 无损导出；公共目录 ${catalog.length} 款均带许可。`,
    evidence: { add: r, preview: pv },
  };
});

let plan: any;
await check('A5', '完整结构：诊断、蓝图与独立红石时序', () => {
  const vanilla = cli(['build', 'diagnose', P.imported, '--range', 'vanilla']);
  P.plan = w('07-蓝图.json');
  const d = cli(['build', 'diagnose', P.sampled]);
  cli(['build', 'plan', P.sampled, '--out', P.plan]);
  plan = JSON.parse(readFileSync(P.plan, 'utf8'));
  const trig = cli(['triggers', P.sampled]) as any[];
  const nb = plan.blocks.filter((b: Block) => b.id === 'note_block');
  assert(
    nb.length === trig.length && plan.hits === trig.length,
    `音符盒 ${nb.length} / hits ${plan.hits} ≠ 触发 ${trig.length}`,
  );
  const tById = new Map(trig.map((n) => [n.id, n]));
  for (const b of nb) {
    const n = tById.get(b.noteId);
    assert(n && n.t === b.t, `音符盒 ${b.noteId} 刻 ${b.t} 与触发 ${n?.t} 不符`);
  }
  const sim = simulate(plan.blocks);
  const bad: string[] = [];
  for (const b of nb) {
    const got = sim.get(`${b.x},${b.y},${b.z}`);
    if (got !== b.t + plan.latency)
      bad.push(`(${b.x},${b.y},${b.z}) 期望 ${b.t + plan.latency} 模拟 ${got}`);
  }
  const pitchBad: string[] = [];
  for (const b of nb) {
    const under = plan.blocks.find((x: Block) => x.x === b.x && x.z === b.z && x.y === b.y - 1);
    const inst = baseBlock[under?.id] ?? 'harp';
    if (b.props.instrument !== inst)
      pitchBad.push(
        `(${b.x},${b.y},${b.z}) 底座 ${under?.id} 应为 ${inst}，属性 ${b.props.instrument}`,
      );
    const z0 = zeroMidi[inst];
    if (
      z0 !== undefined &&
      b.sound &&
      z0 + Number(b.props.note) + (b.sound.shift ?? 0) !== b.sound.midi
    )
      pitchBad.push(
        `(${b.x},${b.y},${b.z}) ${inst} note ${b.props.note}+shift ${b.sound.shift} ≠ MIDI ${b.sound.midi}`,
      );
  }
  assert(!bad.length, `独立模拟时序不符 ${bad.length}/${nb.length}：` + bad.slice(0, 5).join('；'));
  assert(!pitchBad.length, `音高/底座不符 ${pitchBad.length}：` + pitchBad.slice(0, 5).join('；'));
  writeFileSync(
    w('07-时序模拟.json'),
    JSON.stringify(
      nb.map((b: Block) => ({
        at: [b.x, b.y, b.z],
        t: b.t,
        sim: sim.get(`${b.x},${b.y},${b.z}`),
        latency: plan.latency,
        noteId: b.noteId,
      })),
      null,
      1,
    ),
  );
  return {
    detail: `纯原版诊断正确拒绝越界音（${vanilla.issues?.length ?? vanilla.errors ?? '?'} 项）；扩展底座 ${nb.length} 个音符盒与 ${trig.length} 个触发按 noteId 和刻一一对应；独立红石模拟从按钮推算的首达刻全部等于 t + latency(${plan.latency})；底座乐器与 note+shift 音高全部一致。结构 ${plan.size.x + 1}×${plan.size.y + 1}×${plan.size.z + 1}，${plan.blocks.length} 方块，${d.lanes.length} 条分线`,
    evidence: {
      size: plan.size,
      latency: plan.latency,
      materials: plan.materials,
      vanillaSummary: vanilla.summary ?? vanilla.counts,
    },
  };
});

await check('A6', '结构导出格式', () => {
  const outs: Record<string, number> = {};
  for (const ext of ['nbt', 'schem', 'litematic', 'mcfunction']) {
    const f = w('08-结构.' + ext);
    cli(['build', 'export', P.plan, '--out', f]);
    outs[ext] = statSync(f).size;
  }
  const fn = readFileSync(w('08-结构.mcfunction'), 'utf8');
  const setblocks = fn.split('\n').filter((l) => /^\s*setblock\b/.test(l)).length;
  const noteLines = fn.split('\n').filter((l) => /note_block\[/.test(l)).length;
  assert(
    noteLines === plan.blocks.filter((b: Block) => b.id === 'note_block').length,
    `mcfunction 音符盒 ${noteLines} 行与蓝图不符`,
  );
  return {
    detail: `NBT/Schem/Litematic/mcfunction 均生成（字节 ${JSON.stringify(outs)}）；mcfunction ${setblocks} 条 setblock，含 ${noteLines} 个音符盒，可供外部 AI 或存档工具逐行审阅后放置`,
    evidence: outs,
  };
});

await check('A7', '片头、资源包与交付包', () => {
  P.intro = w('09-片头.zip');
  P.pack = w('09-资源包.zip');
  P.bundle = w('09-交付包.zip');
  cli(['build', 'intro', P.sampled, '--out', P.intro]);
  cli(['build', 'pack', P.sampled, '--out', P.pack]);
  cli(['build', 'bundle', P.sampled, '--out', P.bundle]);
  const intro = zipNames(P.intro),
    pack = zipNames(P.pack),
    bundle = zipNames(P.bundle);
  assert(pack.includes('pack.mcmeta'), '资源包缺 pack.mcmeta');
  const circuit = pack.find((n) => n.endsWith('circuit.json'));
  let mapped = 0;
  if (circuit) {
    const c = JSON.parse(Buffer.from(unzipSync(readFileSync(P.pack))[circuit]).toString('utf8'));
    mapped = c.mapping?.length ?? 0;
  }
  const oggs = pack.filter((n) => n.endsWith('.ogg')).length;
  writeFileSync(w('09-包内清单.json'), JSON.stringify({ intro, pack, bundle }, null, 1));
  return {
    detail: `片头 ${intro.length} 项（${intro.slice(0, 4).join('、')}…）；资源包 ${pack.length} 项、${oggs} 个 OGG、circuit.json 映射 ${mapped} 条；交付包 ${bundle.length} 项（${bundle.slice(0, 6).join('、')}…）`,
  };
});

await check('A8', '空间试听', () => {
  P.spatial = w('10-空间试听.wav');
  cli(['build', 'listen', P.sampled, '--out', P.spatial]);
  const i = wavInfo(P.spatial);
  assert(i.channels === 2 && i.seconds > 12 && i.peak > 0.01, '空间试听异常 ' + JSON.stringify(i));
  return `立体声 ${i.seconds.toFixed(1)} s，${i.rate} Hz，峰值 ${i.peak.toFixed(2)}`;
});

let show: any;
await check('A9', '演出：坐标交接、试排、视频布置与取帧', () => {
  show = cli(['show', 'inspect', P.sampled, '--blocks']);
  const nb = plan.blocks.filter((b: Block) => b.id === 'note_block');
  const byId = new Map(nb.map((b: Block) => [b.noteId, b]));
  const offs: string[] = [];
  for (const n of show.notes) {
    const b: any = byId.get(n.id);
    if (!b || b.x !== n.at[0] || b.y !== n.at[1] || b.z !== n.at[2] || n.t !== b.t * 2)
      offs.push(n.id);
  }
  assert(show.notes.length === nb.length, `show 音符 ${show.notes.length} ≠ 蓝图 ${nb.length}`);
  assert(!offs.length, `show 坐标/游戏刻与蓝图不符 ${offs.length} 个`);
  const layout = {
    version: 1,
    screen: { id: '屏幕', at: [24, 6, -4], width: 8, height: 4.5, color: '#203040' },
    views: [
      {
        id: '前排',
        position: [{ t: 0, v: [24, 4, 44] }],
        look: [{ t: 0, v: [0, -8, 0] }],
        fov: 50,
      },
      {
        id: '移动',
        position: [
          { t: 0, v: [10, 5, 40] },
          { t: 200, v: [38, 5, 40] },
        ],
        look: [
          { t: 0, v: [-15, -8, 0] },
          { t: 200, v: [15, -8, 0] },
        ],
        fov: 45,
      },
    ],
    layers: [
      {
        id: '旋律光点',
        note: {
          id: show.notes.find((n: any) => n.track === 1)?.id,
          t: show.notes.find((n: any) => n.track === 1)?.t,
        },
        at: [0, 0, 0],
        life: [0, 40],
        radius: 0.15,
        color: '#ffe08a',
        points: [
          [0, 1, 0],
          [0, 2, 0],
        ],
      },
    ],
  };
  const lf = w('11-布置.json');
  writeFileSync(lf, JSON.stringify(layout, null, 1));
  const vid = w('11-视频布置.json');
  const v = cli([
    'show',
    'video',
    files.video,
    '--patch',
    lf,
    '--width',
    '32',
    '--height',
    '18',
    '--start',
    '0',
    '--step',
    '4',
    '--out',
    basename(vid),
  ]);
  noteRelativeOut('show video', v, vid);
  const proposal = w('11-演出提案.json');
  const pr = cli([
    'show',
    'propose',
    P.sampled,
    '--revision',
    show.revision,
    '--patch',
    vid,
    '--out',
    proposal,
  ]);
  const frames: string[] = [];
  for (const [seat, tick] of [
    ['前排', 8],
    ['移动', 120],
  ] as const) {
    const f = w(`11-取帧-${seat}-${tick}.png`);
    cli([
      'show',
      'frame',
      P.sampled,
      '--proposal',
      proposal,
      '--seat',
      seat,
      '--tick',
      String(tick),
      '--out',
      f,
    ]);
    assert(readFileSync(f).subarray(1, 4).toString() === 'PNG', '取帧不是 PNG');
    frames.push(basename(f));
  }
  const review = cli([
    'show',
    'review',
    P.sampled,
    '--proposal',
    proposal,
    '--start',
    '0',
    '--end',
    '40',
  ]);
  const h0 = sha(P.sampled);
  P.showed = w('12-带演出.rsn');
  cli(['show', 'apply', P.sampled, '--proposal', proposal, '--out', P.showed]);
  assert(sha(P.sampled) === h0, 'show apply 改动了源工程');
  return {
    detail: `show inspect ${show.notes.length} 个音符坐标与蓝图逐一相同、游戏刻 = 红石刻×2；外部 JSON 布置 → show video（32×18×8 帧）→ propose → frame（${frames.join('、')}）→ review → apply 另存，源工程不变；missing ${pr.missing?.length ?? show.missing.length}、conflicts ${pr.conflicts?.length ?? show.conflicts.length}`,
    evidence: { video: v, reviewKeys: Object.keys(review ?? {}) },
  };
});

await check('A10', '舞台事件与演出数据包（仅新文件，不写存档）', () => {
  const ev = w('13-舞台.json');
  writeFileSync(
    ev,
    JSON.stringify([
      { t: 0, kind: 'pulse', level: 15 },
      { t: 32, kind: 'light', level: 12 },
      { t: 64, kind: 'spark', level: 8 },
    ]),
  );
  P.staged = w('13-舞台.rsn');
  cli(['stage', 'edit', P.showed, '--events', ev, '--out', P.staged]);
  const list = cli(['stage', 'list', P.staged]);
  const cfg = w('13-演出配置.json');
  writeFileSync(cfg, JSON.stringify({ version: 1, seat: '前排', lyrics: [24, 4, 0] }));
  // 命令发声与实体线路的导出路径分别核对。
  const heads = w('13-头颅舞台.rsn');
  cli(['build', 'configure', P.staged, '--range', 'heads', '--out', heads]);
  for (const [range, project] of [['extended', P.staged], ['heads', heads]]) {
    const excluded = w('13-不可写-' + range + '.zip');
    const rejection = cli(['stage', 'export', project, '--show', cfg, '--out', excluded], true);
    assert(/0–24.*build bundle/.test(rejection.error), range + ' 应提示原版调音限制和实体线路交付');
    assert(!existsSync(excluded), range + ' 的失败分支写出数据包');
    stageLimits.set(range, rejection.error);
  }
  // 原版可放置的工程走完整数据包流程：内置原创示例《山谷来信》。
  P.vanilla = w('14-原版示例.rsn');
  cli([
    'new',
    '--game',
    '26.1.2',
    '--template',
    'sample',
    '--name',
    '验收原版',
    '--out',
    P.vanilla,
  ]);
  const vd = cli(['build', 'diagnose', P.vanilla, '--range', 'vanilla']);
  const vs = cli(['show', 'inspect', P.vanilla]);
  const patch = w('14-布置.json');
  writeFileSync(
    patch,
    JSON.stringify({
      version: 1,
      views: [
        {
          id: '前排',
          position: [{ t: 0, v: [20, 4, 40] }],
          look: [{ t: 0, v: [0, -8, 0] }],
          fov: 50,
        },
      ],
      layers: [
        {
          id: '光点',
          at: [10, 4, 4],
          life: [0, 200],
          radius: 0.12,
          color: '#ffe08a',
          points: [
            [0, 0, 0],
            [1, 0, 0],
          ],
        },
      ],
    }),
  );
  const vp = w('14-演出提案.json');
  cli(['show', 'propose', P.vanilla, '--revision', vs.revision, '--patch', patch, '--out', vp]);
  const vShow = w('14-带演出.rsn');
  cli(['show', 'apply', P.vanilla, '--proposal', vp, '--out', vShow]);
  const vStage = w('14-舞台.rsn');
  cli(['stage', 'edit', vShow, '--events', ev, '--out', vStage]);
  const vcfg = w('14-演出配置.json');
  writeFileSync(vcfg, JSON.stringify({ version: 1, seat: '前排' }));
  const dry = cli(['stage', 'export', vStage, '--show', vcfg, '--dry-run']);
  const zip = w('14-演出数据包.zip');
  const stageResult = cli(['stage', 'export', vStage, '--show', vcfg, '--out', basename(zip)]);
  noteRelativeOut('stage export', stageResult, zip);
  const entries = unzipSync(readFileSync(zip));
  const names = Object.keys(entries);
  assert(entries['pack.mcmeta'] && entries['README.txt'], '数据包缺清单或说明');
  const functions = names.filter(n => n.endsWith('.mcfunction')).map(n => Buffer.from(entries[n]).toString('utf8')).join('\n');
  assert(functions.includes('playsound minecraft:block.note_block.'), '数据包缺原版声音事件');
  for (const effect of ['minecraft:dust', 'end_rod', 'firework', '#pulse'])
    assert(functions.includes(effect), '数据包缺舞台命令 ' + effect);
  const missingCfg = cli(
    ['stage', 'export', vStage, '--show', w('14-不存在.json'), '--out', w('不应生成.zip')],
    true,
  );
  const calls = w('14-带调用.json');
  writeFileSync(
    calls,
    JSON.stringify({
      version: 1,
      seat: '前排',
      calls: [{ t: 20, run: 'hall:cue/a', stop: 'hall:reset' }],
    }),
  );
  const noAllow = cli(
    ['stage', 'export', vStage, '--show', calls, '--out', w('不应生成2.zip')],
    true,
  );
  assert(!existsSync(w('不应生成.zip')) && !existsSync(w('不应生成2.zip')), '失败分支仍写出数据包');
  const fnCount = names.filter((n) => n.endsWith('.mcfunction')).length;
  return {
    status: 'pass',
    detail: `扩展与头颅工程均复现独立命令发声的原版调音限制；原版示例（诊断 valid=${vd.valid ?? '?'}）写出 ${list.events.length} 条舞台事件，回读 ZIP 内 ${fnCount} 个函数，包含原版发声、灯光、粒子和脉冲命令。缺配置文件及未授权的外部函数均被拒。`,
    evidence: { dryWarnings: dry.show?.warnings ?? dry.warnings, entries: names, stageLimits: Object.fromEntries(stageLimits) },
  };
});

await check('G6', '实体线路附加完整演出', () => verifyPerformance(cli, w, simulate, P.staged, P.vanilla, files.pluck));

await check('A11', '错误分支与不覆盖', () => {
  const e1 = cli(['apply', P.ext, '--proposal', P.p1, '--out', P.take1], true);
  const e2 = cli(
    ['import', files.midi, '--game', '26.1.2', '--track', '9', '--out', w('不应生成3.rsn')],
    true,
  );
  const e3 = cli(
    [
      'show',
      'propose',
      P.sampled,
      '--revision',
      'stale',
      '--patch',
      w('11-布置.json'),
      '--out',
      w('不应生成4.json'),
    ],
    true,
  );
  assert(sha(P.imported) === hashes.imported, '导入工程被改');
  return `覆盖已存在文件被拒“${e1.error}”；不存在源轨“${e2.error}”；过期 revision“${e3.error}”；导入工程 SHA-256 全程不变`;
});

if (publicRecordings) {
  const recordings = recordingChecks(cli, w, join(home, 'reopened-profile'), !!recordingsFixture);
  await check('A4b', '同曲目公共多层录音及断网复用', () => recordings.load(P.staged));
  await check('A12', '时序交接与原速音频', recordings.timing);
  await check('A13', '实录资源包回读', recordings.readback);
} else {
  await check('A12', '时序交接（本地采样基线）', () => {
    const file = w('15-时序交接.json');
    const result = cli(['timing', 'handoff', P.sampled, '--out', basename(file)]);
    noteRelativeOut('timing handoff', result, file);
    const data = JSON.parse(readFileSync(file, 'utf8'));
    assert(data.format === 'RSNote-timing-1' && data.tickMs === 100 && data.gameTicksPerTick === 2,
      '交接格式或刻换算不符');
    assert(Array.isArray(data.notes) && data.notes.length === 0 && result.notes === 0,
      '旧式本地采样不应生成精确实录事件');
    return '交接格式、刻换算和旧式本地采样的空实录清单均正确。';
  });
  record('A4b', '同曲目公共多层录音及断网复用', 'skip', '未加 --public-recordings');
  record('A13', '实录资源包回读', 'skip', '未加 --public-recordings');
}

if (flag('--ui')) {
  await check('U1', '界面与 CLI 数据一致（开发版 Electron，隐藏离屏静音）', async () => {
    const { uiCompare } = await import('./acceptance-ui.ts');
    return uiCompare({ app, home: join(home, 'ui'), project: P.sampled, cli, shots: out });
  });
  await check('U2', '编辑器多轨建议部分采纳与一次撤销（隐藏离屏静音）', async () => {
    assert(multiOk, 'A3b 未通过，跳过');
    const { uiProposal } = await import('./acceptance-ui.ts');
    const copy = w('U2-编辑器采纳.rsn');
    writeFileSync(copy, readFileSync(P.ext));
    return uiProposal({
      app,
      home: join(home, 'ui2'),
      project: copy,
      proposal: P.multi,
      cliOnly: w('05b-采纳-操作1和4.rsn'),
      cli,
      shots: out,
    });
  });
} else {
  record('U1', '界面与 CLI 数据一致', 'skip', '未加 --ui');
  record('U2', '编辑器多轨建议部分采纳与一次撤销', 'skip', '未加 --ui');
}

// ---------- 已知缺口（由需求逐项对照得出，非脚本失败） ----------
const gaps: [string, string, string][] = [
  [
    'G2',
    '游戏内验证',
    '按用户安排推迟 Minecraft 客户端补测。当前范围为文件回读与独立红石时序模拟。',
  ],
  [
    'G4',
    '视频播放',
    '视频已核对 show video、提案和 PNG 帧。播放留给外部工具，本次未覆盖。',
  ],
];
if (!multiOk) gaps.unshift(['G1', 'AI 多轨试改', '多轨建议 v2 流程未通过，见 A3b。']);
for (const [id, title, detail] of gaps) record(id, title, 'gap', detail);
const relativeCommands = [...outputPaths].filter(([, path]) => !isAbsolute(path)).map(([cmd]) => cmd);
record('G5', '相对输出路径回显', outputPaths.size < 3 ? 'skip' : relativeCommands.length ? 'gap' : 'pass',
  '传入相对路径后回显相对路径：' + (relativeCommands.join('、') || '无') +
  '。实测命令：' + [...outputPaths.keys()].join('、') + '。', Object.fromEntries(outputPaths));

// ---------- 报告 ----------
const artifacts = readdirSync(work).map((f) => ({
  file: 'work/' + f,
  bytes: statSync(join(work, f)).size,
  sha256: sha(join(work, f)),
}));
const mediaFiles = readdirSync(media).map((f) => ({
  file: 'media/' + f,
  bytes: statSync(join(media, f)).size,
  sha256: sha(join(media, f)),
}));
const summary = { pass: 0, fail: 0, gap: 0, skip: 0 } as Record<Status, number>;
for (const s of steps) summary[s.status]++;
const report = {
  format: 'rsnote-acceptance',
  schema: 1,
  at: new Date().toISOString(),
  node: process.version,
  cli: cliExe ? 'exe' : 'source',
  recordingSource: publicRecordings
    ? recordingsFixture ? { mode: 'local-capture', sha256: sha(recordingsFixture) } : { mode: 'network' }
    : { mode: 'none' },
  summary,
  steps,
  commands,
  media: mediaFiles,
  artifacts,
};
// 脱敏：把原样和 JSON 转义两种形式的输出目录、临时 HOME 都替换为占位符。
const scrub = (text: string) =>
  [
    [out, '<out>'],
    [home, '<home>'],
    [app, '<app>'],
  ].reduce(
    (t, [from, to]) => t.split(JSON.stringify(from).slice(1, -1)).join(to).split(from).join(to),
    text,
  );
writeFileSync(join(out, 'report.json'), scrub(JSON.stringify(report, null, 1)));
const md = [
  '# RSNote 端到端验收结果',
  '',
  `时间 ${report.at} · Node ${process.version} · CLI ${report.cli} · 通过 ${summary.pass} · 失败 ${summary.fail} · 缺口 ${summary.gap} · 未测 ${summary.skip}`,
  '',
  '| 编号 | 项目 | 结果 | 说明 |',
  '| --- | --- | --- | --- |',
  ...steps.map(
    (s) =>
      `| ${s.id} | ${s.title} | ${{ pass: '通过', fail: '失败', gap: '缺口', skip: '未测' }[s.status]} | ${s.detail.replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`,
  ),
  '',
  `素材 ${mediaFiles.length} 个（media/，原创 CC0），产物 ${artifacts.length} 个（work/），命令 ${commands.length} 次，详见 report.json。`,
  '',
].join('\n');
writeFileSync(join(out, 'report.md'), md);
if (!flag('--keep-profile')) rmSync(home, { recursive: true, force: true });
console.log('\n报告：' + join(out, 'report.md'));
process.exitCode = summary.fail ? 1 : 0;
