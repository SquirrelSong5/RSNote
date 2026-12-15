import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCircuit, checkCircuit, writeStructures, type CircuitProject } from '../domain/circuit.ts';
import { writeIntroStructures } from '../domain/circuit-nbt.ts';
import { exampleLayout } from '../domain/layout-rule.ts';
import { composeSpatialLayout, exampleSpatialLayout, readSpatialLayout, type SpatialLayout } from '../domain/spatial-layout.ts';
import { readSpatialStructure, readStructureNBT } from '../domain/spatial-structure.ts';
import { writeSchematic } from '../domain/schematic.ts';

function song(t: number, names: string[], k = 8): CircuitProject {
  return { name: '三维线路测试', gameVersion: '1.21.5', tracks: names.map((id, r) =>
    ({ clips: [{ a: t, b: t + 12, ns: [{ id, t: t + (r === 2 ? 2 : 0), i: r, k: k + r, a: 1 }] }] })) };
}

function build(q: CircuitProject, spatial: SpatialLayout, start = 0) {
  const plan = buildCircuit(q, { spatial, start, mode: 'natural' });
  assert.deepEqual(plan.issues.filter(i => i.level === 'error'), []);
  assert.deepEqual(checkCircuit(plan), []);
  return plan;
}

test('跨层分叉按乐谱刻落实际方块，同刻多声部完整，结构 NBT 可回读', () => {
  const layout = exampleSpatialLayout();
  layout.modules.find(m => m.id === 'upper').track = 0;
  layout.modules.find(m => m.id === 'lower').track = 1;
  const plan = build(song(0, [' harp ', 'bass', 'drum']), layout);
  assert.equal(plan.hits, 3);
  assert.equal(plan.latency, 2);
  const notes = plan.blocks.filter(b => b.id === 'note_block');
  assert.deepEqual(notes.map(b => [b.r, b.t]), [[1, 0], [0, 0], [2, 2]]);
  assert.notEqual(notes[0].y, notes[1].y);
  assert.ok(plan.blocks.some(b => Object.values(b.props).includes('up')));
  assert.ok(new Set(plan.blocks.filter(b => b.id === 'repeater').map(b => b.props.facing)).size >= 3);
  assert.ok(writeSchematic(plan, plan.gameVersion).length > 0);
  const [tile] = writeStructures(plan);
  const parsed = readStructureNBT(tile.bytes) as unknown as {
    size: number[];
    palette: { Name: string; Properties: Record<string, string> }[];
    blocks: { state: number; pos: number[] }[];
  };
  assert.equal(parsed.blocks.length, plan.blocks.length);
  for (const b of notes) {
    const saved = parsed.blocks.find(block => block.pos.join() === [b.x, b.y, b.z].join());
    assert.equal(parsed.palette[saved.state].Name, 'minecraft:note_block');
    assert.deepEqual({ ...parsed.palette[saved.state].Properties }, b.props);
  }
});

test('另一首曲子可复用旋转布局、导入实际模块和保留超音域头颅', () => {
  const chain = exampleSpatialLayout();
  const base = build(song(0, ['a', 'b', 'c']), chain);
  const p = (x: number, y: number, id: string, props: Record<string, string> = {}) => ({ x, y, z: 0, id, props });
  const blocks = [
    p(0, 0, 'stone'), p(1, 0, 'stone'),
    p(0, 1, 'repeater', { facing: 'west', delay: '2', locked: 'false', powered: 'false' }),
    p(1, 1, 'redstone_wire', { east: 'side', west: 'side', north: 'none', south: 'none', power: '0' }),
  ];
  const [tile] = writeIntroStructures({ blocks, size: { x: 2, y: 2, z: 1 } }, base);
  const piece = readSpatialStructure(tile.bytes, '双刻石制中继');
  assert.equal(piece.delay, 2);
  assert.equal(piece.blocks.length, 4);
  assert.equal(piece.dataVersion, 2586);
  const m = chain.modules.find(m => m.id === 'turn');
  Object.assign(m, { kind: 'custom', piece });
  for (const m of chain.modules) {
    [m.x, m.z] = [-m.z, m.x];
    m.rotation = (m.rotation + 1) % 4;
  }
  const plan = build({ ...song(12, ['high-a', 'high-b', 'high-c'], 27), buildRange: 'heads' }, chain, 12);
  assert.equal(plan.hits, 3);
  assert.ok(plan.issues.some(i => i.code === 'spatial-unverified' && i.level === 'warning'));
  const heads = plan.blocks.filter(b => b.id === 'player_head');
  assert.equal(heads.length, 3);
  assert.deepEqual(heads.map(b => b.sound.k), [27, 28, 29]);
  const parsed = readStructureNBT(writeStructures(plan)[0].bytes) as unknown as {
    palette: { Name: string }[];
    blocks: { nbt?: unknown; state: number }[];
  };
  assert.equal(parsed.blocks.filter(b => parsed.palette[b.state].Name === 'minecraft:player_head' && b.nbt).length, 3);
  assert.throws(() => readSpatialStructure(writeStructures(plan)[0].bytes, '含头颅'), /方块实体/);
});

