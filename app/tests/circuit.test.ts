import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, note, clip, triggers, all, moveClip } from '../domain/score.js';
import { voices } from '../domain/catalog.js';
import { sampleProject } from '../domain/sample.js';
import { exampleLayout } from '../domain/layout-rule.ts';
import { connectWires } from '../domain/circuit-check.ts';
import {
  buildCircuit,
  checkCircuit,
  supportBlocks,
  writeLitematic,
  writeStructures,
} from '../domain/circuit.ts';

import type {
  CircuitBlock,
  CircuitOptions,
  CircuitPlan,
  CircuitPosition,
  CircuitProject,
} from '../domain/circuit.ts';

type ScoreNote = CircuitProject['tracks'][number]['clips'][number]['ns'][number];
function project(notes: ScoreNote[]): CircuitProject {
  const q = blank();
  q.tracks[0].clips = [clip(0, 1000, notes)];
  return q;
}
const chord = (t: number, size: number) =>
  Array.from({ length: size }, (_, j) => note(t, j % 20, j % 25));
const notes = (p: CircuitPlan) => p.blocks.filter((b) => b.id === 'note_block');
function verify(p: CircuitPlan, events: (ScoreNote & { r: number })[]) {
  assert.deepEqual(
    p.issues.filter((i) => i.level === 'error'),
    [],
  );
  assert.equal(p.hits, events.length);
  assert.deepEqual(
    notes(p)
      .map((b) => [b.t, b.r, b.i, b.k, b.noteId])
      .sort(),
    events.map((b) => [b.t, b.r, b.i, b.k, b.id]).sort(),
  );
  const counts: Record<string, number> = {};
  for (const b of p.blocks) counts[b.id] = (counts[b.id] ?? 0) + 1;
  assert.deepEqual(p.materials, counts);
  assert.deepEqual(checkCircuit(p), []);
}

// Independent tick-by-tick replay. No use of the scheduler's lane or timing
// annotations to route power. Press twice with a completely idle interval.
function replay(p: CircuitPlan) {
  const delta: Record<string, number> = { west: -1, east: 1, south: p.size.x, north: -p.size.x };
  const index = (b: CircuitPosition) => b.z * p.size.x + b.x;
  const cells = new Map(p.blocks.filter((b) => b.y === 2).map((b) => [index(b), b]));
  const gates = [...cells].filter(([, b]) => b.id === 'repeater');
  const repeat = p.reset + 2,
    history: Set<number>[] = [],
    heard: [number, string][] = [];
  let previous = new Set<CircuitBlock>();
  for (let t = 0; t <= repeat + p.reset; t++) {
    const powered = new Set<number>();
    if (t % repeat < 10) powered.add(index(p.start));
    for (const [pos, { props }] of gates) {
      const input = delta[props.facing];
      if (history[t - Number(props.delay)]?.has(pos + input)) powered.add(pos - input);
    }
    const queue = [...powered].map((pos) => [pos, 15]);
    const sounding = new Set<CircuitBlock>();
    for (const [pos, strength] of queue) {
      for (const [direction, d] of Object.entries(delta)) {
        const n = cells.get(pos + d);
        if (!n || Math.abs(n.x - cells.get(pos).x) > 1) continue;
        if (n.id === 'redstone_wire' && !powered.has(pos + d) && strength > 0) {
          powered.add(pos + d);
          queue.push([pos + d, strength - 1]);
        }
        if (
          n.id === 'note_block' &&
          (cells.get(pos).id !== 'redstone_wire' || cells.get(pos).props[direction] === 'side')
        ) {
          sounding.add(n);
          if (!previous.has(n)) heard.push([t, n.noteId]);
        }
      }
    }
    previous = sounding;
    history.push(powered);
    if (t === p.reset || t === p.reset + repeat) assert.equal(powered.size, 0);
  }
  return heard.sort();
}

