// Real Minecraft Java dedicated-server check for heads-mode delivery bundles.
// Runs the official server jar hidden (nogui, windowsHide, loopback only). No client,
// account, token, audio device or user game directory is touched.
//
//   node tests/minecraft-java/server-verify.ts --server-dir <dir> --jar <server.jar> --java <java.exe> --out <dir>
//
// This script never accepts the Minecraft EULA and never writes eula.txt. It only runs in a
// dedicated test directory the user prepared and agreed to themselves (--server-dir with an
// eula.txt containing eula=true). Without one it prints SKIP and exits 0 before writing any
// file or starting any process.
//
// Measures in the running game: structure placement, head block entity data, note block
// instrument state for three variants (generated heads / plain head / no head), the top of
// the collision box above each note block, and note block power edges in game ticks.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { inflateRawSync } from 'node:zlib';

const { values: arg } = parseArgs({
  options: {
    jar: { type: 'string' },
    java: { type: 'string' },
    out: { type: 'string' },
    project: { type: 'string' },
    'server-dir': { type: 'string' },
  },
});
const usage =
  '用法: node tests/minecraft-java/server-verify.ts --server-dir 已同意条款的测试目录 --jar server.jar --java java.exe --out 目录 [--project 工程.rsn]';
// Consent gate. Read-only: nothing is written and nothing is spawned before it passes.
const serverDir = arg['server-dir'] ? resolve(arg['server-dir']) : '';
const eulaFile = serverDir && join(serverDir, 'eula.txt');
const settings = eulaFile && lstatSync(eulaFile, { throwIfNoEntry: false })?.isFile()
  ? readFileSync(eulaFile, 'utf8').split(/\r\n|\n|\r/).map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#') && !line.startsWith('!'))
  : [];
const agreed = settings.length === 1 && /^eula[ \t]*=[ \t]*true$/.test(settings[0]);
if (!agreed) {
  console.log(
    'SKIP 未提供已由用户本人同意 Minecraft EULA 的测试目录（--server-dir 下的 eula.txt 须含 eula=true）。' +
      '本脚本不会代为同意条款，未启动服务端，未写入任何文件。',
  );
  process.exit(0);
}
if (!arg.jar || !arg.java || !arg.out) {
  console.error(usage);
  process.exit(2);
}
// Start each run in a fresh test directory. Existing configuration or worlds are rejected.
const foreign = readdirSync(serverDir, { withFileTypes: true }).filter(
  (entry) => !entry.isFile() || (entry.name !== 'eula.txt' && !/\.jar$/i.test(entry.name)),
);
if (foreign.length) {
  console.error('测试目录含有 ' + foreign.map((entry) => entry.name).join('、') + '。请提供新的专用测试目录。');
  process.exit(2);
}
const app = resolve(import.meta.dirname, '../..');
const out = resolve(arg.out);
if (existsSync(out)) {
  console.error('输出目录已存在。请指定新的输出目录。');
  process.exit(2);
}
const run = serverDir;
const universe = join(run, 'rsnote-worlds');
const gen = join(out, 'bundle');
mkdirSync(dirname(out), { recursive: true });
mkdirSync(out);
mkdirSync(gen);

// 1. Generate the bundle with the current development CLI, isolated profile.
const project = resolve(arg.project ?? join(app, '../docs/examples/three-notes.rsn.json'));
const rsn = join(gen, 'source.rsn');
writeFileSync(rsn, readFileSync(project));
function cli(args: string[]) {
  const r = spawnSync(process.execPath, [join(app, 'cli/main.js'), ...args, '--json'], {
    cwd: gen,
    windowsHide: true,
    encoding: 'utf8',
    maxBuffer: 64 << 20,
    env: { ...process.env, RSNOTE_PROFILE: join(gen, 'profile') },
  });
  if (r.status !== 0) throw Error('CLI 失败: ' + args.join(' ') + '\n' + r.stderr);
  return JSON.parse(r.stdout);
}
const bundlePath = join(gen, 'heads.zip');
const plan = cli(['build', 'plan', rsn, '--range', 'heads']);
cli(['build', 'bundle', rsn, '--range', 'heads', '--out', bundlePath]);

