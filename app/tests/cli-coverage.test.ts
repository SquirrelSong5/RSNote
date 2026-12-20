// 功能变更触发 CLI 同步验收。静态读取命令表、界面导入和 IPC 通道，逐条在临时配置中实际运行。
// 无头、静音、不联网：播放写入 RSNOTE_AUDIO_SINK，助手目录和配置全部指向临时目录。
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { strFromU8, unzipSync } from 'fflate';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { gzipSync, gunzipSync, inflateSync } from 'node:zlib';
import {
  channels,
  directCommands,
  guardedCommands,
  importsOf,
  lazyModules,
  preloadChannels,
  readTable,
  retiredModules,
  silentCount,
  tables,
  uiFiles,
  uiOnly,
  unprobed,
} from './cli-coverage.ts';
import { skillTargets } from '../domain/skill-targets.ts';
import { writeIntroStructures } from '../domain/circuit-nbt.ts';
import { readStructureNBT } from '../domain/spatial-structure.ts';
import type { SpatialLayout } from '../domain/spatial-layout.ts';
import { hash } from '../native/storage.js';
import { pcm } from '../cli/audio.js';
import { rehearsal } from './show-fixture.ts';
import { probeStructureCli } from './structure-cli-probes.ts';
import { probePlaybackCli } from './playback-cli-probes.ts';

const main = resolve('cli/main.js');
const surface = new Map<string, string[]>();
for (const { module, file, table } of tables)
  for (const [sub, options] of readTable(file, table))
    surface.set(module ? module + ' ' + sub : sub, options);
const tableModules = new Set(tables.map((t) => t.module.split(' ')[0]).filter(Boolean));

test('main.js 的每个子命令模块都有命令表登记', () => {
  for (const name of lazyModules())
    assert.ok(
      tableModules.has(name) || Object.hasOwn(retiredModules, name) || directCommands.includes(name),
      `cli/main.js 新增模块 ${name}，请在 tests/cli-coverage.ts 的 tables 登记命令表`,
    );
});

function cli(args: string[], env: NodeJS.ProcessEnv, cwd: string, input?: string) {
  return spawnSync(process.execPath, [main, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120000,
    maxBuffer: 16 * 1024 * 1024,
    input,
  });
}

test('命令表中的子命令和选项都写进帮助与覆盖文档', () => {
  const env = { ...process.env, RSNOTE_PROFILE: mkdtempSync(join(tmpdir(), 'rsnote-help-')) };
  const doc = readFileSync('../docs/CLI覆盖.md', 'utf8') + readFileSync('../docs/命令行.md', 'utf8');
  const missing: string[] = [];
  try {
    for (const { module, file, table, help } of tables) {
      const r = cli(help, env, process.cwd());
      assert.equal(r.status, 0, r.stderr);
      const text = r.stdout;
      for (const [sub, options] of readTable(file, table)) {
        const name = module ? module + ' ' + sub : sub;
        const word = new RegExp('(^|[^a-z-])' + sub + '([^a-z-]|$)', 'm');
        if (!word.test(text)) missing.push(`帮助缺少子命令 ${name}`);
        for (const option of options)
          if (!text.includes('--' + option)) missing.push(`帮助缺少 ${name} --${option}`);
        const area = module.split(' ').at(-1)!;
        const documented = doc
          .split('\n')
          .some((line) => (!module || line.includes(area)) && word.test(line));
        if (!documented) missing.push(`文档缺少 ${name}`);
      }
    }
  } finally {
    rmSync(env.RSNOTE_PROFILE!, { recursive: true, force: true });
  }
  assert.deepEqual(missing, []);
});