test('自定义多段折返在四个朝向下逐刻重放两轮，跨分区和总线补偿保持同刻', () => {
  const q = project(Array.from({ length: 31 }, (_, t) => note(t, t % 16, t % 25)));
  q.gameVersion = '26.1';
  q.tracks.push({ clips: [clip(0, 60, Array.from({ length: 31 }, (_, t) => chord(t, 3)).flat())] });
  for (const facing of ['east', 'south', 'west', 'north'] as const) {
    const p = buildCircuit(q, { rule: { ...exampleLayout(), width: 46, facing }, support: 'loom' });
    verify(p, all(q));
    assert.deepEqual(
      replay(p),
      [0, p.reset + 2].flatMap((time) => all(q).map((n) => [time + p.latency + n.t, n.id])).sort(),
    );
  }
});

test('相邻一刻的密集和弦、启动补偿和两轮复位', () => {
  const q = project(Array.from({ length: 24 }, (_, t) => chord(t, 9)).flat());
  for (const layout of ['straight', 'snake'] as const) {
    const p = buildCircuit(q, { layout, width: 21 });
    verify(p, all(q));
    assert.equal(p.layout, layout);
    if (layout === 'snake') {
      assert.ok(p.size.x <= 21);
      assert.ok(p.latency > 1);
    }
    assert.deepEqual(
      replay(p),
      [0, p.reset + 2].flatMap((time) => all(q).map((n) => [time + p.latency + n.t, n.id])).sort(),
    );
  }
});

test('截取范围保留起点前写入的尾音和前导休止，自然音只含起音', () => {
  const q = project([
    { ...note(2, 3, 12), tail: { kind: 'repeat', ticks: 30, step: 2 } },
    note(11, 3, 12),
    note(30, 0, 5),
  ]);
  const old = structuredClone(q);
  for (const mode of ['full', 'natural'] as const) {
    const p = buildCircuit(q, { start: 5, end: 30, mode });
    const events = [...(mode === 'full' ? triggers(q) : all(q))].filter(
      (n) => n.t >= 5 && n.t < 30,
    );
    verify(p, events);
    assert.equal(p.ticks, 7);
    assert.deepEqual(
      replay(p),
      [0, p.reset + 2]
        .flatMap((time) => events.map((n) => [time + p.latency + n.t - 5, n.id]))
        .sort(),
    );
  }
  assert.deepEqual(q, old);
});

test('样曲全量、多种折返宽度、尾音与自然音', () => {
  const q = sampleProject();
  const events = [...triggers(q)];
  assert.equal(events.length, 602);
  for (const width of [9, 11, 20, 48, 65, 128]) {
    const p = buildCircuit(q, { layout: 'snake', width });
    assert.ok(p.size.x <= width);
    verify(p, events);
    if (width === 48)
      assert.deepEqual(
        replay(p),
        [0, p.reset + 2]
          .flatMap((time) => events.map((n) => [time + p.latency + n.t, n.id]))
          .sort(),
      );
  }
  verify(buildCircuit(q), events);
  verify(buildCircuit(q, { mode: 'natural' }), all(q));
  const fallback = buildCircuit(q, { layout: 'snake', width: 8 });
  assert.equal(fallback.layout, 'straight');
  assert.ok(fallback.issues.some((i) => i.level === 'warning'));
  verify(fallback, events);
});

test('总线中继器缺失后重新连接红石粉，仍能识别强度耗尽和回灌', () => {
  const q = project(chord(0, 12));
  const p = buildCircuit(q);
  const booster = p.blocks.find((b) => b.id === 'repeater' && b.x === 0);
  booster.id = 'redstone_wire';
  booster.props = { power: '0' };
  connectWires(p);
  assert.ok(checkCircuit(p).some((i) => i.message.includes('衰减')));
  const crossed = buildCircuit(q);
  const entry = crossed.blocks.find((b) => b.id === 'repeater' && b.x === 1);
  entry.id = 'redstone_wire';
  entry.props = { power: '0' };
  connectWires(crossed);
  assert.ok(checkCircuit(crossed).some((i) => i.message.includes('串线')));
});

