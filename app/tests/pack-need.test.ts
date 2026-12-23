import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import { packLabel, packNeed, packReport, vanillaLabel } from '../domain/pack-need.ts';
import { licenseNotices } from '../domain/sound-license.ts';
import { sampleProject } from '../domain/sample.js';
import { threeRouteProject } from './playback-circuit-fixture.ts';
import { blank, clip, note, track, uid } from '../domain/score.js';

test('借用方块和头颅：需要资源包，逐轨给原因', () => {
  const q = threeRouteProject();
  const status = packNeed(q);
  assert.equal(status.label, packLabel);
  assert.equal(status.message, '需要资源包：借用方块 2 个音 · 头颅 1 个音');
  assert.deepEqual(status.reasons.map((r) => [r.code, r.count]), [['base', 2], ['head', 1]]);
  assert.equal(status.tracks[0]?.message, '本轨需要资源包：借用方块 2 个音 · 头颅 1 个音');
});

test('有音在游戏里不响：不写「原版可用」，直接说几个音不响', () => {
  const q = { ...threeRouteProject(), buildSoundScheme: 'vanilla' as const };
  const status = packNeed(q);
  assert.equal(status.label, '3 个音不响');
  assert.equal(status.needsPack, false);
  assert.equal(status.message, '3 个音不响：超出原版音域（25 个音）');
  assert.equal(status.tracks[0]?.message, '本轨 3 个音不响：超出原版音域（25 个音）');
  assert.deepEqual(status.silent.map((s) => s.t), status.silent.map((s) => s.t).toSorted((a, b) => a - b));
  const { silent } = packReport(q).pack;
  assert.deepEqual([silent.count, silent.track, silent.noteId], [3, 1, status.silent[0].noteId]);
  // 把这些音删掉，就是原版可用。
  const quiet = new Set(status.silent.map((s) => s.noteId));
  const tracks = q.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, ns: c.ns.filter((n) => !quiet.has(n.id)) })) }));
  const clean = packNeed({ ...q, tracks });
  assert.equal(clean.label, vanillaLabel);
  assert.equal(clean.message, '原版可用：只放结构就能听到这些声音');
  assert.equal('silent' in packReport({ ...q, tracks }).pack, false);
  // 静音轨不进游戏，不算不响。
  assert.equal(packNeed({ ...q, tracks: q.tracks.map((t) => ({ ...t, mute: true })) }).silent.length, 0);
});

test('一部分不响、其余要资源包：两件事都说，不响在前', () => {
  const q = { ...threeRouteProject(), buildSoundScheme: 'custom' as const };
  const [first] = q.tracks[0].clips[0].ns;
  Object.assign(first, { k: 40, soundRoute: 'vanilla' });
  const status = packNeed(q);
  assert.equal(status.label, '1 个音不响');
  assert.equal(status.needsPack, true);
  assert.match(status.message, /^1 个音不响：超出原版音域（25 个音）。其余需要资源包：/);
});

test('人声音效和舞台演出算在全曲，只用游戏原声时不算', () => {
  const q = {
    ...blank(), revision: uid(), name: '人声', gameVersion: '26.1.2', buildSoundScheme: 'auto' as const,
    tracks: [{ ...track('旋律', 0), clips: [clip(0, 20, [note(0, 0, 12)])] }],
    cues: [{ t: 0 }, { t: 5 }], stage: [{ t: 2, kind: 'light', level: 15 }],
  };
  const status = packNeed(q);
  assert.equal(status.message, '需要资源包：人声和音效 2 段 · 舞台演出 1 处');
  assert.equal(status.tracks[0]?.needsPack, false);
  assert.equal(packNeed({ ...q, buildSoundScheme: 'vanilla' }).needsPack, false);
});