// Minimal stored/deflate zip reader (central directory).
function unzip(buf: Buffer) {
  const files: Record<string, Buffer> = {};
  let eocd = buf.length - 22;
  while (buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  let p = buf.readUInt32LE(eocd + 16);
  const n = buf.readUInt16LE(eocd + 10);
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10),
      size = buf.readUInt32LE(p + 20),
      nameLen = buf.readUInt16LE(p + 28),
      extra = buf.readUInt16LE(p + 30),
      comment = buf.readUInt16LE(p + 32),
      local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    files[name] = method === 8 ? inflateRawSync(raw) : Buffer.from(raw);
    p += 46 + nameLen + extra + comment;
  }
  return files;
}
const bundle = unzip(readFileSync(bundlePath));
for (const [name, data] of Object.entries(bundle)) writeFileSync(join(gen, name), data);
if (!bundle['structure.nbt']) throw Error('交付包没有单个 structure.nbt，本脚本暂只覆盖小结构。');

// 2. Server directory, world datapack with the generated structure.
const heads = plan.blocks.filter((b: any) => b.id === 'player_head');
const notes = plan.blocks.filter((b: any) => b.id === 'note_block');
const button = plan.start;
const Y = -60;
const variants = [
  { key: 'a', name: '生成头颅（带 note_block_sound 与模块贴图）', z: 0 },
  { key: 'b', name: '普通玩家头颅（无声音数据，同款底座）', z: 24 },
  { key: 'c', name: '无头颅（同款底座，上方空气）', z: 48 },
];
const at = (v: (typeof variants)[number], b: { x: number; y: number; z: number }) =>
  [b.x, Y + b.y, v.z + b.z].join(' ');

const world = join(universe, 'world');
const pack = join(world, 'datapacks/rsnote_test');
mkdirSync(join(pack, 'data/rsnote_test/structure'), { recursive: true });
mkdirSync(join(pack, 'data/rsnote_test/function'), { recursive: true });
mkdirSync(join(pack, 'data/minecraft/tags/function'), { recursive: true });
writeFileSync(
  join(pack, 'pack.mcmeta'),
  JSON.stringify({ pack: { description: 'RSNote server verification', min_format: [101, 0], max_format: [101, 1] } }),
);
writeFileSync(join(pack, 'data/rsnote_test/structure/circuit.nbt'), bundle['structure.nbt']);
writeFileSync(join(pack, 'data/minecraft/tags/function/tick.json'), JSON.stringify({ values: ['rsnote_test:tick'] }));
const tick = ['execute store result score #now rsn_t run time query gametime'];
for (const v of variants)
  notes.forEach((nb: any, i: number) => {
    const id = v.key + i,
      pos = at(v, nb),
      on = `if block ${pos} minecraft:note_block[powered=true]`;
    tick.push(
      `execute ${on} if score ${id} rsn_prev matches 0 if score ${id} rsn_first matches -1 run scoreboard players operation ${id} rsn_first = #now rsn_t`,
      `execute ${on} if score ${id} rsn_prev matches 0 run scoreboard players add ${id} rsn_count 1`,
      `execute store success score ${id} rsn_prev ${on}`,
    );
  });
writeFileSync(join(pack, 'data/rsnote_test/function/tick.mcfunction'), tick.join('\n') + '\n');
const press = [
  'execute store result score #start rsn_t run time query gametime',
  ...variants.map(
    (v) => `setblock ${at(v, button)} minecraft:stone_button[face=floor,facing=south,powered=true]`,
  ),
  'schedule function rsnote_test:release 20t',
];
writeFileSync(join(pack, 'data/rsnote_test/function/press.mcfunction'), press.join('\n') + '\n');
// Clears measurements so the saved world can be re-measured in a client.
writeFileSync(
  join(pack, 'data/rsnote_test/function/reset.mcfunction'),
  variants
    .flatMap((v) =>
      notes.flatMap((_: unknown, i: number) => [
        `scoreboard players set ${v.key + i} rsn_prev 0`,
        `scoreboard players set ${v.key + i} rsn_first -1`,
        `scoreboard players set ${v.key + i} rsn_count 0`,
      ]),
    )
    .join('\n') + '\n',
);
writeFileSync(
  join(pack, 'data/rsnote_test/function/release.mcfunction'),
  variants
    .map((v) => `setblock ${at(v, button)} minecraft:stone_button[face=floor,facing=south,powered=false]`)
    .join('\n') + '\n',
);
writeFileSync(
  join(run, 'server.properties'),
  [
    'server-ip=127.0.0.1',
    'server-port=' + (40000 + Math.floor(Math.random() * 20000)),
    'online-mode=true',
    'level-type=minecraft\\:flat',
    'generate-structures=false',
    'spawn-protection=0',
    'view-distance=2',
    'simulation-distance=4',
    'max-players=0',
    'enable-status=false',
    'sync-chunk-writes=false',
  ].join('\n') + '\n',
  { flag: 'wx' },
);

