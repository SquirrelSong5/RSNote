import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { exampleLayout, localX, localZ, readLayoutRule } from '../domain/layout-rule.ts';
import {
  buildCircuit,
  checkCircuit,
  writeStructures,
  type CircuitPlan,
} from '../domain/circuit.ts';
import { blank, clip, note, track, triggers, uid } from '../domain/score.js';
import { validate } from '../domain/validate.js';
import { createWork, editable } from '../domain/community.ts';
import { run } from '../cli/layout.ts';
import { run as build } from '../cli/build.ts';

function song(length: number, count: number) {
  const tracks = Array.from({ length: count }, (_, r) => ({
    ...track('合成' + r, r),
    group: r ? '合奏' : '旋律',
    clips: [
      clip(
        0,
        length + 8,
        Array.from({ length }, (_, t) => note(t, r, t % 25)),
      ),
    ],
  }));
  return { ...blank(), tracks, revision: uid(), gameVersion: '26.1.2' };
}
test('规则只允许声明字段，外部格式或未知版本标为无法验证', () => {
  const rule = exampleLayout();
  for (const patch of [{ schema: 2 }, { format: 'external' }])
    assert.throws(() => readLayoutRule({ ...rule, ...patch }), { code: 'unverified' });
  for (const patch of [
    { script: 'run()' },
    { tracks: [] },
    { samples: [] },
    { width: 4 },
    { facing: 'up' },
    { reserved: [{ x: 0, z: 0, width: 49, depth: 1 }] },
    { zones: [rule.zones[0]] },
    { zones: [{ ...rule.zones[0], tracks: [0, 0] }, rule.zones[1]] },
    { zones: [{ ...rule.zones[0], segments: [{ to: 4, gap: 12 }, { to: 6 }] }, rule.zones[1]] },
  ])
    assert.throws(() => readLayoutRule({ ...rule, ...patch }), { code: 'invalid' });
  const q = { ...song(3, 1), buildRule: rule };
  const shared = editable(createWork(q, { title: '合成', author: '测试', license: 'CC0 1.0' }));
  assert.deepEqual(shared.project.buildRule, rule);
  assert.throws(
    () => validate({ ...shared, project: { ...q, buildRule: { ...rule, notes: [] } } }),
    { path: '$.notes' },
  );
});
test('同一布局跨曲重用，预演、编辑、工程快照、回读清单和导出', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-layout-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = (s: string) => join(dir, s);
  const rule = file('rule.json'),
    edited = file('south.json'),
    patch = file('patch.json');
  await run(['example', '--out', rule]);
  writeFileSync(patch, JSON.stringify({ facing: 'south', width: 46 }));
  await run(['edit', rule, '--patch', patch, '--out', edited]);
  for (const [length, count] of [
    [25, 1],
    [32, 4],
  ]) {
    const q = song(length, count),
      source = file(count + '.rsn'),
      out = file(count + '-out.rsn'),
      json = file(count + '-plan.json');
    const raw = JSON.stringify({ format: 'RSNote-prototype-1', project: q });
    writeFileSync(source, raw);
    const preview = await run(['preview', source, '--rule', edited]);
    assert.ok(typeof preview === 'object' && 'valid' in preview && 'hits' in preview && preview.valid);
    assert.equal(preview.hits, length * count);
    await run(['apply', source, '--revision', q.revision, '--rule', edited, '--out', out]);
    assert.equal(readFileSync(source, 'utf8'), raw);
    const saved = validate(JSON.parse(readFileSync(out, 'utf8'))).project;
    assert.deepEqual(saved.tracks, q.tracks);
    assert.notEqual(saved.revision, q.revision);
    assert.deepEqual(await run(['read', out]), { ...exampleLayout(), facing: 'south', width: 46 });
    await build(['plan', out, '--out', json]);
    const p: CircuitPlan = JSON.parse(readFileSync(json, 'utf8'));
    assert.deepEqual(checkCircuit(p), []);
    const materials = await build(['materials', out]);
    assert.ok(typeof materials === 'object' && 'materials' in materials);
    const counts: Record<string, number> = {};
    for (const b of p.blocks) counts[b.id] = (counts[b.id] ?? 0) + 1;
    assert.deepEqual(materials.materials, counts);
    assert.equal(counts.note_block, length * count);
    assert.deepEqual(
      p.blocks
        .filter((b) => b.id === 'note_block')
        .map((b) => [b.noteId, b.t, b.i, b.r, b.k])
        .sort(),
      [...triggers(q)].map((b) => [b.id, b.t, b.i, b.r, b.k]).sort(),
    );
    assert.ok(
      p.blocks.every(
        (b) => localX(p, b) < 8 || localX(p, b) >= 22 || localZ(p, b) < 4 || localZ(p, b) >= 9,
      ),
    );
    for (const ext of ['nbt', 'litematic', 'schem', 'mcfunction']) {
      const path = file(count + '.' + ext);
      await build(['export', json, '--out', path]);
      const data = readFileSync(path);
      if (ext === 'mcfunction')
        assert.equal(data.toString().match(/minecraft:note_block/g)?.length, p.hits);
      else assert.equal(gunzipSync(data)[0], 10);
    }
    await assert.rejects(run(['apply', source, '--rule', edited, '--out', out]));
    const cleared = file(count + '-clear.rsn');
    await run(['clear', out, '--out', cleared]);
    assert.equal(JSON.parse(readFileSync(cleared, 'utf8')).project.buildRule, undefined);
    assert.equal(
      ((await build(['plan', out, '--layout', 'straight'])) as CircuitPlan).layout,
      'straight',
    );
    p.rule.zones[0].segments[0].to = 20;
    writeFileSync(json, JSON.stringify(p));
    const diagnosis = await build(['diagnose', json]);
    assert.ok(typeof diagnosis === 'object' && 'diagnostics' in diagnosis && 'counts' in diagnosis);
    assert.equal(diagnosis.valid, false);
    assert.ok(diagnosis.diagnostics.some((i) => i.code === 'path' && i.block && i.path));
    const bad = file(count + 'bad.nbt');
    await assert.rejects(build(['export', json, '--out', bad]));
    assert.equal(existsSync(bad), false);
  }
});
test('分区独立混合四种分线，截选时保持延音原编号与绝对时刻', () => {
  const q = song(5, 4);
  q.tracks[0].clips[0].ns = [{ ...note(1, 0, 4), tail: { kind: 'repeat', ticks: 8, step: 2 } }];
  for (const routing of ['compact', 'track', 'instrument', 'group'] as const) {
    const rule = exampleLayout();
    rule.depth = 64;
    rule.zones[1].routing = routing;
    const p = buildCircuit(q, { rule, start: 3 });
    assert.deepEqual(
      p.issues.filter((i) => i.level === 'error'),
      [],
    );
    assert.equal(p.lanes.length, ['compact', 'group'].includes(routing) ? 3 : 4);
    const n = q.tracks[0].clips[0].ns[0];
    assert.deepEqual(
      p.blocks.filter((b) => b.noteId === n.id).map((b) => b.t),
      [3, 5, 7],
    );
  }
});
test('拒绝超容、预留碰撞、版本和映射错误，不截断或退回蛇形', () => {
  const q = song(30, 1);
  const rule = exampleLayout();
  for (const [project, input, code] of [
    [song(45, 1), rule, 'capacity'],
    [song(10, 9), rule, 'capacity'],
    [q, { ...rule, reserved: [{ x: 0, z: 0, width: 1, depth: 1 }] }, 'reserved'],
    [{ ...q, gameVersion: '1.15.2' }, rule, 'target'],
    [{ ...q, gameVersion: undefined }, rule, 'unverified'],
    [q, { ...rule, zones: [{ ...rule.zones[0], tracks: [3] }, rule.zones[1]] }, 'track'],
  ] as const) {
    const p = buildCircuit(project, { rule: readLayoutRule(input) });
    assert.equal(p.layout, 'custom');
    assert.ok(p.issues.some((i) => i.level === 'error' && i.code === code && i.path));
    assert.throws(() => writeStructures(p));
  }
  q.tracks[0].clips[0].ns[0].i = 16;
  assert.ok(
    buildCircuit({ ...q, gameVersion: '1.21.4' }, { rule }).issues.some((i) => i.code === 'target'),
  );
});
test('复验真实方块的断线、时序、重叠、串扰、底座和触发绑定', () => {
  const plan = buildCircuit(song(30, 2), { rule: exampleLayout() });
  assert.deepEqual(checkCircuit(plan), []);
  for (const mutate of [
    (p: CircuitPlan) =>
      p.blocks.splice(
        p.blocks.findIndex((b) => b.id === 'redstone_wire' && b.z === 5 && b.x === 26),
        1,
      ),
    (p: CircuitPlan) => (p.blocks.find((b) => b.id === 'repeater' && b.x === 23).props.delay = '4'),
    (p: CircuitPlan) => p.blocks.push({ ...p.blocks[0] }),
    (p: CircuitPlan) =>
      p.blocks.push({ ...p.blocks.find((b) => b.id === 'redstone_wire'), x: 1, y: 2, z: 1 }),
    (p: CircuitPlan) => {
      const n = p.blocks.find((b) => b.id === 'note_block');
      p.blocks.find((b) => b.x === n.x && b.z === n.z && b.y === 1).id = 'sand';
    },
    (p: CircuitPlan) => {
      const [a, b] = p.blocks.filter((b) => b.id === 'note_block' && b.t === 0);
      b.noteId = a.noteId;
    },
  ]) {
    const p = structuredClone(plan);
    mutate(p);
    const issues = checkCircuit(p);
    assert.ok(issues.some((i) => i.level === 'error' && i.path && i.x !== undefined));
    assert.throws(() => writeStructures(p));
  }
});