test('区分几何、端口、时序、音高、版本和清单错误，并保留旧平面布局', () => {
  const layout = exampleSpatialLayout();
  const plan = build(song(0, ['a', 'b', 'c']), layout);
  assert.ok(checkCircuit({ ...plan, lanes: [] }).some(i => i.code === 'spatial-manifest'));
  assert.ok(checkCircuit({ ...plan, blocks: plan.blocks.slice(1) }).some(i => i.code === 'spatial-manifest'));
  const bad = structuredClone(layout);
  bad.modules[1].x = 2;
  bad.modules[1].y = -70;
  const issues = composeSpatialLayout(bad).issues;
  assert.ok(issues.some(i => i.code === 'spatial-bounds' && i.path === '$.modules[1]'));
  assert.ok(issues.some(i => i.code === 'spatial-port' && i.path === '$.links[0]'));
  const overlap = structuredClone(layout);
  overlap.modules.push({ ...overlap.modules[0], id: 'another-start' });
  assert.ok(composeSpatialLayout(overlap).issues.some(i => i.code === 'spatial-occupied'));
  const wrongTrack = structuredClone(layout);
  wrongTrack.modules[1].track = 6;
  assert.ok(buildCircuit(song(0, ['a', 'b', 'c']), { spatial: wrongTrack }).issues.some(i => i.code === 'spatial-track'));
  const pitch = song(0, ['a', 'b', 'c'], 27);
  assert.ok(buildCircuit(pitch, { spatial: layout }).issues.some(i => i.code === 'pitch'));
  assert.deepEqual(composeSpatialLayout(layout).issues, []);
  assert.throws(() => readSpatialLayout({ ...layout, version: 2 }), { code: 'spatial-version', path: '$.version' });
  const q = { ...song(0, ['a', 'b', 'c']), buildRule: exampleLayout() };
  assert.equal(buildCircuit(q).layout, 'custom');
  assert.equal(buildCircuit({ ...q, buildSpatial: layout }, { spatial: null }).layout, 'custom');
});

test('闭环和未连接的实体信号相邻各自报错', () => {
  const loop: SpatialLayout = {
    version: 1, unit: 'redstone-tick',
    modules: [
      { id: 'a', kind: 'delay', rotation: 0, x: 0, y: 2, z: 0 },
      { id: 'b', kind: 'delay', rotation: 1, x: 1, y: 2, z: 1 },
      { id: 'c', kind: 'delay', rotation: 2, x: 0, y: 2, z: 2 },
      { id: 'd', kind: 'delay', rotation: 3, x: -1, y: 2, z: 1 },
      { id: 'start', kind: 'start', rotation: 0, x: 12, y: 2, z: 0 },
    ],
    links: [
      { from: 'a', port: 'south', to: 'b' }, { from: 'b', port: 'south', to: 'c' },
      { from: 'c', port: 'south', to: 'd' }, { from: 'd', port: 'south', to: 'a' },
    ],
  };
  assert.ok(composeSpatialLayout(loop).issues.some(i => i.code === 'spatial-cycle'));
  loop.links.pop();
  const issues = composeSpatialLayout(loop).issues;
  assert.ok(issues.some(i => i.code === 'spatial-disconnected'));
  assert.ok(issues.some(i => i.code === 'spatial-interference'));
});