// 3. Drive the server through stdin; collect output.
const java = spawn(arg.java, ['-Xmx1G', '-Djava.awt.headless=true', '-jar', resolve(arg.jar), '--universe', universe, '--world', 'world', 'nogui'], {
  cwd: run,
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'pipe'],
});
let log = '';
const waiters: { re: RegExp; from: number; done: (m: RegExpMatchArray) => void }[] = [];
function feed(chunk: Buffer) {
  log += chunk.toString('utf8');
  for (const w of [...waiters]) {
    const m = log.slice(w.from).match(w.re);
    if (m) {
      waiters.splice(waiters.indexOf(w), 1);
      w.done(m);
    }
  }
}
java.stdout.on('data', feed);
java.stderr.on('data', feed);
const wait = (re: RegExp, ms = 180000, from = 0) =>
  new Promise<RegExpMatchArray>((ok, fail) => {
    const t = setTimeout(() => fail(Error('等待超时: ' + re + '\n' + log.slice(-3000))), ms);
    waiters.push({ re, from, done: (m) => (clearTimeout(t), ok(m)) });
    feed(Buffer.alloc(0));
  });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let seq = 0;
async function cmd(c: string, re = /\n/) {
  // Tag each command with an echo so its reply can be isolated.
  const mark = 'RSN' + ++seq;
  const from = log.length;
  java.stdin.write(c + '\n');
  java.stdin.write('say ' + mark + '\n');
  const all = await wait(new RegExp('\\[Server\\] ' + mark), 30000, from);
  const text = log.slice(from, from + (all.index ?? 0));
  if (re.source !== '\\n' && !re.test(text)) throw Error(c + ' 未得到预期输出:\n' + text);
  return text;
}

const result: any = { game: null, variants: {}, timing: {}, collision: {}, issues: [] };
try {
  await wait(/Done \([\d.]+s\)!/);
  result.game = log.match(/Starting minecraft server version (\S+)/)?.[1];
  await cmd('forceload add -8 -8 40 80');
  for (const v of variants) await cmd(`place template rsnote_test:circuit 0 ${Y} ${v.z}`);
  for (const h of heads) {
    // Same block state is a no-op for setblock, so clear first to drop the block entity data.
    await cmd(`setblock ${at(variants[1], h)} minecraft:air`);
    await cmd(`setblock ${at(variants[1], h)} minecraft:player_head[rotation=0]`);
    await cmd(`setblock ${at(variants[2], h)} minecraft:air`);
  }
  for (const o of ['rsn_t', 'rsn_prev', 'rsn_first', 'rsn_count']) await cmd(`scoreboard objectives add ${o} dummy`);
  await cmd('function rsnote_test:reset');
  // Block state and block entity checks.
  for (const v of variants) {
    const r: any = (result.variants[v.key] = { name: v.name, notes: [] });
    for (const nb of notes) {
      const states: Record<string, boolean> = {};
      for (const inst of ['custom_head', 'harp'])
        states[inst] = /Test passed/.test(
          await cmd(`execute if block ${at(v, nb)} minecraft:note_block[instrument=${inst}]`),
        );
      const above = await cmd(`data get block ${at(v, { ...nb, y: nb.y + 1 })}`);
      r.notes.push({
        pos: at(v, nb),
        instrument: Object.keys(states).find((k) => states[k]) ?? 'other',
        above: above.replace(/^.*?\]: /s, '').trim().slice(0, 400),
      });
    }
  }
  // Collision: drop a probe above each note block, read where it rests.
  for (const v of variants) {
    const nb = notes[0];
    await cmd(`summon minecraft:armor_stand ${nb.x + 0.5} ${Y + nb.y + 2.5} ${v.z + nb.z + 0.5} {Tags:["rsn_${v.key}"],Invisible:1b,NoBasePlate:1b}`);
  }
  await sleep(4000);
  for (const v of variants) {
    const t = await cmd(`data get entity @e[tag=rsn_${v.key},limit=1] Pos[1]`);
    const y = Number(t.match(/has the following entity data: ([-\d.]+)d?/)?.[1]);
    result.collision[v.key] = { restY: y, aboveNoteBlockTop: +(y - (Y + notes[0].y + 1)).toFixed(4) };
  }
  // Timing: press all three buttons on the same tick.
  await cmd('function rsnote_test:press');
  await sleep(Math.max(8000, (plan.reset * 2 + 40) * 50 + 2000));
  const start = Number((await cmd('scoreboard players get #start rsn_t')).match(/has (-?\d+)/)?.[1]);
  for (const v of variants) {
    result.timing[v.key] = [];
    for (let i = 0; i < notes.length; i++) {
      const first = Number((await cmd(`scoreboard players get ${v.key + i} rsn_first`)).match(/has (-?\d+)/)?.[1]);
      const count = Number((await cmd(`scoreboard players get ${v.key + i} rsn_count`)).match(/has (-?\d+)/)?.[1]);
      const powered = /Test passed/.test(
        await cmd(`execute if block ${at(v, notes[i])} minecraft:note_block[powered=true]`),
      );
      result.timing[v.key].push({
        planTick: notes[i].t,
        expectedGameTicks: (notes[i].t - plan.origin + plan.latency) * 2,
        measuredGameTicks: first < 0 ? null : first - start,
        rises: count,
        stillPowered: powered,
      });
    }
  }
  await cmd('forceload remove all');
  java.stdin.write('stop\n');
  await wait(/Stopping server|ThreadedAnvilChunkStorage|All dimensions are saved/, 60000);
} catch (e) {
  result.issues.push(String((e as Error).message ?? e));
  java.kill();
}
await new Promise((r) => (java.exitCode !== null ? r(0) : java.on('exit', r)));