test('界面使用的 domain/native 能力都接入 CLI 或写明仅界面理由', () => {
  const graph = new Set<string>();
  for (const entry of ['cli/main.js', ...lazyModules().map((m) => `cli/${m}.ts`)]) {
    if (!existsSync(entry)) continue;
    const meta = buildSync({
      entryPoints: [entry],
      bundle: true,
      write: false,
      metafile: true,
      platform: 'node',
      format: 'esm',
      logLevel: 'silent',
      define: { RSNOTE_SKILLS: '{}' },
    }).metafile;
    for (const f of Object.keys(meta.inputs)) if (!f.includes('node_modules')) graph.add(f);
  }
  const used = (files: string[]) => {
    const m = new Set<string>();
    for (const f of files)
      for (const [target, names] of importsOf(f))
        if (/^(domain|native)\//.test(target)) for (const n of names) m.add(target + '#' + n);
    return m;
  };
  const cliUse = used([...graph].filter((f) => /^(cli|domain|native)\/.*\.[jt]s$/.test(f)));
  const gap = [...used(uiFiles())]
    .filter((k) => !cliUse.has(k) && !cliUse.has(k.split('#')[0] + '#*'))
    .sort();
  assert.deepEqual(
    gap.filter((k) => !Object.hasOwn(uiOnly, k)),
    [],
    '界面新增依赖未接入 CLI。请补 CLI 命令或在 tests/cli-coverage.ts 的 uiOnly 写明理由',
  );
  assert.deepEqual(
    Object.keys(uiOnly).filter((k) => !gap.includes(k)),
    [],
    'uiOnly 中已有项现已接入 CLI 或不再被界面使用，请删除',
  );
});

test('桌面 IPC 通道都有对应 CLI 或仅桌面说明', () => {
  const list = preloadChannels();
  assert.deepEqual(list.filter((c) => !Object.hasOwn(channels, c)), []);
  assert.deepEqual(Object.keys(channels).filter((c) => !list.includes(c)), []);
});

test('逐条实际运行全部 CLI 子命令并回读结果', { timeout: 900000 }, () => {
  const home = mkdtempSync(join(tmpdir(), 'rsnote-coverage-'));
  const sink = join(home, 'sink');
  mkdirSync(sink);
  const env: NodeJS.ProcessEnv = {
    SystemRoot: process.env.SystemRoot,
    PATH: process.env.PATH,
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, 'AppData'),
    LOCALAPPDATA: join(home, 'Local'),
    XDG_CONFIG_HOME: join(home, '.config'),
    RSNOTE_PROFILE: join(home, 'profile'),
    RSNOTE_AUDIO_SINK: sink,
  };
  for (const { env: name, root } of Object.values(skillTargets)) if (name) env[name] = join(home, root);
  const ran = new Map<string, number>();
  const guarded = new Map<string, Set<string>>();
  const log: { args: string[]; status: number | null; ms: number; error?: string }[] = [];
  const key = (args: string[]) => {
    const [a, b, c] = args;
    if (a === 'layout' && b === 'library') return 'layout library ' + c;
    if (tableModules.has(a) || ['projects', 'skill'].includes(a)) return a + ' ' + b;
    if (a === 'assets') return b === 'status' || !b ? 'assets' : 'assets ' + b;
    return a;
  };
  const f = (name: string) => join(home, name);
  function run(args: string[], fail?: RegExp, input?: string) {
    const begin = Date.now();
    const r = cli([...args, '--json'], env, home, input);
    const ms = Date.now() - begin;
    log.push({ args, status: r.status, ms, ...(r.status ? { error: r.stderr.trim() } : {}) });
    if (fail) {
      assert.equal(r.status, 1, `${args.join(' ')} 应失败\n${r.stdout}`);
      const error = JSON.parse(r.stderr);
      assert.match(error.error, fail, args.join(' '));
      const command = key(args);
      const guards = guardedCommands[command]?.filter((guard) => guard.test(error.error)) ?? [];
      if (guards.length) {
        if (!guarded.has(command)) guarded.set(command, new Set());
        for (const guard of guards) guarded.get(command)!.add(guard.source);
      }
      return error;
    }
    assert.equal(r.status, 0, `${args.join(' ')}\n${r.stderr}`);
    ran.set(key(args), (ran.get(key(args)) ?? 0) + 1);
    const result = JSON.parse(r.stdout);
    if (typeof result?.out === 'string')
      assert.ok(isAbsolute(result.out) && result.out === resolve(result.out), `${args.join(' ')} 的 out 须为绝对路径`);
    return result;
  }
  const json = (name: string, data: unknown) => writeFileSync(f(name), JSON.stringify(data));
  const riff = (name: string) => assert.equal(readFileSync(f(name)).toString('ascii', 0, 4), 'RIFF');
  try {
    // 入口、帮助、版本和环境
    assert.equal(run(['--version']).version, JSON.parse(readFileSync('package.json', 'utf8')).version);
    assert.ok(run(['schema']).operations['note.add']);
    assert.equal(run(['voices']).length, 20);
    const doctor = run(['doctor']);
    assert.ok(doctor.skills.every((s: { path: string }) => s.path.startsWith(home)));
    assert.equal(doctor.skillNotice, undefined);
    assert.equal(run(['skill', 'status']).status, 'missing');
    // 旧版检测：未改动的旧版可一键更新，本地改过的保留并在 doctor 中提示。
    const claudeSkill = run(['skill', 'install', '--target', 'claude']);
    assert.equal(claudeSkill.status, 'installed');
    assert.ok(claudeSkill.path.startsWith(home));
    const manifest = join(claudeSkill.path, '.rsnote-skill.json');
    const files = JSON.parse(readFileSync(manifest, 'utf8')).files;
    assert.deepEqual(Object.keys(files), ['SKILL.md']);
    writeFileSync(join(claudeSkill.path, 'SKILL.md'), '旧版');
    writeFileSync(manifest, JSON.stringify({ name: 'rsnote', fingerprint: 'old', files: {
      'SKILL.md': createHash('sha256').update('旧版').digest('hex') } }));
    assert.equal(run(['skill', 'status', '--target', 'claude']).status, 'outdated');
    const edited = run(['skill', 'install', '--target', 'codex', '--name', 'rsnote-transcribe']).path;
    writeFileSync(join(edited, 'SKILL.md'), '我的规则');
    assert.match(run(['doctor']).skillNotice, /Claude Code 的基础编曲 Skill 比软件内置旧[\s\S]*Codex 的扒谱与改编 Skill 与内置不同/);
    run(['skill', 'install', '--target', 'codex', '--name', 'rsnote-transcribe'], /已保留/);
    run(['skill', 'update', '--target', 'claude'], /不接受/);
    assert.deepEqual(run(['skill', 'update']), { updated: [claudeSkill.path], kept: [edited] });
    assert.equal(readFileSync(join(edited, 'SKILL.md'), 'utf8'), '我的规则');
    assert.equal(run(['skill', 'status', '--target', 'claude']).status, 'installed');
    rmSync(edited, { recursive: true });
    rmSync(claudeSkill.path, { recursive: true });
    assert.equal(run(['doctor']).skillNotice, undefined);
    for (const name of ['rsnote', 'rsnote-transcribe']) {
      const skill = run(['skill','read','--name',name]).files['SKILL.md'];
      assert.match(skill, /桌面开着，优先改当前窗口[\s\S]*desktop status --json[\s\S]*desktop edit --revision[\s\S]*后台同时修改多个文件/);
      assert.match(skill, /diagnostics[\s\S]*silent[\s\S]*listen/);
    }
    assert.deepEqual(run(['desktop','status']),{connected:false});
    run(['desktop','edit','--ops','-'],/revision/,'[]');
    run(['assets', 'status']);
    assert.equal(run(['assets', 'status', '26.1.2']).gameVersion, '26.1.2');
    run(['assets', 'use', 'builtin']);
    run(['nope'], /命令|参数/);
    run(['edit', f('missing.rsn'), '--ops', f('x.json'), '--out', f('y.rsn')], /ENOENT|文件/);

    // 新建、编辑、读写一致与版本锁
    assert.equal(run(['new', '--game', '26.1.2', '--template', 'sample', '--dry-run']).out, null);
    const a = run(['new', '--game', '26.1.2', '--name', '覆盖', '--out', f('a.rsn')]);
    assert.equal('diagnostics' in a, false);
    json('ops.json', [
      { op: 'clip.add', track: 1, start: 0, end: 40 },
      ...[0, 4, 8, 12].map((t) => ({ op: 'note.add', track: 1, t, midi: 60 + t, a: 0.8 })),
      { op: 'mark.add', t: 8, name: '段' },
    ]);
    run(['edit', f('a.rsn'), '--ops', f('ops.json'), '--revision', 'stale', '--dry-run'], /版本/);
    json('bad.json', [{ op: 'note.add', track: 9, t: 0, k: 1 }]);
    const failedEdit = run(['edit', f('a.rsn'), '--ops', f('bad.json'), '--out', f('bad.rsn')], /./);
    assert.equal('diagnostics' in failedEdit, false);
    assert.ok(!existsSync(f('bad.rsn')));
    run(['edit', f('a.rsn'), '--ops', f('ops.json'), '--revision', a.revision, '--out', f('b.rsn')]);
    const b = run(['inspect', f('b.rsn'), '--track', '1']);
    assert.deepEqual(
      b.notes.map((n: { midi: number }) => n.midi),
      [60, 64, 68, 72],
    );
    assert.equal(b.marks[0].name, '段');
    assert.equal(run(['inspect', f('b.rsn'), '--full']).project.revision, b.revision);
    assert.equal(run(['triggers', f('b.rsn'), '--end', '10']).length, 3);

    const usage = run(['samples','usage',f('b.rsn'),'--voice','harp']);
    assert.equal(usage.slots[0].notes,4);
    assert.equal(usage.slots[0].tracks[0].track,1);
    const batch = [
      {op:'group.add',name:'钢琴',tracks:[1]},
      {op:'group.set',group:'钢琴',name:'主奏',mute:false},
      {op:'group.copy',group:'主奏',name:'重奏'},
      {op:'group.move',group:'重奏',to:1},
      {op:'track.voice',track:1,voice:'flute',keepClicks:true},
      {op:'selection.copy',kind:'notes',tracks:[1],start:0,end:3,at:18},
      {op:'selection.move',kind:'notes',tracks:[1],start:18,end:19,at:22},
      {op:'selection.set',kind:'notes',tracks:[1],start:22,end:23,transpose:1},
      {op:'selection.delete',kind:'notes',tracks:[1],start:22,end:23},
      {op:'selection.split',kind:'clips',tracks:[1],at:20},
      {op:'group.delete',group:'主奏'},
      {op:'group.dissolve',group:'重奏'},
    ];
    const schema=run(['schema']);
    for(const {op} of batch)assert.ok(schema.operations[op],op);
    run(['edit',f('b.rsn'),'--ops','-','--out',f('batch.rsn')],undefined,JSON.stringify(batch));
    const rows=run(['inspect',f('batch.rsn'),'--full']).project.tracks;
    assert.equal(rows.length,1);
    assert.equal(rows[0].clips.length,2);
    assert.ok(!rows[0].group);
    const flute=run(['samples','usage',f('batch.rsn'),'--voice','flute']).slots[0];
    // Splitting a clip keeps a trimmed copy on either side. Only four notes sound.
    assert.equal(flute.notes,8);
    assert.equal(flute.hiddenNotes,4);
    assert.equal(run(['triggers',f('batch.rsn')]).length,4);

    // 试改、试听、输出
    run(['propose', f('b.rsn'), '--track', '1', '--shift', '2', '--voice', 'flute', '--out', f('p.rsnp')]);
    run(['play', f('b.rsn'), '--end', '20', '--proposal', f('p.rsnp')]);
    riff('sink/rsnote-play.wav');
    run(['triggers', f('b.rsn'), '--proposal', f('p.rsnp')]);
    run(['export', f('b.rsn'), '--proposal', f('p.rsnp'), '--out', f('p.wav')]);
    riff('p.wav');
    run(['apply', f('b.rsn'), '--proposal', f('p.rsnp'), '--out', f('c.rsn')]);
    assert.equal(run(['inspect', f('c.rsn'), '--track', '1']).notes[0].t, 2);
    for (const ext of ['wav', 'mid', 'nbs']) run(['export', f('b.rsn'), '--out', f('b.' + ext)]);
    run(['export', f('b.rsn'), '--out', f('b.wav')], /EEXIST|存在/);

    // 导入：MIDI、NBS、歌词、原曲
    const m = run(['import', f('b.mid'), '--game', '26.1.2', '--out', f('m.rsn')]);
    assert.equal(run(['inspect', f('m.rsn'), '--track', '1']).notes.length, 4);
    const preview=run(['import', f('b.nbs'), '--into', f('b.rsn'), '--dry-run']);
    assert.equal(preview.parts[0].notes,4);
    const same=run(['import', f('b.mid'), '--into', f('m.rsn'), '--dry-run']);
    assert.ok(same.noChange && same.parts[0].existing && !same.parts[0].selected);
    assert.equal(run(['import', f('b.mid'), '--into', f('m.rsn'), '--parts','1','--dry-run']).addedTracks,1);
    writeFileSync(f('l.lrc'), '[00:00.00]第一句\n[00:01.00]第二句\n');
    run(['import', f('l.lrc'), '--into', f('m.rsn'), '--revision', m.revision, '--out', f('ml.rsn')]);
    assert.equal(run(['inspect', f('ml.rsn')]).lyrics.length, 2);
    run(['import', f('b.wav'), '--into', f('b.rsn'), '--out', f('r.rsn')]);
    assert.notEqual(run(['inspect', f('r.rsn')]).reference, null);

    // 原位修改、撤销重做、草稿和最近工程
    const copy = readFileSync(f('b.rsn'));
    writeFileSync(f('inplace.rsn'), copy);
    json('rename.json', [
      { op: 'project', name: '原位' },
      { op: 'note.set', track: 1, start: 0, end: 1, articulation: 'natural' },
    ]);
    const editArgs = ['edit', f('inplace.rsn'), '--ops', f('rename.json'), '--in-place', '--revision', b.revision];
    const dryEdit = run([...editArgs, '--dry-run']);
    assert.equal(dryEdit.dryRun, true);
    assert.equal(dryEdit.out, null);
    assert.equal(silentCount(dryEdit.diagnostics), 1);
    assert.deepEqual(readFileSync(f('inplace.rsn')), copy);
    const written = run(editArgs);
    assert.equal(written.dryRun, false);
    assert.equal(silentCount(written.diagnostics), 1);
    assert.equal(written.missingRecordings[0].missing, 1);
    assert.equal(typeof written.tracks, 'number');
    const undone = run(['undo', f('inplace.rsn'), '--out', f('undo.rsn')]);
    assert.equal(silentCount(undone.diagnostics), 0);
    assert.equal(run(['inspect', f('undo.rsn')]).project, '覆盖');
    const history=run(['history',f('inplace.rsn')]);
    assert.equal(history.undo[0].revision,b.revision);
    run(['undo',f('inplace.rsn'),'--steps','1','--in-place','--revision',history.revision]);
    assert.equal(silentCount(run(['redo', f('inplace.rsn'), '--dry-run']).diagnostics), 1);
    run(['restore',f('inplace.rsn'),'--to',history.revision,'--out',f('restore.rsn')]);
    assert.equal(run(['inspect',f('restore.rsn')]).project,'原位');
    // 历史版本：与桌面「文件 → 历史版本」同一份列表，取出写成新文件。
    const versions = run(['projects', 'history', f('inplace.rsn')]);
    assert.ok(versions.some((e: { kind: string }) => e.kind === 'cli'));
    // .bak 与命令行历史里的同一份内容只列一次。
    assert.equal(new Set(versions.map((e: { id: string }) => e.id)).size, versions.length);
    run(['projects', 'history', f('inplace.rsn'), '--out', f('version.rsn')], /--entry/);
    run(['projects', 'history', f('inplace.rsn'), '--entry', 'ffffffffffffffff', '--out', f('version.rsn')], /找不到/);
    const taken = run(['projects', 'history', f('inplace.rsn'), '--entry', versions[0].id, '--out', f('version.rsn')]);
    assert.equal(taken.name, versions[0].name);
    assert.equal(run(['inspect', f('version.rsn')]).project, versions[0].name);
    run(['projects', 'add', f('b.rsn')]);
    const listed = run(['projects', 'list', '--search', '覆盖']);
    assert.ok(listed.length >= 1);
    const draft = run(['projects', 'draft', f('b.rsn')]);
    assert.ok(run(['drafts']).some((d: { id: string }) => d.id === draft.id));
    run(['projects', 'forget', draft.id, '--confirm']);
    assert.ok(run(['projects', 'removed']).some((d: {id: string}) => d.id === draft.id));
    run(['recover', draft.id, '--out', f('recovered.rsn')]);
    run(['projects', 'restore', draft.id]);
    assert.ok(run(['projects', 'list']).some((d: {id: string}) => d.id === draft.id));
    run(['projects', 'forget', listed[0].id], /confirm/);
    run(['projects', 'forget', listed[0].id, '--confirm']);

    // 布线、建造、片头、交付
    const s = run(['new', '--game', '26.1.2', '--template', 'sample', '--out', f('s.rsn')]);
    assert.ok(run(['build', 'supports', f('b.rsn')]).supports.length > 0);
    run(['build', 'configure', f('b.rsn'), '--routing', 'instrument', '--layout', 'straight', '--out', f('w.rsn')]);
    const w = run(['inspect', f('w.rsn')]);
    assert.equal(w.buildRouting, 'instrument');
    assert.equal(w.buildLayout, 'straight');
    run(['build', 'plan', f('w.rsn'), '--out', f('plan.json')]);
    run(['build', 'generate', f('w.rsn')]);
    for (const sub of ['check', 'validate', 'diagnose']) assert.ok('issues' in run(['build', sub, f('w.rsn')]));
    run(['build', 'materials', f('plan.json'), '--out', f('m.csv')]);
    run(['build', 'layers', f('plan.json'), '--layer', '1']);
    run(['build', 'tune', f('plan.json'), '--out', f('t.csv')]);
    run(['build', 'diff', f('b.rsn'), f('plan.json')]);
    for (const ext of ['nbt', 'litematic', 'schem', 'mcfunction'])
      run(['build', 'export', f('plan.json'), '--out', f('plan.' + ext)]);
    run(['build', 'preview', f('w.rsn'), '--out', f('preview.html')], /材质|缓存|assets/);
    for (const sub of ['listen', 'play', 'spatial'])
      run(['build', sub, f('w.rsn'), '--radius', '24', '--out', f(sub + '.wav')]);
    run(['build', 'pack', f('w.rsn'), '--range', 'heads', '--out', f('heads.zip')]);
    const visible = unzipSync(readFileSync(f('heads.zip')));
    const skins = Object.keys(visible).filter(key => key.startsWith('assets/rsnote/textures/module/'));
    assert.ok(skins.length > 0);
    const hidden = (sub: string) => {
      const out = f('hidden-' + sub + '.zip');
      run(['build', sub, f('w.rsn'), '--range', 'heads', '--hide-heads', '--out', out]);
      return unzipSync(readFileSync(out));
    };
    const hiddenPack = hidden('pack'), hiddenBundle = hidden('bundle');
    assert.ok(!hiddenBundle['transparent-heads.zip']);
    const restored = unzipSync(hiddenBundle['visible-heads.zip']);
    const bundledPack = unzipSync(hiddenBundle['resources.zip']);
    for (const key of skins) {
      // Both native PNG encoders emit 64 x 64 RGBA with a single IDAT and filter 0.
      const pixels = (png: Uint8Array) => inflateSync(png.subarray(41, png.length - 16));
      assert.deepEqual(pixels(hiddenPack[key]), Buffer.alloc(64 * (1 + 64 * 4)));
      assert.deepEqual(pixels(bundledPack[key]), pixels(hiddenPack[key]));
      assert.ok(pixels(visible[key]).some(value => value !== 0));
      assert.deepEqual(pixels(restored[key]), pixels(visible[key]));
    }
    // Each independent Vorbis encode has its own stream serial and file hash.
    const routing = (zip: Record<string, Uint8Array>) =>
      JSON.parse(strFromU8(zip['circuit.json']), (key, value) => key === 'sha256' ? undefined : value);
    assert.deepEqual(routing(hiddenPack), routing(visible));
    assert.deepEqual(routing(bundledPack), routing(visible));
    const oldGame = run(['inspect', f('w.rsn'), '--full']);
    oldGame.project.gameVersion = '1.21.8';
    json('old-heads.rsn', oldGame);
    for (const sub of ['pack', 'bundle']) {
      const args = ['--hide-heads', '--out', f('denied-heads.zip')];
      run(['build', sub, f('w.rsn'), '--range', 'vanilla', ...args], /实际包含头颅/);
      run(['build', sub, f('old-heads.rsn'), '--range', 'heads', ...args], /1\.21\.9/);
      assert.ok(!existsSync(f('denied-heads.zip')));
    }
    run(['build', 'export', f('w.rsn'), '--hide-heads', '--out', f('denied-heads.nbt')], /不适用.*hide-heads/);
    run(['build', 'pack', f('w.rsn'), '--sound-mode', 'hybrid', '--range', 'extended', '--out', f('ext.zip')]);
    const intro = run(['build', 'intro', f('w.rsn'), '--out', f('intro.zip')]);
    assert.ok(existsSync(f('intro.zip')), JSON.stringify(intro).slice(0, 200));
    run(['build', 'bundle', f('w.rsn'), '--out', f('bundle.zip')]);
    run(['build', 'check', f('w.rsn'), '--routing', 'nope'], /routing|布线/);

    // 自定义布局与本机布局库
    run(['layout', 'example', '--out', f('rule.json')]);
    run(['layout', 'read', f('rule.json')]);
    json('patch.json', { width: 64 });
    run(['layout', 'edit', f('rule.json'), '--patch', f('patch.json'), '--out', f('rule2.json')]);
    assert.equal(run(['layout', 'read', f('rule2.json')]).width, 64);
    run(['layout', 'preview', f('b.rsn'), '--rule', f('rule2.json')]);
    const bad = run(['layout', 'apply', f('s.rsn'), '--rule', f('rule.json'), '--out', f('x.rsn')], /issues/);
    assert.ok(bad.issues[0].path.startsWith('$.'), '布局错误需给出 JSON 路径');
    run(['layout', 'apply', f('b.rsn'), '--rule', f('rule2.json'), '--out', f('lay.rsn')]);
    assert.equal(run(['inspect', f('lay.rsn')]).buildLayout, 'custom');
    run(['layout', 'read', f('lay.rsn')]);
    run(['layout', 'clear', f('lay.rsn'), '--out', f('unlay.rsn')]);
    assert.notEqual(run(['inspect', f('unlay.rsn')]).buildLayout, 'custom');
    run(['layout', 'library', 'save', '甲', f('rule2.json')]);
    assert.deepEqual(run(['layout', 'library', 'list']).names, ['甲']);
    assert.equal(run(['layout', 'library', 'show', '甲']).width, 64);
    run(['layout', 'library', 'save-as', '甲', '乙']);
    run(['layout', 'library', 'rename', '乙', '丙']);
    run(['layout', 'library', 'replace', '甲', f('rule.json'), 'stale'], /变化/);
    const { revision } = run(['layout', 'library', 'list']);
    run(['layout', 'library', 'replace', '甲', f('rule.json'), revision]);
    run(['layout', 'library', 'export', '丙', f('lib.json')]);
    run(['layout', 'library', 'map', '丙', '[["*"],"*"]', f('bad-map.json')], /tracks/);
    run(['layout', 'library', 'map', '丙', '[[0],"*"]', f('mapped.json')]);
    run(['layout', 'library', 'import', '丁', f('lib.json')]);
    run(['layout', 'library', 'delete', '丁']);

    // 直接运行 CLI，比较跨层布局、冻结清单、实体方块与实际预览输入。
    const spatial = run(['layout', 'example', '--spatial']) as SpatialLayout;
    run(['layout', 'init', '--out', f('spatial-empty.json')]);
    assert.deepEqual(run(['layout', 'read', f('spatial-empty.json')]), { ...spatial, modules: [], links: [] });
    assert.ok(run(['layout', 'check', f('spatial-empty.json')]).issues.some((issue) => issue.code === 'spatial-source'));
    run(['layout', 'example', '--spatial', '--out', f('spatial.json')]);
    assert.deepEqual(run(['layout', 'read', f('spatial.json')]), spatial);
    const catalog3d = run(['layout', 'modules']);
    assert.ok(catalog3d.kinds.rise && catalog3d.kinds.custom);
    const { modules } = run(['layout', 'modules', f('spatial.json')]);
    const rise = modules.find((module) => module.id === 'rise');
    assert.equal(rise.ports.outputs.find((port) => port.name === 'east').target.y, rise.ports.input.position.y + 1);
    assert.deepEqual(rise.ports.outputs.find((port) => port.name === 'east').linkedTo, ['upper']);
    const spatialCheck = run(['layout', 'check', f('spatial.json')]);
    assert.equal(spatialCheck.valid, true, JSON.stringify(spatialCheck.issues));
    const arrivals = spatialCheck.arrivals.map(({ module, tick }) => [module.id, tick]).sort();
    assert.deepEqual(arrivals, [['later', 4], ['lower', 2], ['upper', 2]]);
    const savedEntry = run(['layout', 'library', 'save', '跨层', f('spatial.json')]);
    assert.equal(run(['layout', 'library', 'list']).revision, savedEntry.revision);
    run(['layout', 'library', 'save-as', '跨层', '跨层副本']);
    assert.deepEqual(run(['layout', 'library', 'show', '跨层副本']), spatial);
    run(['layout', 'library', 'export', '跨层副本', f('spatial-shared.json')]);
    assert.deepEqual(run(['layout', 'read', f('spatial-shared.json')]), spatial);
    run(['layout', 'library', 'map', '跨层副本', '{"lower":1}', f('spatial-bound.json')]);
    const bound = run(['layout', 'read', f('spatial-bound.json')]) as SpatialLayout;
    assert.equal(bound.modules.find((module) => module.id === 'lower').track, 1);
    run(['layout', 'library', 'import', '跨层绑定', f('spatial-bound.json')]);
    run(['layout', 'library', 'map', '跨层绑定', '{"lower":"*"}', f('spatial-unbound.json')]);
    assert.deepEqual(run(['layout', 'read', f('spatial-unbound.json')]), spatial);
    run(['layout', 'library', 'map', '跨层', '{"start":0}', f('not-note.json')], /音符模块/);
    assert.ok(!existsSync(f('not-note.json')));

    const spatialOps = [
      { op: 'track.add', name: '低层' },
      { op: 'clip.add', track: 1, start: 0, end: 12 },
      { op: 'clip.add', track: 2, start: 0, end: 12 },
      { op: 'note.add', track: 1, t: 0, midi: 60 },
      { op: 'note.add', track: 2, t: 0, midi: 64 },
      { op: 'note.add', track: 1, t: 2, midi: 67 },
    ];
    json('spatial-ops.json', spatialOps);
    const source = run(['edit', f('a.rsn'), '--ops', f('spatial-ops.json'), '--out', f('spatial-source.rsn')]);
    const previewLayout = ['layout', 'preview', f('spatial-source.rsn'), '--rule', f('spatial-bound.json')];
    const shown = run(previewLayout);
    assert.equal(shown.valid, true, JSON.stringify(shown.issues));
    assert.equal(shown.latency, 2);
    const savedLayout = ['layout', 'apply', ...previewLayout.slice(2), '--out', f('spatial-score.rsn')];
    run([...savedLayout, '--revision', 'stale'], /版本/);
    assert.ok(!existsSync(f('spatial-score.rsn')));
    run([...savedLayout, '--revision', source.revision]);
    assert.deepEqual(run(['layout', 'read', f('spatial-score.rsn')]), bound);
    assert.equal(run(['inspect', f('spatial-score.rsn')]).buildLayout, 'spatial');
    run(['build', 'plan', f('spatial-score.rsn'), '--out', f('spatial-plan.json')]);
    const frozen = run(['build', 'plan', f('spatial-plan.json')]);
    const notes3d = frozen.blocks.filter((block) => block.id === 'note_block').sort((a, b) => a.y - b.y || a.t - b.t);
    assert.equal(frozen.layout, 'spatial');
    assert.deepEqual(notes3d.map(({ r, t }) => [r, t]), [[1, 0], [0, 0], [0, 2]]);
    assert.ok(notes3d[0].y < notes3d[1].y && notes3d[1].y === notes3d[2].y);
    run(['build', 'export', f('spatial-plan.json'), '--out', f('spatial.nbt')]);
    const materialized = readStructureNBT(gunzipSync(readFileSync(f('spatial.nbt')))) as unknown as {
      blocks: { pos: number[]; state: number }[];
      palette: { Name: string; Properties?: Record<string, string> }[];
    };
    const byPosition = new Map(frozen.blocks.map((block) => [[block.x, block.y, block.z].join(','), block]));
    assert.deepEqual(materialized.blocks.map(({ pos, state }) => {
      const { Name, Properties = {} } = materialized.palette[state];
      return { pos, id: Name.slice(10), props: { ...Properties } };
    }), materialized.blocks.map(({ pos }) => {
      const { id, props } = byPosition.get(pos.join(',')) as { id: string; props: Record<string, string> };
      return { pos, id, props };
    }));
    assert.equal(materialized.blocks.length, frozen.blocks.length);
    for (const ext of ['litematic', 'schem', 'mcfunction'])
      run(['build', 'export', f('spatial-plan.json'), '--out', f('spatial.' + ext)]);
    const commands3d = readFileSync(f('spatial.mcfunction'), 'utf8');
    for (const { x, y, z } of notes3d)
      assert.ok(commands3d.includes(`setblock ~${x} ~${y} ~${z} minecraft:note_block[`));
    const bundle3d = run(['build', 'bundle', f('spatial-score.rsn'), '--out', f('spatial-bundle.zip')]);
    assert.deepEqual(unzipSync(readFileSync(bundle3d.out))['structure.nbt'], new Uint8Array(readFileSync(f('spatial.nbt'))));
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    mkdirSync(f('profile/versions'), { recursive: true });
    json('profile/versions/26.1.2.json', {
      version: '26.1.2', textureSchema: 1,
      images: Object.fromEntries(
        ['stone', 'smooth_stone', 'redstone_dust_line0', 'repeater', 'dirt', 'note_block'].map(id => [id, png]),
      ),
    });
    run(['build', 'preview', f('spatial-plan.json'), '--out', f('spatial-preview.html')]);
    const html = readFileSync(f('spatial-preview.html'), 'utf8');
    assert.ok(html.includes(JSON.stringify(notes3d[0])) && html.includes(JSON.stringify(notes3d[1])));
    run(['build', 'check', f('spatial-score.rsn'), '--width', '48'], /切换/);
    assert.equal(run(['build', 'plan', f('spatial-score.rsn'), '--layout', 'straight']).layout, 'straight');
    run(['build', 'configure', f('spatial-score.rsn'), '--layout', 'snake', '--out', f('spatial-default.rsn')]);
    assert.equal(run(['inspect', f('spatial-default.rsn')]).buildSpatial, undefined);
    run(['layout', 'clear', f('spatial-score.rsn'), '--out', f('spatial-cleared.rsn')]);
    assert.equal(run(['inspect', f('spatial-cleared.rsn')]).buildSpatial, undefined);

    const overlap = structuredClone(bound);
    Object.assign(overlap.modules.find((module) => module.id === 'upper'), { x: 0, y: 2, z: 0 });
    json('spatial-patch.json', { modules: overlap.modules });
    run(['layout', 'edit', f('spatial-bound.json'), '--patch', f('spatial-patch.json'), '--out', f('spatial-overlap.json')]);
    const collision = run(['layout', 'check', f('spatial-overlap.json')]);
    assert.equal(collision.valid, false);
    for (const code of ['spatial-occupied', 'spatial-port'])
      assert.ok(collision.issues.some((issue) => issue.code === code && Number.isInteger(issue.y) && issue.path?.startsWith('$.')));
    const denied = run(['layout', 'apply', f('spatial-source.rsn'), '--rule', f('spatial-overlap.json'), '--out', f('overlap.rsn')], /issues/);
    assert.ok(denied.issues.some((issue) => issue.code === 'spatial-occupied'));
    assert.ok(!existsSync(f('overlap.rsn')));
    assert.ok(run(['layout', 'preview', f('b.rsn'), '--rule', f('spatial.json')]).issues.some((issue) => issue.code === 'spatial-timing'));
    frozen.blocks.find((block) => block.id === 'repeater').props.delay = '4';
    json('spatial-tampered.json', frozen);
    assert.equal(run(['build', 'diagnose', f('spatial-tampered.json')]).valid, false);
    run(['build', 'export', f('spatial-tampered.json'), '--out', f('denied.nbt')], /布局|方块/);
    assert.ok(!existsSync(f('denied.nbt')));

    // 合成结构的真实 NBT 经复用入口转换，再放进三维项目。
    const pieceBlocks = [
      { x: 0, y: 0, z: 0, id: 'stone', props: {} },
      { x: 1, y: 0, z: 0, id: 'stone', props: {} },
      { x: 0, y: 1, z: 0, id: 'repeater', props: { facing: 'west', delay: '2', locked: 'false', powered: 'false' } },
      { x: 1, y: 1, z: 0, id: 'redstone_wire', props: { east: 'side', west: 'side', north: 'none', south: 'none', power: '0' } },
    ];
    const planar = run(['build', 'plan', f('w.rsn')]);
    const [tile] = writeIntroStructures({ blocks: pieceBlocks, size: { x: 2, y: 2, z: 1 } }, planar);
    writeFileSync(f('repeater.nbt'), gzipSync(tile.bytes));
    writeFileSync(f('repeater-raw.nbt'), tile.bytes);
    run(['layout', 'import-structure', f('repeater.nbt'), '--name', '两刻', '--out', f('piece.json')]);
    const piece = JSON.parse(readFileSync(f('piece.json'), 'utf8'));
    assert.deepEqual([piece.name, piece.blocks.length, piece.delay], ['两刻', 4, 2]);
    assert.deepEqual(piece.input, { x: 0, y: 0, z: 0 });
    assert.deepEqual(piece.output, { x: 1, y: 0, z: 0 });
    assert.deepEqual(run(['layout', 'import-structure', f('repeater-raw.nbt'), '--name', '两刻']), piece);
    const [unsupportedTile] = writeIntroStructures({
      blocks: [...pieceBlocks, { x: 0, y: 0, z: 1, id: 'note_block', props: {} }],
      size: { x: 2, y: 2, z: 2 },
    }, planar);
    writeFileSync(f('unsupported.nbt'), gzipSync(unsupportedTile.bytes));
    run(['layout', 'import-structure', f('unsupported.nbt'), '--out', f('unsupported.json')], /模块含有未支持的方块/);
    assert.ok(!existsSync(f('unsupported.json')));
    json('piece-layout.json', {
      version: 1, unit: 'redstone-tick',
      modules: [
        { id: 'start', kind: 'start', x: 0, y: 2, z: 0, rotation: 1 },
        { id: 'gate', kind: 'custom', x: 0, y: 2, z: 2, rotation: 1, piece },
        { id: 'end', kind: 'note', x: 0, y: 2, z: 4, rotation: 1, delay: 1 },
      ],
      links: [{ from: 'start', port: 'east', to: 'gate' }, { from: 'gate', port: 'east', to: 'end' }],
    });
    const pieceCheck = run(['layout', 'check', f('piece-layout.json')]);
    assert.equal(pieceCheck.valid, true, JSON.stringify(pieceCheck.issues));
    assert.equal(pieceCheck.arrivals[0].tick, 3);
    assert.ok(pieceCheck.issues.some((issue) => issue.level === 'warning' && issue.code === 'spatial-unverified'));
    assert.equal(pieceCheck.blocks.find((block, index) =>
      pieceCheck.owners[index] === 'gate' && block.id === 'repeater').props.facing, 'north');
    run(['layout', 'library', 'save', '带自制模块', f('piece-layout.json')]);
    run(['layout', 'library', 'export', '带自制模块', f('piece-reused.json')]);
    json('piece-ops.json', [spatialOps[1], spatialOps[3]]);
    run(['edit', f('a.rsn'), '--ops', f('piece-ops.json'), '--out', f('piece-source.rsn')]);
    run(['layout', 'apply', f('piece-source.rsn'), '--rule', f('piece-reused.json'), '--out', f('piece-score.rsn')]);
    run(['build', 'plan', f('piece-score.rsn'), '--out', f('piece-plan.json')]);
    const unannotated = JSON.parse(readFileSync(f('piece-plan.json'), 'utf8'));
    delete unannotated.issues;
    json('piece-unannotated.json', unannotated);
    const piecePlan = run(['build', 'diagnose', f('piece-unannotated.json')]);
    assert.equal(piecePlan.valid, true, JSON.stringify(piecePlan.issues));
    assert.equal(piecePlan.latency, 3);
    assert.ok(piecePlan.issues.some((issue) => issue.code === 'spatial-unverified' && issue.level === 'warning'));
    run(['build', 'export', f('piece-plan.json'), '--out', f('piece-result.nbt')]);
    assert.ok(existsSync(f('piece-result.nbt')));

    // 音色：本地单音、多录音层、目录、试听、打包与安装
    const catalog = run(['samples', 'catalog']);
    const horn = catalog.find((item: { key: string }) => item.key === 'p1-iowa-horn');
    assert.deepEqual(
      horn.zones.map((zone: { root: number }) => zone.root).sort((a: number, b: number) => a - b),
      Array.from({ length: 44 }, (_, i) => 34 + i),
    );
    const strum = catalog.find((item: { key: string }) => item.key === 'recorded-acoustic-open-strum');
    assert.ok(strum.zones.some((zone: { root: number; layer: { articulation: string } }) =>
      zone.root === 40 && zone.layer.articulation === 'strum-all-strings',
    ));
    run(['samples', 'cache', '--public', 'recorded-iowa-steinway-b', '--roots', '21'], /缺少实录/);
    const iowa = catalog.find((item: { key: string }) => item.key === 'recorded-iowa-steinway-b');
    assert.equal(iowa.zones.length, 257);
    assert.equal(new Set(iowa.zones.map((zone: { root: number }) => zone.root)).size, 87);
    assert.ok(iowa.zones.every((zone: { sha256: string; source: string }) =>
      /^[a-f0-9]{64}$/.test(zone.sha256) && zone.source.startsWith('https://'),
    ));
    assert.ok(iowa.zones.every((zone: { source: string }) =>
      zone.source.startsWith('https://theremin.music.uiowa.edu/')));
    assert.match(iowa.license, /不在 RSNote 商业授权范围内/);
    const recommended = catalog.filter((item: { recommended?: boolean }) => item.recommended);
    assert.deepEqual(recommended.map((item: { key: string; license: string }) => [item.key, item.license]),
      [['recorded-meta-piano', 'CC0 1.0']]);
    assert.equal(recommended[0].zones.length, 352);
    // 每个条目都带结构化许可字段；tonejs 标出处不明。
    assert.ok(catalog.every((item: { credit: { license: string; source: string; pinned: string } }) =>
      item.credit.license && item.credit.source.startsWith('https://') && item.credit.pinned));
    assert.equal(recommended[0].credit.license, 'CC0-1.0');
    assert.equal(iowa.credit.license, '声明');
    assert.equal(iowa.credit.commercial, '待确认');
    assert.equal(catalog.find((item: { key: string }) => item.key === 'piano').credit.origin, '出处不明');
    assert.ok(!catalog.find((item: { key: string }) => item.key === 'piano').recommended);
    run(['samples', 'cache', '--public', 'recorded-meta-piano', '--roots', '20'], /缺少实录/);
    const folk = run(['samples', 'gaps']);
    assert.deepEqual(
      folk.map(({ key, slot, takes }: { key: string; slot: string; takes: number }) => [key, slot, takes]),
      [['folk-erhu', 'pling', 13], ['folk-dizi', 'flute', 18], ['folk-guzheng', 'guitar', 2], ['folk-pipa', 'harp', 8]],
    );
    assert.deepEqual(
      folk[1].covered.articulations.flutter,
      [67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84, 86, 93],
    );
    assert.ok(folk.every(({ missing }: { missing: string[] }) => missing.length > 0));
    assert.equal(run(['samples', 'gaps', 'folk-erhu'])[0].key, 'folk-erhu');
    run(['samples', 'gaps', 'folk-unknown'], /没有名为.*folk-unknown/);
    mkdirSync(f('empty-recordings'));
    run(['samples', 'fetch', 'folk-erhu', '--from', 'empty-recordings', '--out', 'folk.zip'], /--from.*缺少/);
    assert.ok(!existsSync(f('folk.zip')));
    run(['samples', 'prepare-meta-piano', '--root', '20', '--out', 'meta.zip'], /MIDI.*21–108/);
    writeFileSync(f('wrong-archive.zip'), '原档校验测试');
    run(['samples', 'prepare-meta-piano', '--root', '21', '--from', 'wrong-archive.zip', '--out', 'meta.zip'], /原版 Meta Piano WAV ZIP/);
    assert.ok(!existsSync(f('meta.zip')));
    writeFileSync(f('meta.zip'), '保留现有内容');
    run(['samples', 'prepare-meta-piano', '--root', '21', '--out', 'meta.zip'], /已存在/);
    assert.equal(readFileSync(f('meta.zip'), 'utf8'), '保留现有内容');
    const metaArchive = process.env.RSNOTE_CLI_META_ARCHIVE;
    if (metaArchive) {
      const args = ['samples', 'prepare-meta-piano', '--from', resolve(metaArchive)];
      const meta = run([...args, '--root', '21', '--out', 'meta-a0.zip']);
      assert.equal(meta.root, 21);
      assert.equal(meta.source.via, 'from-archive');
      assert.equal(meta.sha256, hash(readFileSync(meta.out)));
      assert.deepEqual(meta.takes.map((take: { velocity: [number, number] }) => take.velocity),
        [[0, 0.25], [0.25, 0.5], [0.5, 0.75], [0.75, 1]]);
      run(['samples', 'import', 'b.rsn', '--file', 'meta-a0.zip', '--out', 'meta-a0.rsn']);
      for (const [i, take] of meta.takes.entries()) {
        const preview = run(['samples', 'preview', 'meta-a0.rsn', '--voice', 'harp', '--midi', '21',
          '--articulation', 'natural', '--velocity', String((take.velocity[0] + take.velocity[1]) / 2),
          '--out', `meta-a0-${i}.wav`]);
        assert.equal(preview.kind, 'recording');
        assert.equal(preview.shift, 0);
        assert.equal(preview.sample.sha256, take.sha256);
        riff(`meta-a0-${i}.wav`);
      }
      run([...args, '--root', '34', '--out', 'meta-oversize.zip'], /超过 4 MiB/);
      assert.ok(!existsSync(f('meta-oversize.zip')));
    }
    run(['samples', 'status']);
    const tone = readFileSync(f('b.wav'));
    writeFileSync(f('tone.wav'), tone);
    assert.equal(
      run(['samples', 'add', 'b.rsn', '--voice', 'harp', '--file', 'tone.wav', '--root', '60', '--license', '测试', '--out', 'sa.rsn']).out,
      f('sa.rsn'),
    );
    assert.equal(run(['samples', 'list', f('sa.rsn')]).length, 1);
    // 署名：自备音频照抄 --license，导出 WAV 时旁边附同名 .CREDITS.txt。
    const credits = run(['samples', 'credits', f('sa.rsn')]);
    assert.deepEqual(credits.credits.map((c: { key: string; voices: string[] }) => [c.key, c.voices]), [['own', ['harp']]]);
    assert.match(credits.text, /自备音频，RSNote 未核查授权[\s\S]*测试/);
    assert.equal(run(['samples', 'credits', f('sa.rsn'), '--out', 'sa-credits.txt']).out, f('sa-credits.txt'));
    assert.match(readFileSync(f('sa-credits.txt'), 'utf8'), /Sound credits/);
    run(['samples', 'credits', f('sa.rsn'), '--out', 'sa-credits.json'], /\.txt/);
    const wavCredits = run(['export', f('sa.rsn'), '--out', 'sa.wav']);
    assert.equal(wavCredits.credits, f('sa.CREDITS.txt'));
    assert.match(readFileSync(f('sa.CREDITS.txt'), 'utf8'), /测试/);
    // 一步换成录音乐器：b.rsn 只有一条轨，本轨的乐器位没人共用，就地换掉，音高不变。
    const before = run(['inspect', f('b.rsn'), '--track', '1']).notes.map((n: { midi: number }) => n.midi);
    const moved = run(['samples', 'add', 'b.rsn', '--track', '1', '--file', 'tone.wav', '--out', 'strack.rsn']);
    assert.deepEqual(moved.moved, { track: 1, voice: moved.samples[0].id });
    assert.equal(moved.samples[0].root, 60);
    assert.deepEqual(run(['inspect', f('strack.rsn'), '--track', '1']).notes.map((n: { midi: number }) => n.midi), before);
    run(['samples', 'add', 'b.rsn', '--track', '9', '--file', 'tone.wav', '--out', 'sx.rsn'], /有效的轨号/);
    run(['samples', 'add', 'b.rsn', '--track', '1', '--voice', 'harp', '--file', 'tone.wav', '--out', 'sx.rsn'], /不能和 --voice/);
    run(['samples', 'rename', f('sa.rsn'), '--voice', 'harp', '--name', '琴', '--out', f('sb.rsn')]);
    const pv = run(['samples', 'preview', f('sb.rsn'), '--voice', 'harp', '--midi', '62', '--out', f('sp.wav')]);
    assert.equal(pv.shift, 2);
    run(['samples', 'original', f('sb.rsn'), '--voice', 'harp', '--out', f('orig.wav')]);
    run(['samples', 'pack', f('sb.rsn'), '--out', f('voices.zip')]);
    run(['samples', 'import', f('b.rsn'), '--file', f('voices.zip'), '--out', f('si.rsn')]);
    mkdirSync(f('world'));
    run(['samples', 'install', f('sb.rsn'), '--world', f('world')], /level\.dat/);
    writeFileSync(f('world/level.dat'), '');
    const { installed } = run(['samples', 'install', 'sb.rsn', '--world', 'world']);
    assert.equal(installed, join(f('world'), 'resourcepacks', 'resources.zip'));
    const installedBytes = readFileSync(installed);
    assert.ok(unzipSync(installedBytes)['pack.mcmeta']);
    run(['samples', 'install', f('sb.rsn'), '--world', f('world')], /resources|已有|存在/);
    assert.deepEqual(readFileSync(installed), installedBytes);
    run(['samples', 'remove', f('sb.rsn'), '--voice', 'harp', '--out', f('sr.rsn')]);
    assert.equal(run(['samples', 'list', f('sr.rsn')]).length, 0);
    const layer = (file: string, articulation: string, velocity: number[]) => ({
      id: 'harp',
      root: 60,
      license: '测试',
      file,
      layer: { articulation, velocity, durationMs: [1, 6000], source: '合成' },
    });
    json('layers.json', [layer('tone.wav', 'staccato', [0, 0.49]), layer('p.wav', 'sustain', [0.5, 1])]);
    json('bad-layers.json', [{ ...layer('tone.wav', 'staccato', [0, 1]), root: 200 }]);
    run(['samples', 'map', f('b.rsn'), '--file', f('bad-layers.json'), '--dry-run'], /第 1 项无效 · root/);
    const mapped = run(['samples', 'map', f('b.rsn'), '--file', f('layers.json'), '--out', f('ml2.rsn')]);
    assert.equal(silentCount(mapped.diagnostics), 4);
    assert.equal(mapped.missingRecordings[0].missing, 4);
    assert.equal(mapped.missingRecordings[0].firstTick, 0);
    const sampleInspection = run(['inspect', f('ml2.rsn'), '--track', '1', '--end', '4']);
    assert.equal(sampleInspection.missingRecordings[0].missing, 1);
    assert.equal('diagnostics' in sampleInspection, false);
    assert.equal('diagnostics' in run(['inspect', f('ml2.rsn'), '--full']), false);
    assert.equal(silentCount(run(['adapt', 'health', f('ml2.rsn')]).diagnostics), 4);
    const trial = run(['adapt', 'loop', f('ml2.rsn'), '--start', '0', '--end', '5', '--dry-run']);
    assert.equal(trial.dryRun, true);
    assert.equal(trial.out, null);
    assert.equal(silentCount(trial.diagnostics), 4);
    assert.equal(run(['inspect', f('ml2.rsn')]).revision, mapped.revision);
    assert.equal(run(['inspect', f('b.rsn')]).missingRecordings, undefined);
    assert.equal(run(['samples', 'list', f('ml2.rsn')]).length, 2);
    run(['samples', 'preview', f('ml2.rsn'), '--voice', 'harp', '--midi', '60', '--velocity', '0.9', '--articulation', 'sustain', '--duration-ms', '300']);
    run(['samples', 'preview', f('ml2.rsn'), '--voice', 'harp', '--midi', '66', '--velocity', '0.9'], /没有这个音高的录音/);

    // 人声与音效、舞台、演出
    run(['cues', 'add', f('b.rsn'), '--file', f('tone.wav'), '--kind', 'vocal', '--tick', '4', '--out', f('cu.rsn')]);
    assert.equal(run(['cues', 'list', f('cu.rsn')]).length, 1);
    run(['cues', 'set', f('cu.rsn'), '--index', '1', '--volume', '50', '--out', f('cu2.rsn')]);
    run(['cues', 'preview', f('cu2.rsn'), '--index', '1', '--out', f('cue.wav')]);
    run(['cues', 'remove', f('cu2.rsn'), '--index', '1', '--out', f('cu3.rsn')]);
    run(['stage', 'edit', f('b.rsn'), '--add', '--kind', 'light', '--tick', '10', '--level', '8', '--out', f('st.rsn')]);
    run(['stage', 'edit', f('st.rsn'), '--set', '1', '--level', '4', '--out', f('st2.rsn')]);
    assert.equal(run(['stage', 'list', f('st2.rsn')]).events[0].level, 4);
    json('events.json', [{ t: 0, kind: 'pulse', level: 15 }]);
    run(['stage', 'edit', f('st2.rsn'), '--events', f('events.json'), '--out', f('st3.rsn')]);
    run(['stage', 'edit', f('st3.rsn'), '--remove', '1', '--dry-run']);
    run(['stage', 'export', f('st3.rsn'), '--out', f('stage.zip')]);
    const { q, patch } = rehearsal();
    json('show.rsn', { format: 'RSNote-prototype-1', project: q });
    json('layers-show.json', patch);
    const inspected=run(['show', 'inspect', f('show.rsn'), '--blocks']);
    assert.ok(inspected.blocks.length>0 && Array.isArray(inspected.locked));
    assert.equal(inspected.timebase.gameTicksPerScoreTick,2);
    run(['show', 'propose', f('show.rsn'), '--revision', q.revision, '--patch', f('layers-show.json'), '--out', f('take.json')]);
    run(['show', 'frame', f('show.rsn'), '--tick', '12', '--proposal', f('take.json'), '--out', f('frame.png')]);
    run(['show', 'review', f('show.rsn'), '--start', '0', '--end', '20', '--proposal', f('take.json')]);
    writeFileSync(f('clip.rgb'), Buffer.alloc(2 * 2 * 3 * 2, 200));
    json('screen.json', { version: 1, screen: { id: 'screen', at: [0, 0, 0], width: 4, height: 4, color: '#123456' } });
    assert.equal(
      run(['show', 'video', 'clip.rgb', '--patch', 'screen.json', '--width', '2', '--height', '2', '--start', '0', '--step', '2', '--out', 'video.json']).out,
      f('video.json'),
    );
    run(['show', 'apply', f('show.rsn'), '--proposal', f('take.json'), '--out', f('showed.rsn')]);
    json('show-config.json', { version: 1, seat: '移动' });
    const staged = run(['stage', 'export', 'showed.rsn', '--show', 'show-config.json', '--out', 'show.zip']);
    assert.equal(staged.out, f('show.zip'));
    assert.equal(staged.show.seat, '移动');
    const stageFiles = unzipSync(readFileSync(staged.out));
    assert.match(strFromU8(stageFiles['README.txt']), /演出配置 v1 · 视角 移动/);
    assert.ok(Object.keys(stageFiles).some((name) => name.endsWith('/clear.mcfunction')));
    json('calls.json', { version: 1, calls: [{ t: 0, run: 'hall:cue', stop: 'hall:clear' }] });
    run(['stage', 'export', 'showed.rsn', '--show', 'calls.json', '--dry-run'], /--allow-functions/);
    assert.equal(
      run(['stage', 'export', 'showed.rsn', '--show', 'calls.json', '--allow-functions', '--dry-run']).show.calls[0].run,
      'hall:cue',
    );

    run(['stage', 'export', f('showed.rsn'), '--show', f('none.json'), '--dry-run'], /找不到输入文件/);
    writeFileSync(f('malformed-show.json'), '{');
    run(['stage', 'export', 'showed.rsn', '--show', 'malformed-show.json', '--dry-run'], /malformed-show\.json 的 JSON 无效/);
    json('wide.json', [{ op: 'note.add', track: 1, t: 30, midi: 100, a: 0.8 }]);
    run(['edit', f('b.rsn'), '--ops', f('wide.json'), '--out', f('wide0.rsn')]);
    run(['build', 'configure', f('wide0.rsn'), '--range', 'extended', '--out', f('wide.rsn')]);
    run(['stage', 'export', 'wide.rsn', '--show', 'show-config.json', '--out', 'wide-show.zip'], /第 1 轨第 30 刻.*extended 仅由 build bundle/);
    assert.ok(!existsSync(f('wide-show.zip')));

    // 配套演出层跟随实体线路的坐标、选区和启动延迟。
    const anchor = patch.layers.find((layer) => layer.note);
    const physicalProject = {
      ...q, show: {
        ...JSON.parse(readFileSync(f('showed.rsn'), 'utf8')).project.show,
        layers: [anchor],
      },
      lyrics: [[19, 'before-window'], [25, 'sync-line'], [32, 'after-window']],
    };
    physicalProject.tracks[0].clips[0].ns.push({
      ...physicalProject.tracks[0].clips[0].ns[0], id: 'facade-123', t: 30, k: 40,
    });
    json('physical-source.rsn', { format: 'RSNote-prototype-1', project: physicalProject });
    run(['cues', 'add', 'physical-source.rsn', '--file', 'tone.wav', '--kind', 'vocal', '--tick', '26', '--out', 'physical.rsn']);
    json('physical-show.json', {
      version: 1, seat: '移动', layers: [{ id: anchor.id, kind: 'display' }], lyrics: [3, 4, 5],
      calls: [
        { t: 38, run: 'hall:outside', stop: 'hall:outside_clear' },
        { t: 51, run: 'hall:cue', stop: 'hall:clear' },
      ],
    });
    const physical = ['physical.rsn', '--start', '20', '--end', '32', '--routing', 'compact', '--layout', 'straight'];
    run(['build', 'bundle', ...physical, '--range', 'heads', '--show', 'physical-show.json', '--out', 'denied.zip'], /--allow-functions/);
    assert.ok(!existsSync(f('denied.zip')));
    for (const range of ['extended', 'heads']) {
      const wiring = [...physical, '--range', range];
      const plan = run(['build', 'plan', ...wiring]);
      const bundle = run(['build', 'bundle', ...wiring, '--show', 'physical-show.json', '--allow-functions', '--out', range + '-show.zip']);
      const { performance } = bundle;
      assert.equal(performance.notes, 0);
      assert.equal(performance.cues, 1);
      assert.equal(performance.show.lyrics, 1);
      assert.deepEqual(performance.show.calls.map((call: { t: number }) => call.t), [51]);
      const entries = unzipSync(readFileSync(bundle.out));
      assert.ok(entries['structure.nbt'] && entries['resources.zip'] && entries['performance.zip']);
      const resources = unzipSync(entries['resources.zip']);
      assert.ok(Object.keys(resources).some((name) => /^assets\/rsnote\/sounds\/clip_.*\.ogg$/.test(name)));
      const scoreTick = 2 * plan.latency + 10;
      const blocks = plan.blocks.filter((block: { id: string; noteId: string }) => block.id === 'note_block' && block.noteId === anchor.note.id);
      assert.equal(blocks.length, 1);
      const [{ x, y, z }] = blocks;
      const xyz = [x - anchor.radius, y + 1 - anchor.radius, z - anchor.radius].map((n) => '~' + n.toFixed(6)).join(' ');
      const functions = Object.entries(unzipSync(entries['performance.zip']))
        .filter(([name]) => name.endsWith('.mcfunction'))
        .map(([, data]) => strFromU8(data)).join('\n');
      assert.doesNotMatch(functions, /playsound minecraft:block\.note_block|hall:outside|before-window|after-window/);
      assert.ok(functions.includes(`matches ${scoreTick} run summon minecraft:block_display ${xyz}`));
      assert.match(functions, new RegExp(`matches ${scoreTick} run summon minecraft:text_display .*sync-line`));
      assert.ok(functions.includes(`matches ${scoreTick + 1} run function hall:cue`));
      assert.match(functions, new RegExp(`matches ${scoreTick + 2} run .*playsound rsnote:clip_`));
      assert.match(functions, /function hall:clear/);
      assert.match(strFromU8(entries['使用说明.txt']), /execute positioned X Y Z.*结构局部/);
      if (process.env.RSNOTE_CLI_EVIDENCE) {
        const dir = process.env.RSNOTE_CLI_EVIDENCE;
        mkdirSync(dir, { recursive: true });
        const out = resolve(dir, range + '-show.zip');
        writeFileSync(out, readFileSync(bundle.out));
        writeFileSync(join(dir, range + '-show.json'), JSON.stringify({ ...bundle, out }, null, 2));
      }
    }
    run(['build', 'bundle', 'b.rsn', '--range', 'vanilla', '--show', 'show-config.json', '--out', 'pure-show.zip'], /只用游戏原声/);
    assert.ok(!existsSync(f('pure-show.zip')));

    probePlaybackCli(run, home);

    // 音尾与按刻收音
    json('natural.json', [60, 64, 68, 72].map((root) => {
      const rate = 32000;
      const hz = 440 * 2 ** ((root - 69) / 12);
      const wave = Float32Array.from({ length: rate / 2 }, (_, i) =>
        0.5 * (1 - 2 * i / rate) * Math.sin(2 * Math.PI * hz * i / rate),
      );
      const file = 'tone-' + root + '.wav';
      writeFileSync(f(file), pcm(wave, rate));
      return {
        id: 'harp', root, license: '测试', file,
        layer: { articulation: 'natural', velocity: [0, 1], source: '合成' },
      };
    }));
    run(['samples', 'map', f('b.rsn'), '--file', f('natural.json'), '--out', f('nat.rsn')]);
    const conflicting = JSON.parse(readFileSync(f('natural.json'), 'utf8'));
    conflicting[1].file = conflicting[0].file;
    json('conflicting-roots.json', conflicting);
    run(['samples', 'map', 'b.rsn', '--file', 'conflicting-roots.json', '--out', 'conflicting.rsn']);
    run(['build', 'configure', 'conflicting.rsn', '--sound-mode', 'recordings', '--range', 'heads', '--out', 'conflicting-heads.rsn']);
    run(['timing', 'inspect', 'conflicting-heads.rsn'], /同一段录音被标成了不同音高/);
    run(['build', 'configure', f('nat.rsn'), '--sound-mode', 'recordings', '--range', 'heads', '--out', f('heads.rsn')]);
    const timing = run(['timing', 'inspect', 'heads.rsn', '--release', 'exact', '--notes']);
    assert.equal(timing.summary.notes, 4);
    assert.equal(timing.summary.recordings, 4);
    assert.deepEqual(timing.notes.map((note: { t: number }) => note.t), [0, 4, 8, 12]);
    run(['timing', 'inspect', 'heads.rsn', '--start', '0', '--start', '4'], /重复参数 --start/);
    run(['timing', 'configure', f('heads.rsn'), '--release', 'exact', '--out', f('exact.rsn')]);
    assert.equal(run(['inspect', f('exact.rsn'), '--full']).project.buildRelease, 'exact');
    const handoff = run(['timing', 'handoff', f('exact.rsn'), '--out', f('timing.json')]);
    assert.equal(handoff.format, 'RSNote-timing-1');
    assert.equal(JSON.parse(readFileSync(handoff.out, 'utf8')).notes.length, 4);
    run(['timing', 'render', f('exact.rsn'), '--out', f('timing.wav')]);
    riff('timing.wav');
    run(['timing', 'render', f('b.rsn'), '--out', f('none.wav')], /没有实录音/);

    // A free mechanism works with and without a score, independently of layout validation.
    probeStructureCli(run, home);
    const scoreLayout = run(['structure', 'inspect', f('exact.rsn')]).structure;
    assert.ok(scoreLayout.ports.some((port) => port.kind === 'note' && port.tick === 4));
    assert.ok(scoreLayout.blocks.some((block) => block.id === 'minecraft:player_head' && block.nbt.value.note_block_sound.value.startsWith('rsnote:')));
    run(['build', 'plan', f('exact.rsn'), '--out', f('free-blueprint.json')]);
    assert.deepEqual(run(['structure', 'inspect', f('free-blueprint.json')]).structure, scoreLayout);
    const timingSource = JSON.parse(readFileSync(handoff.out, 'utf8'));
    json('free-score-ops.json', [
      { op: 'paste', file: 'free-blueprint.json', at: { x: 120, y: 0, z: 0 } },
      { op: 'timing', file: 'timing.json', positions: [{ noteId: timingSource.notes[1].noteId, at: { x: 2, y: 3, z: 1 }, name: '机械音符' }] },
      { op: 'set', blocks: [{ x: 120, y: 2, z: 0, id: 'minecraft:observer', props: { facing: 'east', powered: 'false' } }] },
    ]);
    run(['structure', 'edit', f('free-mechanism.json'), '--ops', f('free-score-ops.json'), '--out', f('free-score.json')]);
    const combined = run(['structure', 'inspect', f('free-score.json')]).structure;
    assert.ok(combined.ports.some((port) => port.name === '机械音符' && port.noteId === timingSource.notes[1].noteId && port.tick === 4));
    assert.ok(combined.ports.some((port) => port.kind === 'note' && port.x >= 120 && port.tick === 4));
    assert.deepEqual(run(['structure', 'inspect', f('free-score.json'), '--at', '120,2,0']).block.id, 'minecraft:observer');
    const head = combined.blocks.find((block) => block.id === 'minecraft:player_head');
    const combinedWrite = ['structure', 'world-write', f('free-source-world'), f('free-score.json'),
      '--at', '-17,0,-16', '--overwrite', '--create-empty-chunks'];
    const combinedWorld = f('free-score-world');
    const combinedDraft = run([...combinedWrite, '--dry-run']);
    assert.deepEqual(combinedDraft.blocked, []);
    assert.equal(run([...combinedWrite, '--revision', combinedDraft.fingerprint, '--out', combinedWorld]).verified, true);
    const headPosition = `${head.x - 17},${head.y},${head.z - 16}`;
    const heard = run(['structure', 'world-read', combinedWorld, '--from', headPosition, '--to', headPosition]).structure.blocks[0];
    assert.equal(heard.id, 'minecraft:player_head');
    assert.deepEqual(heard.nbt.value.note_block_sound, head.nbt.value.note_block_sound);
    run(['layout', 'library', 'save', '自由机关', f('free-score.json')]);
    assert.deepEqual(run(['layout', 'library', 'show', '自由机关']), combined);
    run(['layout', 'library', 'map', '自由机关', '{"机械音符":1}', f('free-remapped.json')]);
    assert.equal(run(['structure', 'inspect', f('free-remapped.json'), '--at', '2,3,1']).ports.find((port) => port.name === '机械音符').track, 1);
    run(['layout', 'library', 'export', '自由机关', f('free-library-export.json')]);
    run(['layout', 'library', 'import', '自由机关副本', f('free-library-export.json')]);
    const freeLibraryRevision = run(['layout', 'library', 'list']).revision;
    run(['layout', 'library', 'replace', '自由机关副本', f('free-remapped.json'), freeLibraryRevision]);
    assert.deepEqual(run(['layout', 'library', 'show', '自由机关副本']), JSON.parse(readFileSync(f('free-remapped.json'), 'utf8')));

    // 整曲适配与原曲、分离
    json('health.json', [
      { op: 'clip.add', track: 1, start: 0, end: 16 },
      { op: 'note.add', track: 1, t: 7, midi: 60 },
      { op: 'note.add', track: 1, t: 9, midi: 74 },
    ]);
    const healthWrite = run(['edit', f('a.rsn'), '--ops', f('health.json'), '--out', f('health.rsn')]);
    const health = run(['adapt', 'health', f('health.rsn')]);
    const melody = run(['inspect', f('health.rsn'), '--track', '1']).notes;
    assert.equal(health.counts.leap, 1);
    const leap = health.issues[0];
    assert.equal(healthWrite.diagnostics.listen, 1);
    assert.equal(healthWrite.diagnostics.examples[0].noteId, leap.noteId);
    assert.equal(healthWrite.diagnostics.examples[0].message, leap.message);
    assert.equal(leap.reason, undefined);
    assert.equal(leap.category, undefined);
    assert.equal(leap.level, 'listen');
    assert.deepEqual([leap.type, leap.t, leap.track, leap.noteId], ['leap', 9, 1, melody[1].id]);
    assert.match(leap.message, /C4.*D5.*升 14 个半音/);
    assert.deepEqual(leap.detail, {
      kind: 'leap',
      from: { id: melody[0].id, t: 7, k: melody[0].k, i: melody[0].i },
      to: { id: melody[1].id, t: 9, k: melody[1].k, i: melody[1].i },
      semitones: 14,
    });
    run(['adapt', 'import', f('b.rsn'), '--file', f('b.mid'), '--voice', 'flute', '--dry-run']);
    run(['adapt', 'fit', f('b.rsn'), '--pitch', '2', '--out', f('fit.rsn')]);
    run(['adapt', 'ref', f('r.rsn'), '--speed', '1', '--pitch', '1', '--dry-run']);
    run(['adapt', 'loop', f('b.rsn'), '--start', '0', '--end', '8', '--out', f('loop.rsn')]);
    run(['stems', f('r.rsn'), '--stem', 'melody', '--out', f('stem.wav')]);
    riff('stem.wav');

    // 本机作品库
    const shared = run(['community', 'add', f('b.rsn'), '--author', '甲', '--license', 'CC BY 4.0', '--template']);
    assert.equal(run(['community', 'list', '--template']).items[0].id, shared.id);
    run(['community', 'favorite', shared.id]);
    run(['community', 'comment', shared.id, '--author', '乙', '--text', '好']);
    assert.equal(run(['community', 'show', shared.id]).comments.length, 1);
    run(['community', 'preview', shared.id, '--out', f('cp.wav')]);
    riff('cp.wav');
    run(['community', 'download', shared.id, '--out', f('cd.rsn')]);
    run(['community', 'open', shared.id]);
    run(['community', 'remove', shared.id], /confirm/);
    run(['community', 'remove', shared.id, '--confirm']);

    // 反馈问题：内容与桌面相同，出错记录去掉临时目录等路径，不读工程。
    run(['feedback', '--kind', 'nope'], /反馈类型可选/);
    const plain = run(['feedback']);
    assert.equal(plain.kind, 'broken');
    assert.equal(plain.log, '');
    const feedback = run(['feedback', '--kind', 'install', '--log']);
    const query = new URL(feedback.url).searchParams;
    assert.equal(query.get('template'), 'install.yml');
    assert.equal(query.get('environment'), feedback.environment);
    assert.match(feedback.log, /命令行 community：.*confirm/);
    assert.match(feedback.log, /命令行 feedback：反馈类型可选/);
    assert.ok(!feedback.text.includes(home) && !feedback.url.includes(encodeURIComponent(home)));
    assert.ok(!feedback.log.includes(basename(home)), feedback.log);
    void s;

    // 覆盖核对：命令表中每个入口都已实际成功运行，或在 unprobed 写明理由。
    const expected = [...surface.keys(), ...directCommands].map((k) => (k === 'assets' ? 'assets' : k));
    const lost = expected.filter((k) => !ran.has(k) && !Object.hasOwn(unprobed, k) && !guarded.has(k));
    assert.deepEqual(lost, [], '以下入口未被实际运行，请补探针或在 unprobed 写明理由');
    assert.deepEqual(Object.keys(unprobed).filter((k) => ran.has(k)), [], 'unprobed 中的入口已有探针，请删除');
    for (const [command, guards] of Object.entries(guardedCommands)) {
      assert.ok(expected.includes(command), `${command} 未登记或已删除`);
      assert.deepEqual([...guarded.get(command) ?? []].sort(), guards.map((guard) => guard.source).sort(), command);
    }
  } finally {
    const dir = resolve('test-output/cli-coverage');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'report.json'),
      JSON.stringify(
        {
          ran: Object.fromEntries(ran),
          guarded: Object.fromEntries([...guarded].map(([command, guards]) => [command, [...guards]])),
          unprobed,
          runs: log.map((r) => ({
            ...r,
            args: r.args.map((x) => x.replaceAll(home, '<tmp>')),
            ...(r.error ? { error: r.error.replaceAll(JSON.stringify(home).slice(1, -1), '<tmp>') } : {}),
          })),
        },
        null,
        1,
      ),
    );
    rmSync(home, { recursive: true, force: true });
  }
});
