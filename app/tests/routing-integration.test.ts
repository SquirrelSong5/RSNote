import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { run } from '../cli/build.ts';
import { readDoc, workflow } from '../cli/workflow.js';
import { serialize } from '../native/storage.js';
import { fullScore, blockEvents } from './full-score.ts';
import { loadPlan } from '../cli/build-plan.ts';
import { voices } from '../domain/catalog.js';
import { buildCircuit, supportBlocks } from '../domain/circuit.ts';
import { blank, clip, note, track, uid } from '../domain/score.js';
import { laneIndex, noteIndex, planJSON, planManifest } from '../ui/engineering-data.ts';

import type { CircuitBlock, CircuitPlan } from '../domain/circuit.ts';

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
type Song = ReturnType<typeof concert>;

// Read only the tags used in vanilla structure tiles. Palette strings here are ASCII.
function tile(data: Buffer) {
  let p = 0;
  const int = () => data.readInt32BE((p += 4) - 4);
  function string() {
    const n = data.readUInt16BE(p);
    p += 2 + n;
    return data.toString('utf8', p - n, p);
  }
  type Tag = number | string | Tag[] | { [key: string]: Tag };
  function read(id: number): Tag {
    if (id === 3) return int();
    if (id === 8) return string();
    if (id === 9) {
      const item = data[p++];
      return Array.from({ length: int() }, () => read(item));
    }
    assert.equal(id, 10);
    const fields: Record<string, Tag> = {};
    for (let tag = data[p++]; tag; tag = data[p++]) fields[string()] = read(tag);
    return fields;
  }
  assert.equal(data[p++], 10);
  assert.equal(string(), '');
  const root = read(10);
  assert.equal(p, data.length);
  return root as {
    size: number[];
    palette: { Name: string; Properties?: Record<string, string> }[];
    blocks: { pos: number[]; state: number }[];
  };
}

async function reassemble(file: string, out: string, plan: CircuitPlan) {
  const result = await run(['export', file, '--out', out]);
  assert.ok(typeof result === 'object' && 'tiles' in result);
  const grid = new Map<string, CircuitBlock>();
  const counts: Record<string, number> = {};
  for (const part of result.tiles) {
    const { size, blocks, palette } = tile(gunzipSync(readFileSync(part.out)));
    assert.ok(size.every((n) => n > 0 && n <= 48));
    for (const { pos, state } of blocks) {
      assert.ok(pos.every((v, i) => v >= 0 && v < size[i]));
      const [x, y, z] = [part.x + pos[0], part.y + pos[1], part.z + pos[2]];
      const { Name, Properties } = palette[state];
      assert.ok(Name.startsWith('minecraft:'));
      const id = Name.slice('minecraft:'.length);
      counts[id] = (counts[id] ?? 0) + 1;
      grid.set([x, y, z].join(), { x, y, z, id, props: Properties ?? {} });
    }
  }
  assert.equal(grid.size, plan.blocks.length);
  assert.deepEqual(counts, plan.materials);
  const at = (x: number, y: number, z: number) => grid.get([x, y, z].join());
  for (const { x, y, z, id, props } of plan.blocks) {
    assert.equal(at(x, y, z)?.id, id);
    assert.deepEqual(at(x, y, z).props, props);
  }
  return { at, tiles: result.tiles.length };
}

// Walk forward from the button using only reassembled block states. A repeater
// faces its input. No lane length, bend coordinates or delay compensation formula.
function trace(p: CircuitPlan, at: Awaited<ReturnType<typeof reassemble>>['at']) {
  const start = at(p.start.x, p.start.y, p.start.z);
  assert.equal(start.id, 'stone_button');
  const pulses = new Map([[start, { tick: 0, power: 15, lane: -1 }]]);
  const steps = [
    [1, 0, 'west'],
    [-1, 0, 'east'],
    [0, 1, 'north'],
    [0, -1, 'south'],
  ] as const;
  for (const [b, { tick, power, lane }] of pulses) {
    if (b.id === 'note_block') continue;
    for (const [dx, dz, input] of steps) {
      const next = at(b.x + dx, b.y, b.z + dz);
      if (!next) continue;
      if (b.id === 'repeater' && b.props.facing !== input) continue;
      if (next.id === 'repeater') {
        if (next.props.facing !== input) continue;
        assert.ok(power > 0);
        pulses.set(next, {
          tick: tick + Number(next.props.delay),
          power: 15,
          lane: lane < 0 && dx ? b.z : lane,
        });
      } else if (next.id === 'redstone_wire') {
        if (!pulses.has(next))
          pulses.set(next, { tick, power: b.id === 'redstone_wire' ? power - 1 : 15, lane });
      } else if (b.id === 'repeater' || (b.id === p.support && next.id === 'note_block')) {
        assert.ok(!pulses.has(next));
        pulses.set(next, { tick, power: 15, lane });
      }
    }
  }
  assert.equal(pulses.size, p.blocks.filter((b) => b.y === 2).length);
  return pulses;
}