test('全音色及超长休止，沙子防坠、铜块防氧化', () => {
  const q = project(chord(250, 20));
  q.gameVersion = '1.21.11';
  const p = buildCircuit(q);
  verify(p, all(q));
  assert.ok(p.issues.some((i) => i.message.includes('26.1')));
  assert.equal(p.blocks.filter((b) => b.id.startsWith('waxed_')).length, 4);
  const sand = p.blocks.find((b) => b.id === 'sand');
  assert.ok(
    p.blocks.some(
      (b) => b.x === sand.x && b.z === sand.z && b.y === sand.y - 1 && b.id === 'stone',
    ),
  );
  assert.equal(p.reset, 250 + p.latency + 10);
});

test('拒绝空范围、断线、反接、错拍、遮挡、重叠及残余供电', () => {
  const q = project([...chord(0, 4), ...chord(1, 5)]);
  for (const p of [buildCircuit(q, { start: 2 }), buildCircuit(q, { end: 0 })]) {
    assert.equal(p.issues[0].level, 'error');
    assert.throws(() => writeStructures(p));
  }
  const edits: ((p: CircuitPlan, r: CircuitBlock) => void)[] = [
    (p, r) => (r.props.facing = 'east'),
    (p, r) => (r.props.delay = '3'),
    (p, r) => (r.props.locked = 'true'),
    (p, r) => (r.props.powered = 'true'),
    (p) =>
      p.blocks.splice(
        p.blocks.findIndex((b) => b.id === 'redstone_wire'),
        1,
      ),
    (p) => p.blocks.push({ ...notes(p)[0], id: 'stone', y: 3 }),
    (p) => p.blocks.push(notes(p)[0]),
    (p) => (notes(p)[0].props.note = '24'),
    (p) => p.reset--,
  ];
  for (const edit of edits) {
    const p = buildCircuit(q);
    edit(
      p,
      p.blocks.find((b) => b.id === 'repeater'),
    );
    assert.ok(checkCircuit(p).some((i) => i.level === 'error'));
    assert.throws(() => writeStructures(p));
  }
});

test('四种分线各自按同刻峰值扩线，交错音色、数字组名和未分组轨互不干扰', () => {
  const q: CircuitProject = {
    name: '交错',
    tracks: [[0, 1, 0, 1, 0], [0], [1], [1]].map((voices, r) => ({
      group: r < 2 ? '2' : undefined,
      clips: [clip(0, 80, [...voices.map((i, k) => note(0, i, k)), note(63, 1, r)])],
    })),
  };
  const events = all(q);
  const original = structuredClone(q);
  const legacy = buildCircuit(q);
  assert.equal(legacy.routing, 'compact');
  assert.equal(legacy.layout, 'straight');
  assert.equal(legacy.support, 'stone');
  const peaks = { track: 6, compact: 4, instrument: 4, group: 5 };
  for (const layout of ['straight', 'snake'] as const)
    for (const routing of ['track', 'compact', 'instrument', 'group'] as const) {
      const p = buildCircuit(q, { layout, routing, width: 11, support: 'bricks' });
      verify(p, events);
      assert.equal(p.layout, layout);
      assert.equal(p.routing, routing);
      assert.equal(p.lanes.length, peaks[routing]);
      assert.equal(
        p.lanes.reduce((sum, l) => sum + l.hits, 0),
        events.length,
      );
      for (const [j, lane] of p.lanes.entries()) {
        const limit = p.lanes[j + 1]?.z ?? Infinity;
        const ns = notes(p).filter((b) => b.z >= lane.z - 1 && b.z < limit - 1);
        assert.equal(ns.length, lane.hits);
        assert.deepEqual(lane.tracks, [...new Set(ns.map((b) => b.r))].sort());
        assert.deepEqual(lane.instruments, [...new Set(ns.map((b) => b.i))].sort());
        if (routing === 'track') assert.equal(lane.tracks.length, 1);
        if (routing === 'instrument') assert.equal(lane.instruments.length, 1);
        if (routing === 'group' && lane.tracks.length > 1) assert.deepEqual(lane.tracks, [0, 1]);
      }
      assert.deepEqual(
        replay(p),
        [0, p.reset + 2]
          .flatMap((time) => events.map((n) => [time + p.latency + n.t, n.id]))
          .sort(),
      );
    }
  assert.deepEqual(q, original);
});