test('旧版设置：工程音色换了声音的乐器整首要资源包', () => {
  const q = {
    ...blank(), revision: uid(), name: '旧', gameVersion: '26.1.2',
    tracks: [{ ...track('旋律', 0), clips: [clip(0, 20, [note(0, 0, 12), note(4, 0, 14)])] },
      { ...track('低音', 1), clips: [clip(0, 20, [note(0, 1, 12)])] }],
    samples: [{ id: 'harp', name: '钢琴', file: 'p.wav', source: '本地文件', license: '', original: 'AAAA', ogg: 'T2dnUw==', sha256: '0'.repeat(64) }],
  };
  const status = packNeed(q as never);
  assert.equal(status.message, '需要资源包：换了声音的乐器 2 个音');
  assert.deepEqual(status.tracks.map((t) => t?.label), [packLabel, vanillaLabel]);
});

test('示例曲《山谷来信》原版可用，不用 TimGM6mb', () => {
  const p = sampleProject();
  assert.equal(packNeed({ ...p, gameVersion: '26.1.2', revision: uid() }).needsPack, false);
  assert.deepEqual(licenseNotices(p as never), []);
  // 官方示例和社区样例文件里都没有 TimGM6mb。
  for (const dir of ['../../docs/examples', '../../community'].map((d) => join(import.meta.dirname, d))) {
    const walk = (folder: string): string[] =>
      readdirSync(folder, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(join(folder, e.name)) : [join(folder, e.name)]);
    for (const file of walk(dir)) assert.doesNotMatch(readFileSync(file, 'latin1'), /timgm6mb/i, file);
  }
});

test('检测到 TimGM6mb：说明 GPL-2.0 和影响', () => {
  const q = { samples: [{ id: 'harp', name: '弦乐', source: '本机 TimGM6mb.sf2', license: 'GPL-2.0', file: 'a.wav' },
    { id: 'bass', name: '低音', source: '本机 TimGM6mb.sf2', license: 'GPL-2.0', file: 'b.wav' }] };
  const [notice] = licenseNotices(q);
  assert.equal(notice.license, 'GPL-2.0');
  assert.deepEqual(notice.voices, ['harp', 'bass']);
  assert.equal(notice.message, '这首用了 TimGM6mb 音色（GPL-2.0），不建议商用');
  assert.match(notice.fix, /GPL-2\.0 全文和版权声明/);
  assert.deepEqual(packReport({ ...blank(), name: 'x', tracks: [], ...q } as never).licenseNotices, [notice]);
});

test('CLI inspect 和 build 返回同一判定和原因', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'rsnote pack-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const cli = join(cwd, 'main.cjs');
  buildSync({ entryPoints: [join(import.meta.dirname, '../cli/main.js')], bundle: true, platform: 'node',
    format: 'cjs', loader: { '.md': 'text' }, outfile: cli, logLevel: 'silent' });
  const call = (args: string[]) => {
    const r = spawnSync(process.execPath, [cli, ...args, '--json'], { windowsHide: true, cwd, encoding: 'utf8',
      env: { ...process.env, RSNOTE_PROFILE: join(cwd, 'profile') } });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    return JSON.parse(r.stdout);
  };
  const project = { ...threeRouteProject(), samples: [] };
  writeFileSync(join(cwd, 'a.rsn'), JSON.stringify({ format: 'RSNote-prototype-1', schema: 1, project }));
  const expected = packNeed(project);
  const info = call(['inspect', 'a.rsn']);
  assert.equal(info.pack.status, '需要资源包');
  assert.equal(info.pack.message, expected.message);
  assert.deepEqual(info.pack.tracks[0], { track: 1, status: '需要资源包', needsPack: true,
    message: expected.tracks[0]!.message, reasons: expected.tracks[0]!.reasons });
  assert.deepEqual(info.licenseNotices, []);
  const bundle = call(['build', 'bundle', 'a.rsn', '--out', 'a.zip']);
  assert.equal(bundle.pack.message, expected.message);
  const plain = call(['build', 'check', 'a.rsn', '--sound-scheme', 'vanilla']);
  assert.equal(plain.pack.status, '3 个音不响');
  assert.equal(plain.pack.silent.count, 3);
});