function replay(song: Song, p: CircuitPlan, at: Awaited<ReturnType<typeof reassemble>>['at']) {
  const pulses = trace(p, at);
  const source = new Map(
    song.tracks.flatMap((tr, r) => tr.clips[0].ns.map((n) => [n.id, { ...n, r }] as const)),
  );
  assert.equal(source.size, 1552);
  const { notes, groups } = noteIndex(p.blocks);
  assert.equal(groups.get(0).length, 11);
  assert.equal(groups.get(Math.floor((96 * 2549) / 199)).length, 13);
  const index = laneIndex(p, notes);
  const keys = new Map<number, Set<string | number>>();
  const returned = new Set<number>();
  for (const n of notes) {
    const actual = at(n.x, n.y, n.z);
    const { tick, lane } = pulses.get(actual);
    const expected = source.get(n.noteId);
    assert.ok(source.delete(n.noteId));
    const { r, t, i, k } = expected;
    assert.deepEqual([n.r, n.t, n.i, n.k, tick], [r, t, i, k, t + p.latency]);
    assert.deepEqual([actual.props.instrument, actual.props.note], [voices[i].id, String(k)]);
    assert.equal(at(n.x, 1, n.z).id, (i >= 16 ? 'waxed_' : '') + voices[i].block);
    if (i === 8) assert.equal(at(n.x, 0, n.z).id, p.support);
    assert.equal(index.lanes[index.line(n)].z, lane);
    if (n.z > lane + 1) returned.add(r);
    if (!keys.has(lane)) keys.set(lane, new Set());
    keys
      .get(lane)
      .add({ track: r, compact: 0, group: song.tracks[r].group ?? r, instrument: i }[p.routing]);
  }
  assert.equal(source.size, 0);
  assert.equal(keys.size, p.lanes.length);
  assert.equal(keys.size, { track: 10, compact: 7, group: 8, instrument: 15 }[p.routing]);
  for (const set of keys.values()) assert.equal(set.size, 1);
  assert.equal(returned.size, p.layout === 'snake' ? 7 : 0);
  assert.equal(p.reset, p.latency + 2549 + 10);
}

test('七轨 255 秒和弦工程：从 CLI 分片重放，核对分线、材料和桌面清单', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-routing-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const song = concert();
  // Keep the original 48-block replay baseline. auto-width.test.ts covers recommendations.
  const width = 48;
  const file = join(dir, 'concert.rsn');
  const options = { start: 0, end: Infinity, mode: 'full' } as const;
  const cases = [
    ['compact', 'straight', 'stone'],
    ['track', 'snake', 'stone'],
    ['compact', 'snake', 'smooth_stone'],
    ['instrument', 'snake', 'bricks'],
    ['group', 'snake', 'polished_andesite'],
  ] as const;
  assert.deepEqual(supportBlocks.slice(0, 6), [
    'stone',
    'smooth_stone',
    'cobblestone',
    'stone_bricks',
    'bricks',
    'polished_andesite',
  ]);
  for (const [routing, layout, support] of cases) {
    const legacy = layout === 'straight';
    const name = routing + '-' + layout;
    const project =
      legacy || routing === 'track'
        ? song
        : {
            ...song,
            buildRouting: routing,
            buildLayout: 'snake' as const,
            buildWidth: width,
            buildSupport: support,
          };
    writeFileSync(file, JSON.stringify({ format: 'RSNote-prototype-1', project }));
    const json = join(dir, name + '.json');
    const args = legacy ? ['--layout', layout, '--routing', routing] : [];
    await run(['generate', file, ...args, '--width', String(width), '--out', json]);
    const p = loadPlan(json, options).plan;
    assert.deepEqual(
      p.issues.filter((i) => i.level === 'error'),
      [],
    );
    assert.deepEqual(
      [p.routing, p.layout, p.width, p.support, p.hits, p.ticks],
      [routing, layout, width, support, 1552, 2550],
    );
    if (!legacy) assert.ok(p.size.x <= width);
    const { at, tiles } = await reassemble(json, join(dir, name + '.nbt'), p);
    replay(song, p, at);
    const csv = join(dir, name + '.csv');
    await run(['materials', json, '--out', csv]);
    const rows = readFileSync(csv, 'utf8').split('\r\n').slice(1);
    assert.deepEqual(
      Object.fromEntries(
        rows.map((row) => {
          const [id, , count] = row.slice(1, -1).split('","');
          return [id, Number(count)];
        }),
      ),
      p.materials,
    );
    const desktop = join(dir, 'desktop.json');
    const settings = { ...options, routing, layout, support, width } as const;
    const circuit = legacy ? buildCircuit(song) : buildCircuit(song, settings);
    writeFileSync(desktop, planJSON(planManifest(circuit, song, settings)));
    const loaded = loadPlan(desktop, options).plan;
    const { blocks, ...meta } = loaded;
    const { blocks: expected, ...cli } = p;
    assert.deepEqual(meta, cli);
    assert.equal(blocks.length, expected.length);
    blocks.forEach((b, i) => assert.deepEqual(b, expected[i]));
    t.diagnostic(
      JSON.stringify({
        routing,
        layout,
        size: p.size,
        lines: p.lanes.length,
        tiles,
        blocks: p.blocks.length,
        repeaters: p.materials.repeater,
        dust: p.materials.redstone_wire,
        latency: p.latency,
        reset: p.reset,
        warnings: p.issues.filter((i) => i.level === 'warning').length,
      }),
    );
  }
});

