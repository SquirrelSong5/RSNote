import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run as build } from '../cli/build.ts';
import { buildCircuit } from '../domain/circuit.ts';
import { buildSettings } from '../domain/build-settings.ts';
import { budgetSettings } from '../domain/optimize.ts';
import { blank, clip, note, track, uid } from '../domain/score.js';

test('旧工程布线入口只解析设置，保留底层直线和复用默认值', () => {
  const p = { ...blank(), revision: uid() };
  p.tracks[0].clips = [clip(0, 10, [note(0, 0, 12)])];
  const before = structuredClone(p);
  const legacy = buildCircuit(p);
  assert.deepEqual([legacy.routing, legacy.layout], ['compact', 'straight']);
  const defaults = { routing: 'track', layout: 'snake', support: 'stone', width: 48 };
  assert.deepEqual(budgetSettings(p), defaults);
  assert.deepEqual(buildSettings({ ...p, buildWidth: 24 }), { ...defaults, width: 24 });
  assert.deepEqual(p, before);
});

// Same seven parts as routing-integration.test.ts, without running its export suite.
function concert() {
  const groups = ['5', '合奏', '5', '合奏', '合奏', undefined, undefined];
  const tracks = [0, 2, 0, 7, 8, 10, 15].map((i, r) => {
    // 7 × 200 onsets plus 76 triads. All seven parts coincide every 16th beat.
    const ns: ReturnType<typeof note>[] = [];
    for (let j = 0; j < 200; j++) {
      const t = Math.floor((2549 * j) / 199) + (j % 16 && j < 199 ? (r * j) % 7 : 0);
      const chord = (r === 0 && j % 4 === 0) || (r === 1 && j % 8 === 0) || (r === 2 && j === 96);
      for (const d of chord ? [0, 4, 7] : [0])
        ns.push(note(t, j % 11 === 3 ? 16 : i, ((j + r) % 18) + d));
    }
    return { ...track('声部' + r, i), group: groups[r], clips: [clip(0, 2550, ns)] };
  });
  return { ...blank(), gameVersion: '26.1.2', revision: uid(), tracks };
}

test('七轨长曲按实际分线推荐折返宽度，保留触发，缩短长边和启动时间', (t) => {
  const song = concert();
  const widths = new Set<number>();
  for (const routing of ['track', 'compact', 'group', 'instrument'] as const) {
    const settings = buildSettings({ ...song, buildRouting: routing });
    widths.add(settings.width);
    const fixed = buildCircuit(song, { ...settings, width: 48 });
    const plan = buildCircuit(song, settings);
    if (routing === 'track')
      assert.deepEqual([fixed.size.x, fixed.size.z, fixed.latency], [47, 1356, 101]);
    const { x, z } = plan.size;
    t.diagnostic(
      `${routing} 48 格 ${fixed.size.x}×${fixed.size.z} / ${fixed.latency} 刻 → ${settings.width} 格 ${x}×${z} / ${plan.latency} 刻`,
    );
    assert.equal(plan.hits, 1552);
    assert.equal(plan.ticks, 2550);
    assert.equal(plan.lanes.length, fixed.lanes.length);
    assert.ok(!plan.issues.some((i) => i.level === 'error'));
    assert.ok(x <= settings.width && Math.max(x, z) < fixed.size.z / 2);
    assert.ok(Math.max(x, z) < 1.25 * Math.min(x, z));
    assert.ok(plan.latency < fixed.latency / 2);
  }
  assert.ok(widths.size > 1);
  assert.equal('buildWidth' in song, false);
});

test('按选区起点和空拍计步，遵守独奏、静音、零力度截音和延音模式', () => {
  const p = blank();
  const pulse = { ...note(0, 0, 0), tail: { kind: 'repeat', step: 1, ticks: 2000 } };
  p.tracks[0].clips = [clip(0, 3000, [pulse])];
  const full = buildSettings(p).width;
  assert.ok(full > 48);
  assert.equal(buildSettings(p, { mode: 'natural' }).width, 48);
  assert.equal(buildSettings(p, { end: 20 }).width, 48);
  assert.equal(buildSettings(p, { layout: 'straight' }).width, 48);
  const second = track('空拍', 0);
  second.clips = [clip(0, 3000, [note(2500, 0, 0)])];
  p.tracks.push(second);
  second.mute = true;
  assert.equal(buildSettings(p).width, full);
  p.tracks[0].clips[0].ns.push(note(8, 0, 0, 0));
  assert.equal(buildSettings(p).width, 48);
  second.mute = false;
  p.tracks[0].solo = true;
  assert.equal(buildSettings(p).width, 48);
  p.tracks[0].solo = false;
  assert.ok(buildSettings(p).width > 48);
  assert.equal(buildSettings(p, { start: 2500 }).width, 48);
  assert.equal(buildSettings(p, { end: 2500 }).width, 48);
});

test('单行和弦不加宽，超长空拍的推荐有上限，手动宽度不受推荐上限约束', () => {
  const p = blank();
  const chord = Array.from({ length: 40 }, (_, i) => note(0, i % 20, i % 25));
  p.tracks[0].clips = [clip(0, 360000, chord)];
  assert.equal(buildSettings(p).width, 48);
  for (const n of chord) n.t = 359999;
  assert.equal(buildSettings(p).width, 1024);
  assert.equal(buildSettings(p, { width: 2048 }).width, 2048);
});

test('建造采用推荐宽度，工程和显式宽度（包括 48）优先', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-width-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'song.rsn');
  const p = { ...blank(), revision: uid() };
  p.tracks[0].clips = [clip(0, 3000, [note(2500, 0, 0)])];
  const auto = buildSettings(p).width;
  assert.ok(auto > 48);
  assert.equal(buildSettings({ ...p, buildWidth: 48 }).width, 48);
  for (const [saved, explicit, expected] of [
    [undefined, undefined, auto],
    [undefined, 48, 48],
    [37, undefined, 37],
    [37, 48, 48],
  ]) {
    const project = { ...p, buildWidth: saved };
    writeFileSync(file, JSON.stringify({ format: 'RSNote-prototype-1', project }));
    const args = explicit ? ['--width', String(explicit)] : [];
    const plan = await build(['plan', file, ...args]);
    assert.ok(typeof plan === 'object' && 'width' in plan && 'size' in plan && 'latency' in plan);
    assert.equal(plan.width, expected);
    const circuit = buildCircuit(project, buildSettings(project, { width: explicit }));
    assert.deepEqual(plan.size, circuit.size);
    assert.equal(plan.latency, circuit.latency);
  }
});