// 4. Evaluate.
const a = result.variants.a,
  b = result.variants.b,
  c = result.variants.c;
const expectSound = heads.map((h: any) => 'rsnote:' + h.sound.event);
const checks: [string, boolean][] = [
  ['服务端版本为 26.1.2', result.game === '26.1.2'],
  ['生成头颅的音符盒 instrument=custom_head', !!a?.notes.every((n: any) => n.instrument === 'custom_head')],
  [
    '生成头颅保留 note_block_sound',
    !!a?.notes.every((n: any, i: number) => n.above.includes(expectSound[i])),
  ],
  ['生成头颅保留 profile.texture', !!a?.notes.every((n: any) => /texture: "rsnote:module\//.test(n.above))],
  ['普通头颅仍为 custom_head 且无 note_block_sound', !!b?.notes.every((n: any) => n.instrument === 'custom_head' && !n.above.includes('note_block_sound'))],
  ['无头颅时底座决定原版音色 harp', !!c?.notes.every((n: any) => n.instrument === 'harp')],
  ['头颅占位碰撞顶面高于音符盒 0.5 格（生成与普通头颅一致）', result.collision.a?.aboveNoteBlockTop === 0.5 && result.collision.b?.aboveNoteBlockTop === 0.5],
  ['无头颅时探针落在音符盒顶面', result.collision.c?.aboveNoteBlockTop === 0],
  ...variants.map((v): [string, boolean] => [
    `变体 ${v.key} 触发时刻与清单间隔一致、各触发一次且已复位`,
    !!result.timing[v.key]?.every(
      (t: any, i: number, all: any[]) =>
        t.measuredGameTicks !== null &&
        t.measuredGameTicks - all[0].measuredGameTicks === t.expectedGameTicks - all[0].expectedGameTicks &&
        t.rises === 1 &&
        !t.stillPowered,
    ),
  ]),
];
result.checks = checks.map(([name, ok]) => ({ name, ok }));
result.passed = checks.every(([, ok]) => ok) && !result.issues.length;
writeFileSync(join(out, 'server-report.json'), JSON.stringify(result, null, 2));
writeFileSync(join(out, 'server.log'), log);
// Keep a copy of the placed world for client-side follow-up in an isolated environment.
if (existsSync(world)) {
  cpSync(world, join(out, 'world-rsnote-heads'), { recursive: true });
  rmSync(join(out, 'world-rsnote-heads/session.lock'), { force: true });
}
for (const c of result.checks) console.log((c.ok ? 'PASS ' : 'FAIL ') + c.name);
for (const i of result.issues) console.log('ISSUE ' + i);
process.exit(result.passed ? 0 : 1);