test('旧工程完整保留同刻复音和延音，逐音核对保存、施工与原版结构', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-full-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'old.rsn'),
    saved = join(dir, 'saved.rsn');
  const { project, expected } = fullScore();
  assert.equal(expected.length, 838);
  const events = expected.map(({ id, t, r, i, k }) => [id, t, r, i, k]);
  const raw = JSON.stringify({ format: 'RSNote-prototype-1', project });
  writeFileSync(file, raw);
  const doc = readDoc(file).doc;
  assert.deepEqual(doc.project, project);
  writeFileSync(saved, serialize(doc));
  assert.deepEqual(readDoc(saved).doc.project, project);
  const hits = await workflow('triggers', [saved], { audible: true });
  assert.ok(Array.isArray(hits));
  assert.deepEqual(
    hits.filter((n) => n.a > 0),
    expected,
  );
  const json = join(dir, 'plan.json');
  await run(['plan', saved, '--out', json]);
  const { plan } = loadPlan(json, { mode: 'full', start: 0, end: Infinity });
  assert.deepEqual(blockEvents(plan.blocks), events);
  const materials = await run(['materials', file]);
  assert.ok(typeof materials === 'object' && 'materials' in materials);
  assert.equal(materials.materials.note_block, expected.length);
  assert.deepEqual(materials.materials, plan.materials);
  for (const cmd of ['layers', 'tune']) {
    const table = await run([cmd, file]);
    assert.ok(typeof table === 'object' && 'layers' in table);
    assert.deepEqual(blockEvents(table.layers.flatMap((l) => l.blocks)), events);
  }
  const range = await run(['plan', file, '--start', '1', '--end', '829', '--routing', 'compact']);
  assert.ok(typeof range === 'object' && 'blocks' in range);
  assert.deepEqual(
    blockEvents(range.blocks),
    events.filter(([, t]) => Number(t) >= 1 && Number(t) < 829),
  );
  const { at } = await reassemble(json, join(dir, 'full.nbt'), plan);
  const pulses = trace(plan, at);
  const actual = noteIndex(plan.blocks).notes.map((n) => {
    const block = at(n.x, n.y, n.z);
    return [
      n.noteId,
      pulses.get(block).tick - plan.latency,
      n.r,
      block.props.instrument,
      Number(block.props.note),
    ];
  });
  assert.deepEqual(
    actual,
    expected.map(({ id, t, r, i, k }) => [id, t, r, voices[i].id, k]),
  );
  assert.equal(readFileSync(file, 'utf8'), raw);
  assert.deepEqual(readDoc(saved).doc.project, project);
});

test('超出真实触发上限拒绝建造，不截断或改写工程', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-limit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'large.rsn'),
    out = join(dir, 'plan.json');
  const project = { ...blank(), revision: uid() };
  const ns = Array.from({ length: 17 }, (_, k) => ({
    ...note(0, 0, k),
    tail: { kind: 'repeat', ticks: 6000, step: 1 },
  }));
  project.tracks[0].clips = [clip(0, 6000, ns)];
  const raw = serialize({ format: 'RSNote-prototype-1', project });
  writeFileSync(file, raw);
  await assert.rejects(run(['plan', file, '--out', out]), /触发过多/);
  assert.throws(() => readFileSync(out), { code: 'ENOENT' });
  assert.equal(readFileSync(file, 'utf8'), raw);
});