test('白名单只替换支撑和导电实体，保留全部音色底座', () => {
  assert.deepEqual(supportBlocks.slice(0, 6), [
    'stone',
    'smooth_stone',
    'cobblestone',
    'stone_bricks',
    'bricks',
    'polished_andesite',
  ]);
  const q = { ...project(chord(120, voices.length)), gameVersion: '26.4' };
  for (const support of supportBlocks) {
    const p = buildCircuit(q, { layout: 'snake', routing: 'instrument', support });
    verify(p, all(q));
    assert.equal(p.support, support);
    const bases = new Map(notes(p).map((b) => [[b.x, b.z].join(), b.i]));
    for (const b of p.blocks) {
      const i = bases.get([b.x, b.z].join());
      if (b.y === 1 && i !== undefined)
        assert.equal(b.id, (i >= 16 ? 'waxed_' : '') + voices[i].block);
      else if (
        b.y < 2 ||
        !['repeater', 'redstone_wire', 'stone_button', 'note_block'].includes(b.id)
      )
        assert.equal(b.id, support);
    }
    if (support !== 'stone') assert.equal(p.materials.stone, 1);
  }
});

test('拒绝无效选项和篡改的分线、支撑、导电实体及音色底座', () => {
  const q = project(chord(2, 10));
  for (const options of [
    { routing: 'other' },
    { layout: 'other' },
    { mode: 'other' },
    ...['glass', 'sand', 'minecraft:stone', '__proto__', ''].map((support) => ({ support })),
    ...[0, -1, 9.5, NaN, Infinity, 360001].map((width) => ({ width })),
  ]) {
    const p = buildCircuit(q, options as CircuitOptions);
    assert.equal(p.issues[0].level, 'error');
    assert.equal(p.blocks.length, 0);
    assert.throws(() => writeLitematic(p));
  }
  for (const edit of [
    (p: CircuitPlan) => (p.support = 'glass'),
    (p: CircuitPlan) => (p.routing = 'other' as CircuitPlan['routing']),
    (p: CircuitPlan) => (p.lanes = []),
    (p: CircuitPlan) => p.lanes[0].hits++,
    (p: CircuitPlan) => p.lanes[0].z++,
    (p: CircuitPlan) => notes(p)[0].r++,
    (p: CircuitPlan) => (p.blocks.find((b) => b.y === 0).id = 'stone'),
    (p: CircuitPlan) => (p.blocks.find((b) => b.y === 2 && b.id === 'bricks').id = 'stone'),
    (p: CircuitPlan) => (p.blocks.find((b) => b.id === 'stone').id = 'bricks'),
  ]) {
    const p = buildCircuit(q, { routing: 'track', support: 'bricks' });
    edit(p);
    assert.ok(checkCircuit(p).length);
    assert.throws(() => writeStructures(p));
    assert.throws(() => writeLitematic(p));
  }
});

test('长曲多路折返不越界、不串线，反序检查不依赖放置顺序', () => {
  const q = sampleProject();
  for (let j = 1; j < 8; j++)
    for (const [r, tr] of sampleProject().tracks.entries())
      for (const c of tr.clips) {
        moveClip(c, j * 400);
        q.tracks[r].clips.push(c);
      }
  const events = [...triggers(q)];
  assert.equal(events.length, 602 * 8);
  const p = buildCircuit(q, { layout: 'snake', routing: 'track', width: 48 });
  assert.equal(p.layout, 'snake');
  assert.ok(p.size.x <= 48 && p.size.z > 1000);
  assert.equal(p.lanes.length, 8);
  assert.ok(p.latency > 100);
  p.blocks.reverse();
  verify(p, events);
});

test('窄幅多路补偿可超过旧迭代上限，过大方案在放置前拒绝', () => {
  const q = project(chord(160, 40));
  const p = buildCircuit(q, { layout: 'snake', width: 9 });
  assert.equal(p.layout, 'snake');
  assert.ok(p.size.x <= 9);
  verify(p, all(q));
  const huge = project(chord(999, 500));
  const failed = buildCircuit(huge, { layout: 'snake', width: 9 });
  assert.match(failed.issues[0].message, /过大/);
  assert.equal(failed.blocks.length, 0);
  assert.equal(failed.lanes.length, 0);
});
