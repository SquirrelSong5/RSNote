// 带延音的音，只有自然尾音录音（默认的 Meta Piano 就是这种）：原速完整播一次，
// 不算缺录音，不提示，不挡导出。状态、体检数据、WAV 和 ZIP 用同一个结果。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { decode, pcm } from '../cli/audio.js';
import { buildCircuit, checkCircuit } from '../domain/circuit.ts';
import { packNeed } from '../domain/pack-need.ts';
import { blank, clip, keyFor, note, uid } from '../domain/score.js';
import { planSounds, type SoundScheme } from '../domain/sound-plan.ts';
import { writeDiagnostics } from '../domain/write-diagnostics.ts';
import { makeSample } from '../native/samples.ts';

const cwd = mkdtempSync(join(tmpdir(), 'rsnote-long-'));
test.after(() => rmSync(cwd, { recursive: true, force: true }));
const cli = (...args: string[]) => {
  const r = spawnSync(process.execPath, [join(import.meta.dirname, '../cli/main.js'), ...args, '--json'], {
    windowsHide: true, cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, RSNOTE_PROFILE: join(cwd, 'profile') } });
  assert.equal(r.status, 0, args.join(' ') + '\n' + (r.stderr || r.stdout));
  return JSON.parse(r.stdout);
};
const seconds = 1.2;
const take = (root: number, layer = {}) => makeSample({ id: 'harp', root, file: root + '.wav', license: 'CC0 1.0', source: 'test ' + root,
  bytes: pcm(Float32Array.from({ length: 24000 * seconds }, (_, j) => 0.4 * Math.sin(j / 24000 * 2 * Math.PI * 440 * 2 ** ((root - 69) / 12))), 24000),
  layer: { articulation: 'natural', velocity: [0, 1], source: 'test ' + root, ...layer } });
const samples = [await take(60), await take(64)];
// 延音比录音短、比录音长、补触发的延音、没有延音。
const tails = [{ kind: 'recording', ticks: 5 }, { kind: 'recording', ticks: 30 }, { kind: 'repeat', ticks: 8, step: 2 }, undefined];
const song = (scheme: SoundScheme, extra = {}) => {
  const ns = tails.map((tail, j) => ({ ...note(j * 40, 0, keyFor(j % 2 ? 64 : 60, 0)), ...(tail ? { tail } : {}) }));
  const p = { ...blank(), name: '延音', revision: uid(), gameVersion: '26.1.2', buildSoundScheme: scheme, samples, ...extra };
  p.tracks[0].clips = [clip(0, 200, ns)];
  return p;
};
const save = (name: string, project: object) =>
  writeFileSync(join(cwd, name), JSON.stringify({ format: 'RSNote-prototype-1', schema: 1, project }));

for (const scheme of ['auto', 'no-heads', 'heads'] as const)
  test('只有自然尾音录音 · ' + scheme + '：每个延音响一次，不提示，能导出', async () => {
    const q = song(scheme);
    const plan = planSounds(q);
    assert.deepEqual(plan.issues.map((i) => i.code), ['pack'], '只剩要资源包这一条');
    assert.deepEqual(plan.events.map((e) => [e.t, e.shift, !!e.recording]), tails.map((_, j) => [j * 40, 0, true]), '每个音一次，不补触发、不变调');
    assert.deepEqual(checkCircuit(buildCircuit(q)), []);
    const status = packNeed(q);
    assert.deepEqual([status.label, status.silent.length], ['需要资源包', 0]);
    assert.equal(writeDiagnostics(q).diagnostics?.silent, undefined);
    save(scheme + '.rsn', q);
    const info = cli('inspect', scheme + '.rsn');
    assert.equal(info.missingRecordings, undefined);
    assert.equal(info.pack.status, '需要资源包');
    // WAV：0.5 秒的音也播满 1.2 秒，3 秒的音不补敲。
    const wav = cli('export', scheme + '.rsn', '--out', scheme + '.wav');
    assert.deepEqual([wav.hits, wav.warnings ?? []], [tails.length, []]);
    const { data, sampleRate } = await decode(readFileSync(join(cwd, scheme + '.wav')));
    const loud = (at: number) => data.subarray(Math.round(at * sampleRate), Math.round((at + 0.02) * sampleRate)).some((x: number) => Math.abs(x) > 0.05);
    for (const j of tails.keys()) assert.deepEqual([loud(j * 4 + 1.1), loud(j * 4 + 1.3)], [true, false], '第 ' + j + ' 个音');
    // ZIP：录音原样放进资源包。
    cli('build', 'bundle', scheme + '.rsn', '--out', scheme + '.zip');
    const pack = unzipSync(unzipSync(readFileSync(join(cwd, scheme + '.zip')))['resources.zip']);
    const { mapping } = JSON.parse(strFromU8(pack['circuit.json']));
    assert.equal(mapping.length, 2);
    for (const m of mapping) {
      const s = samples.find((s) => s.sha256 === m.sourceHash)!;
      const ogg = pack['assets/rsnote/sounds/circuit/' + m.event.split(':')[1] + '.ogg'];
      assert.equal(Buffer.from(ogg).toString('base64'), s.ogg);
    }
  });

test('有对应时长的录音时照旧优先用它', async () => {
  const short = await take(60, { durationMs: [400, 600] });
  const q = song('auto', { samples: [short, ...samples].map((s, j) => ({ ...s, sha256: String(j).repeat(64) })) });
  assert.deepEqual(planSounds(q).events.map((e) => e.recording!.sha256[0]), ['0', '2', '1', '2']);
});

test('按音符时长淡出：头颅照样收尾；没有头颅时完整播放，不挡导出', () => {
  const heads = planSounds(song('auto', { buildRelease: 'exact' }));
  assert.deepEqual(heads.events.map((e) => e.head), [true, false, true, false], '只有比录音短的音要头颅');
  const circuit = buildCircuit(song('heads', { buildRelease: 'exact' }));
  assert.deepEqual(checkCircuit(circuit), []);
  assert.deepEqual(circuit.sounds!.events.map((e) => e.release?.ms), [500, undefined, 800, undefined]);
  for (const extra of [{ buildSoundScheme: 'no-heads' }, { gameVersion: '1.18.2' }]) {
    const q = song('auto', { buildRelease: 'exact', ...extra });
    const plan = planSounds(q);
    assert.equal(plan.stats!.unassigned, 0);
    assert.deepEqual(plan.issues.filter((i) => i.level === 'error'), []);
    assert.deepEqual(checkCircuit(buildCircuit(q)), []);
  }
});

test('音高或力度没录到：还是不响', () => {
  const q = song('auto', { samples: samples.slice(0, 1) });
  assert.equal(packNeed(q).label, '2 个音不响');
  const quiet = song('auto', { samples: samples.map((s) => ({ ...s, layer: { ...s.layer!, velocity: [0.9, 1] } })) });
  assert.equal(packNeed(quiet as never).label, '4 个音不响');
});
