import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sampleProject } from '../domain/sample.js';
import { buildCircuit, checkCircuit, writeLitematic, writeStructures } from '../domain/circuit.ts';
import { gunzipSync, unzipSync } from 'fflate';
import { decode, pcm } from '../cli/audio.js';
import { archive, makePack, makeSample } from '../native/samples.ts';
import { writeCircuitPack } from '../native/circuit-pack.ts';
import { deliverProject } from '../domain/delivery.ts';
import { introFiles } from '../domain/intro.ts';
import { writePlacement } from '../domain/schematic.ts';
import { hash } from '../native/storage.js';
import { voices } from '../domain/catalog.js';
import { midi } from '../domain/pitch.ts';
import { threeRouteProject } from './playback-circuit-fixture.ts';
import { circuitNeedsSoundPack } from '../domain/circuit-sound.ts';
import { spatial } from '../cli/build-audio.ts';
import { planManifest } from '../ui/engineering-data.ts';

import type { CircuitBlock, CircuitPosition } from '../domain/circuit.ts';

type Tag = number | bigint | string | Tag[] | { [name: string]: Tag };
type State = { Name: string; Properties?: Record<string, string> };
type Projection = {
  MinecraftDataVersion: number;
  Metadata: { Name: string; TotalBlocks: number };
  Regions: { RSNote: { Size: CircuitPosition; BlockStatePalette: State[]; BlockStates: bigint[] } };
};
type Structure = {
  DataVersion: number;
  size: number[];
  palette: State[];
  blocks: { pos: number[]; state: number; nbt?: { note_block_sound: string } }[];
  entities: Tag[];
};

test('同轨自动混合实际交付仅覆盖空闲底座，选段、投影和片头保留绑定', async () => {
  const q = threeRouteProject();
  const original = structuredClone(q);
  const build = (options = {}) => buildCircuit(q, options);
  const plan = build();
  assert.deepEqual(checkCircuit(plan), []);
  assert.deepEqual(plan.sounds.stats, { vanilla: 15, bases: 2, heads: 1, unassigned: 0 });
  const [, base, repeated, head] = plan.sounds.events.slice(-4);
  assert.equal(base.event, 'block.note_block.flute');
  assert.equal(repeated.event, base.event);
  assert.equal(head.event, 'note.harp.121');
  const zip = async (files: Record<string, Uint8Array>) => archive(files);
  const bundle = unzipSync(await deliverProject(plan, q, 20, zip, async (pack) => makePack(pack), writeCircuitPack));
  const files = unzipSync(bundle['resources.zip']);
  const json = (path: string) => JSON.parse(Buffer.from(files[path]).toString());
  const baseEvents = json('assets/minecraft/sounds.json');
  const headEvents = json('assets/rsnote/sounds.json');
  assert.deepEqual(Object.keys(baseEvents), [base.event]);
  assert.deepEqual(Object.keys(headEvents), [head.event]);
  const vanilla = plan.sounds.events.filter((e) => e.vanilla);
  for (const e of vanilla) assert.ok(!Object.hasOwn(baseEvents, e.event));
  for (const [event, options] of [[base.event, baseEvents[base.event]], [head.event, headEvents[head.event]]]) {
    assert.deepEqual(options, { replace: true, sounds: ['rsnote:circuit/' + event] });
    assert.ok(files['assets/rsnote/sounds/circuit/' + event + '.ogg']?.length);
  }

  const nbt = parse<Structure>(gunzipSync(bundle['structure.nbt']));
  const cells = new Map(nbt.blocks.map((b) => [b.pos.join(), b]));
  for (const b of plan.blocks.filter((b) => b.id === 'note_block')) {
    const { x, y, z, sound } = b;
    const at = (dy: number) => cells.get([x, y + dy, z].join());
    assert.equal(nbt.palette[at(-1).state].Name, 'minecraft:' + voices[sound.slot].block);
    assert.equal(nbt.palette[at(0).state].Properties.note, String(sound.clicks));
    assert.equal(at(1)?.nbt?.note_block_sound, sound.head ? 'rsnote:' + head.event : undefined);
    if (sound.vanilla) assert.equal(nbt.palette[at(0).state].Properties.instrument, voices[sound.i].id);
  }
  const litematic = parse<{ Regions: { RSNote: { TileEntities: { note_block_sound: string }[] } } }>(
    gunzipSync(bundle['music.litematic']),
  );
  assert.deepEqual(litematic.Regions.RSNote.TileEntities.map((b) => b.note_block_sound), ['rsnote:' + head.event]);
  const intro = await introFiles(plan, q);
  assert.equal(intro.manifest.soundScheme, 'auto');
  assert.equal(intro.manifest.needsPack, true);
  const harp = intro.manifest.stations.filter((s) => s.voice === 'harp');
  assert.deepEqual(harp.map((s) => s.sound.route), ['vanilla', 'base', 'head']);
  assert.deepEqual(build({ start: 18, end: 19 }).sounds.events, [head]);
  const onlyVanilla = build({ start: 0, end: 1 });
  assert.equal(circuitNeedsSoundPack(onlyVanilla), false);
  assert.equal((await introFiles(onlyVanilla, q)).manifest.needsPack, false);
  const vanillaBundle = unzipSync(await deliverProject(onlyVanilla, q, 1, zip, async (pack) => makePack(pack), writeCircuitPack));
  assert.ok(!vanillaBundle['resources.zip']);
  const noHeads = build({ soundScheme: 'no-heads' });
  assert.ok(noHeads.issues.some((issue) => issue.level === 'error' && issue.noteId === head.noteId));
  assert.ok(buildCircuit({ ...q, gameVersion: '1.19.4' }).issues.some((issue) => issue.code === 'head-target'));
  const forged = structuredClone(plan);
  const v = forged.sounds.events[0];
  Object.assign(forged.sounds.events.find((e) => e.route === 'base'), { event: v.event, slot: v.slot });
  await assert.rejects(writeCircuitPack(forged));
  assert.deepEqual(q, original);
});

test('自动混合保留同音的不同实录和裁到片段末尾的独立淡出', async () => {
  const rate = 12000;
  const recording = (articulation: string, frequency: number, ms: number, durationMs: [number, number]) =>
    makeSample({
      id: 'harp', root: 60, file: articulation + '.wav',
      bytes: pcm(Float32Array.from({ length: ms * rate / 1000 },
        (_, i) => 0.4 * Math.sin(2 * Math.PI * frequency * i / rate)), rate),
      layer: { articulation, velocity: [0, 1], durationMs, source: '合成测试信号' },
    });
  const samples = await Promise.all([
    recording('short', 261.6, 200, [200, 200]), recording('long', 263, 600, [400, 400]),
  ]);
  const q = {
    name: '同音两种奏法', gameVersion: '1.21.11', samples,
    buildSoundScheme: 'auto' as const, buildRelease: 'exact' as const,
    tracks: [{ name: '旋律', clips: [{ a: 0, b: 3, ns: [
      { id: 'a', i: 0, k: 6, t: 1, a: 0.5, articulation: 'short', tail: { kind: 'recording', ticks: 2 } },
      { id: 'b', i: 0, k: 6, t: 1, a: 0.5, articulation: 'long', tail: { kind: 'recording', ticks: 4 } },
      { id: 'c', i: 1, k: 12, t: 1, a: 0.5 },
    ] }] }],
  };
  const plan = buildCircuit(q);
  assert.deepEqual(checkCircuit(plan), []);
  const [base, head, vanilla] = plan.sounds.events;
  assert.deepEqual([base.route, head.route, vanilla.route], ['base', 'head', 'vanilla']);
  assert.equal(base.midi, head.midi);
  assert.equal(head.durationMs, 400);
  assert.deepEqual(head.release, { ms: 200, fadeMs: 25 });
  const files = unzipSync(await writeCircuitPack(plan, q));
  assert.deepEqual(Buffer.from(files['assets/rsnote/sounds/circuit/' + base.event + '.ogg']), Buffer.from(samples[0].ogg, 'base64'));
  assert.match(head.event, /\.release\.200$/);
  const decoded = await decode(Buffer.from(files['assets/rsnote/sounds/circuit/' + head.event + '.ogg']));
  assert.equal(Math.round(decoded.data.length * 1000 / decoded.sampleRate), 200);
  const last = decoded.data.slice(-Math.round(decoded.sampleRate / 200));
  assert.ok(last.every((v) => Math.abs(v) < 0.12));
  const listener = plan.blocks.find((b) => b.id === 'note_block' && b.noteId === head.noteId);
  const rendered = await spatial(planManifest(plan, q, {}), '', listener, 1, q);
  assert.equal(rendered.audible, 1);
  assert.deepEqual(rendered.synthetic, []);
  const onset = 44 + (plan.latency + head.t) * 2400 * 4;
  const release = onset + 4800 * 4;
  assert.ok(rendered.bytes.subarray(onset, release).some((v) => v !== 0));
  assert.ok(rendered.bytes.subarray(release).every((v) => v === 0));
  const missing = buildCircuit({ ...q, samples: samples.slice(0, 1) });
  assert.ok(missing.issues.some((i) => i.code === 'recording-missing' && i.noteId === head.noteId));
  assert.ok(buildCircuit(q, { soundScheme: 'no-heads' }).issues.some((i) => i.code === 'recording-release'));
});

test('C4 三层按同刻独立放置、原样打包并回读混合与全头颅分片', async () => {
  // Synthetic signals exercise the binding and byte preservation only.
  const layers = [
    { ms: 200, level: 0.22, velocity: [0, 0.4], durationMs: [100, 300] },
    { ms: 650, level: 0.74, velocity: [0.6, 1], durationMs: [400, 800] },
    { ms: 850, level: 0.28, velocity: [0, 0.4], durationMs: [400, 1000] },
  ] as const;
  const samples = await Promise.all(layers.map(async ({ ms, level, velocity, durationMs }, j) => {
    const rate = 44100;
    const signal = Float32Array.from({ length: rate * ms / 1000 }, (_, k) =>
      level * Math.sin(2 * Math.PI * 261.6256 * k / rate) * Math.min(1, k / 300, (rate * ms / 1000 - k) / 300),
    );
    return makeSample({
      id: 'harp', root: 60, file: 'synthetic-' + j + '.wav', bytes: pcm(signal, rate),
      layer: { articulation: 'natural', velocity: [...velocity], durationMs: [...durationMs], source: '合成测试信号' },
    });
  }));
  const ns = [
    { id: 'soft-short', t: 0, i: 0, k: 6, a: 0.2, tail: { kind: 'recording', ticks: 2 } },
    { id: 'hard-long', t: 0, i: 0, k: 6, a: 0.8, tail: { kind: 'recording', ticks: 6 } },
    { id: 'soft-long', t: 0, i: 0, k: 6, a: 0.2, tail: { kind: 'recording', ticks: 8 } },
    { id: 'soft-short-repeat', t: 105, i: 0, k: 6, a: 0.2, tail: { kind: 'recording', ticks: 3 } },
  ];
  const primary = { name: 'C4', clips: [{ a: 0, b: 120, ns }] };
  const reserved = voices.slice(1, 16).map(({ id }, j) => ({
    name: id, clips: [{ a: 0, b: 120, ns: [{ id, i: j + 1, k: 12, a: 1, t: 10 + j }] }],
  }));
  const q = { name: '合成验证', gameVersion: '1.21.9', samples, tracks: [primary] };
  const mixed = { ...q, tracks: [primary, ...reserved] };
  const exportCases = [
    [q, 'extended', 'recordings', 0],
    [mixed, 'extended', 'hybrid', 2],
    [q, 'heads', 'recordings', 4],
  ] as const;
  const object = (data: Uint8Array) => JSON.parse(Buffer.from(data).toString());
  for (const [project, range, soundMode, headCount] of exportCases) {
    const plan = buildCircuit(project, { range, soundMode });
    assert.deepEqual(plan.issues.filter((issue) => issue.level === 'error'), []);
    const original = new Map(plan.blocks.map((b) => [[b.x, b.y, b.z].join(), b]));
    const tiles = writeStructures(plan);
    assert.ok(tiles.length > 1);
    const rebuilt = [];
    for (const tile of tiles) {
      const structure = parse<Structure>(tile.bytes);
      if (headCount) assert.ok(structure.DataVersion >= 4554);
      for (const { pos, state, nbt } of structure.blocks) {
        assert.ok(pos.every((p, axis) => p >= 0 && p < structure.size[axis]));
        const [x, y, z] = [tile.x + pos[0], tile.y + pos[1], tile.z + pos[2]];
        const b = original.get([x, y, z].join());
        const { Name, Properties } = structure.palette[state];
        assert.ok(b);
        match(b, structure.palette[state]);
        assert.ok(original.delete([x, y, z].join()));
        rebuilt.push({ ...b, id: Name.slice(10), props: Properties ?? {}, nbt });
      }
    }
    assert.equal(original.size, 0);
    assert.deepEqual(checkCircuit({ ...plan, blocks: rebuilt }), []);
    const cells = new Map(rebuilt.map((b) => [[b.x, b.y, b.z].join(), b]));
    const heads = rebuilt.filter((b) => b.id === 'player_head');
    assert.equal(heads.length, headCount);
    const score = rebuilt.filter((b) => b.id === 'note_block' && b.i === 0).sort((a, b) =>
      ns.findIndex((n) => n.id === a.noteId) - ns.findIndex((n) => n.id === b.noteId),
    );
    assert.deepEqual(score.map((b) => b.t), [0, 0, 0, 105]);
    assert.equal(new Set(score.slice(0, 3).map((b) => b.sound.event)).size, 3);
    assert.equal(score[0].sound.event, score[3].sound.event);

    const files = unzipSync(await writeCircuitPack(plan, project));
    const { mapping } = object(files['circuit.json']);
    assert.equal(mapping.length, 3);
    assert.equal(Object.keys(files).filter((path) => path.endsWith('.ogg')).length, 3);
    for (const [j, b] of score.entries()) {
      const top = cells.get([b.x, b.y + 1, b.z].join());
      const isHead = b.props.instrument === 'custom_head';
      const namespace = isHead ? 'rsnote' : 'minecraft';
      const event = namespace + ':' + b.sound.event;
      if (isHead) {
        assert.equal(top.nbt.note_block_sound, event);
        assert.equal(cells.get([b.x, b.y - 1, b.z].join()).id, 'dirt');
        assert.equal(b.props.note, '0');
      } else {
        assert.equal(top, undefined);
        assert.equal(b.props.note, '12');
      }
      const binding = object(files['assets/' + namespace + '/sounds.json'])[b.sound.event];
      assert.deepEqual(binding, { replace: true, sounds: ['rsnote:circuit/' + b.sound.event] });
      const ogg = Buffer.from(files[binding.sounds[0].replace('rsnote:', 'assets/rsnote/sounds/') + '.ogg']);
      const sample = samples[j % 3];
      assert.deepEqual(ogg, Buffer.from(sample.ogg, 'base64'));
      const row = mapping.find((row) => row.event === event);
      assert.equal(row.sourceHash, hash(Buffer.from(sample.original, 'base64')));
      assert.equal(row.sha256, hash(ogg));
      assert.deepEqual(row.keys, [{ midi: 60, clicks: isHead ? 0 : 12, playbackShift: 0 }]);
      assert.deepEqual(row.recordingLayers[0].layer, sample.layer);
      const decoded = await decode(ogg);
      assert.equal(Math.round(decoded.data.length / decoded.sampleRate * 1000), layers[j % 3].ms);
    }
    for (const event of plan.sounds.events.filter((e) => e.vanilla))
      assert.ok(!object(files['assets/minecraft/sounds.json'])[event.event]);

    const intro = await introFiles(plan, project);
    const introBlocks = parse<Structure>(gunzipSync(intro.files['intro.nbt']));
    const stations = intro.manifest.stations.filter((s) => s.voice === 'harp');
    assert.equal(stations.length, 3);
    for (const station of stations) {
      assert.equal(station.sample.sourceHash, mapping.find((m) => m.event === station.event).sourceHash);
      const { x, y, z } = station.note;
      const above = introBlocks.blocks.find((b) => b.pos.join() === [x, y + 1, z].join());
      assert.equal(above?.nbt?.note_block_sound, station.sound.head ? station.event : undefined);
    }
    const bundle = unzipSync(await deliverProject(plan, project, 120, async (files) => archive(files), async (pack) => makePack(pack), writeCircuitPack));
    if (headCount) {
      const overlay = unzipSync(bundle['transparent-heads.zip']);
      const paths = Object.keys(files).filter((path) => path.endsWith('.png'));
      assert.equal(paths.length, 1);
      assert.match(paths[0], /^assets\/rsnote\/textures\/module\/soft-short\/harp\.png$/);
      assert.deepEqual(Object.keys(overlay).sort(), ['pack.mcmeta', ...paths].sort());
    } else assert.equal(bundle['transparent-heads.zip'], undefined);
  }

  const vanilla = buildCircuit({ ...q, buildSoundMode: 'recordings' }, { range: 'vanilla' });
  assert.ok(vanilla.pureVanilla);
  assert.ok(vanilla.sounds.events.every((e) => e.slot === 0 && e.clicks === 6 && !e.recording));
  await assert.rejects(writeCircuitPack(vanilla));
  assert.ok(buildCircuit(mixed, { range: 'extended', soundMode: 'recordings' }).issues.some((i) => i.code === 'recording-slots'));
  assert.ok(buildCircuit({ ...mixed, gameVersion: '1.19.4' }, { range: 'extended', soundMode: 'hybrid' }).issues.some((i) => i.code === 'recording-target'));
  const older = { ...q, gameVersion: '1.20' };
  const oldPlan = buildCircuit(older, { range: 'heads', soundMode: 'recordings' });
  const placement = new TextDecoder().decode(writePlacement(oldPlan, older.gameVersion));
  assert.match(placement, /minecraft:player_head\[rotation=0\].*"note_block_sound":"rsnote:note\.harp\.recording\.[0-9a-f]{64}"/);
  assert.doesNotMatch(placement, /"profile"/);
  await assert.rejects(writeCircuitPack(oldPlan, q), /版本不一致/);
  await assert.rejects(writeCircuitPack(oldPlan, { ...older, samples: samples.slice(0, 2) }), /缺少匹配/);

  const conflict = buildCircuit(q, { range: 'extended', soundMode: 'recordings' });
  const [a, b] = conflict.sounds.events;
  Object.assign(b, { slot: a.slot, event: a.event });
  assert.ok(checkCircuit(conflict).some((i) => i.message.includes('底座重复占用')));
  await assert.rejects(writeCircuitPack(conflict, q));

  const alias = { ...samples[0], id: voices[1].id };
  const other = { ...ns[0], id: 'other-voice', i: 1, k: 72 - midi(12, 1) };
  const shared = {
    ...q, samples: [...samples, alias],
    tracks: [primary, { ...primary, clips: [{ a: 0, b: 120, ns: [other] }] }],
  };
  const plan = buildCircuit(shared, { range: 'extended', soundMode: 'recordings' });
  assert.deepEqual(plan.issues.filter((i) => i.level === 'error'), []);
  const sameEvent = plan.sounds.events.filter((e) => e.recording.sha256 === alias.sha256);
  assert.equal(sameEvent.length, 3);
  assert.equal(new Set(sameEvent.map((e) => e.event)).size, 1);
  const pack = unzipSync(await writeCircuitPack(plan, shared));
  const binding = object(pack['circuit.json']).mapping.find((row) => row.sourceHash === alias.sha256);
  assert.deepEqual(binding.recordingLayers.map((row) => row.voice).sort(), ['harp', alias.id].sort());
  await assert.rejects(writeCircuitPack(plan, {
    ...shared, samples: [...samples, { ...alias, ogg: samples[1].ogg }],
  }), /OGG.*不一致/);
});

// Minimal independent reader for the emitted Java NBT tags.
function parse<T>(bytes: Uint8Array): T {
  assert.ok(bytes instanceof Uint8Array);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  const byte = () => view.getUint8(p++);
  const int = () => view.getInt32((p += 4) - 4);
  const long = () => view.getBigUint64((p += 8) - 8);
  function utf() {
    const length = view.getUint16(p);
    p += 2;
    const end = p + length;
    let value = '';
    while (p < end) {
      const c = byte();
      value += String.fromCharCode(
        c < 128
          ? c
          : c < 224
            ? ((c & 31) << 6) | (byte() & 63)
            : ((c & 15) << 12) | ((byte() & 63) << 6) | (byte() & 63),
      );
    }
    assert.equal(p, end);
    return value;
  }
  function read(type: number): Tag {
    switch (type) {
      case 3:
        return int();
      case 4:
        return long();
      case 8:
        return utf();
      case 9: {
        const item = byte();
        return Array.from({ length: int() }, () => read(item));
      }
      case 10: {
        const obj: Record<string, Tag> = {};
        for (let tag = byte(); tag; tag = byte()) obj[utf()] = read(tag);
        return obj;
      }
      case 12:
        return Array.from({ length: int() }, long);
      default:
        throw Error('Unexpected NBT tag ' + type);
    }
  }
  assert.equal(byte(), 10);
  assert.equal(utf(), '');
  const root = read(10);
  assert.equal(p, bytes.length);
  return root as T;
}
function match(b: CircuitBlock, state: State) {
  assert.equal(state.Name, 'minecraft:' + b.id);
  assert.deepEqual(state.Properties ?? {}, b.props);
}

test('从直线 NBT 中继器和资源包回读跨八度、同音延音、和弦与停顿', async () => {
  const rate = 44100;
  const wave = Float32Array.from(
    { length: rate * 0.4 },
    (_, j) =>
      0.45 * Math.sin((2 * Math.PI * 370 * j) / rate) * Math.min(1, j / 200, (17640 - j) / 500),
  );
  const sample = await makeSample({ id: 'harp', file: '400ms.wav', bytes: pcm(wave, rate) });
  const ns = [0, 8, 12].map((t, j) => ({ t, id: String(j), i: 0, k: j * 12, a: 1 }));
  const held = ns.map((n, j) => ({
    ...n,
    k: 12,
    ...(j < 2 ? { tail: { kind: 'hold', ticks: j ? 4 : 8 } } : {}),
  }));
  const chord = [ns[0], { ...ns[2], t: 0 }, ns[1]];
  const out =
    process.env.RSNOTE_DURATION_PROOF === '1' && mkdtempSync(join(tmpdir(), 'rsnote-66-'));
  if (out) console.log(out);
  for (const range of ['extended', 'heads'] as const) {
    for (const [label, notes, mode, times, lengths] of [
      ['octave', ns, 'full', [0, 8, 12], [800, 400, 200]],
      ['hold', held, 'full', [0, 2, 4, 6, 8, 10, 12], Array(7).fill(400)],
      ['natural', held, 'natural', [0, 8, 12], [400, 400, 400]],
      ['chord', chord, 'full', [0, 0, 8], [800, 200, 400]],
    ] as const) {
      const q = {
        gameVersion: '26.1.2',
        name: '时长',
        samples: [sample],
        tracks: [{ clips: [{ a: 0, b: 16, ns: notes }] }],
      };
      const plan = buildCircuit(q, { range, mode, layout: 'straight' });
      const tiles = writeStructures(plan);
      assert.equal(tiles.length, 1);
      const root = parse<Structure>(tiles[0].bytes);
      const pack = await writeCircuitPack(plan, q);
      const files = unzipSync(pack);
      const sounds = JSON.parse(
        Buffer.from(
          files['assets/' + (range === 'heads' ? 'rsnote' : 'minecraft') + '/sounds.json'],
        ).toString(),
      );
      const blocks = (id: string) =>
        root.blocks.filter((b) => root.palette[b.state].Name === 'minecraft:' + id);
      const delays = blocks('repeater');
      const mix = new Float32Array(rate * 2);
      const events = new Set<string>();
      const hits = [];
      for (const b of blocks('note_block')) {
        const [x, y, z] = b.pos;
        const at = (dy: number) => root.blocks.find((n) => n.pos.join() === [x, y + dy, z].join());
        const props = root.palette[b.state].Properties;
        const custom = props.instrument === 'custom_head';
        assert.equal(custom, range === 'heads');
        if (custom) assert.equal(root.palette[at(-1).state].Name, 'minecraft:dirt');
        const key = custom
          ? at(1).nbt.note_block_sound.slice(7)
          : 'block.note_block.' + props.instrument;
        events.add(key);
        const path = sounds[key].sounds[0].replace('rsnote:', 'assets/rsnote/sounds/') + '.ogg';
        const { data, sampleRate } = await decode(Buffer.from(files[path]));
        const speed = custom ? 1 : 2 ** ((Number(props.note) - 12) / 12);
        // Single straight lane, one initial redstone tick from the button.
        const t = delays
          .filter((r) => r.pos[0] < x)
          .reduce((sum, r) => sum + Number(root.palette[r.state].Properties.delay), -1);
        const step = (speed * sampleRate) / rate;
        hits.push({ t, ms: Math.round((data.length / step / rate) * 1000) });
        for (let j = 0; j * step < data.length; j++)
          mix[(t * rate) / 10 + j] += data[Math.floor(j * step)];
      }
      hits.sort((a, b) => a.t - b.t || b.ms - a.ms);
      assert.deepEqual(
        hits.map((h) => h.t),
        times,
      );
      assert.deepEqual(
        hits.map((h) => h.ms),
        lengths,
      );
      if (notes === held) assert.equal(events.size, 1);
      if (out) {
        const prefix = join(out, range + '-' + label);
        writeFileSync(prefix + '.wav', pcm(mix, rate));
        writeFileSync(prefix + '.nbt', tiles[0].bytes);
        writeFileSync(prefix + '.zip', pack);
      }
    }
  }
});

test('新版支撑方块决定数据版本，投影和结构保留柱体方向', () => {
  const q = { ...sampleProject(), gameVersion: '26.4' };
  const p = buildCircuit(q, { support: 'calcite_pillar' });
  const projection = parse<Projection>(writeLitematic(p));
  assert.equal(projection.MinecraftDataVersion, 5136);
  const pillar = projection.Regions.RSNote.BlockStatePalette.find(
    (b) => b.Name === 'minecraft:calcite_pillar',
  );
  assert.deepEqual(pillar.Properties, { axis: 'y' });
  const tile = parse<Structure & { DataVersion: number }>(writeStructures(p)[0].bytes);
  assert.equal(tile.DataVersion, 5136);
  assert.deepEqual(
    tile.palette.find((b) => b.Name === pillar.Name),
    pillar,
  );
});

test('头颅跨分片和投影按坐标保留声音及本地皮肤，不把实体数据合并进调色板', () => {
  const ns = Array.from({ length: 100 }, (_, t) => ({
    id: String(t),
    t,
    i: t % 2,
    k: (t % 60) - 20,
    a: 1,
  }));
  for (const gameVersion of ['1.20', '1.20.5', '1.21.9', '26.1.2']) {
    const p = buildCircuit(
      { name: '拼接', gameVersion, tracks: [{ clips: [{ a: 0, b: 100, ns }] }] },
      { range: 'heads' },
    );
    const modern = !gameVersion.startsWith('1.20');
    const expected = p.blocks
      .filter((b) => b.id === 'player_head')
      .map(({ x, y, z, sound }) => ({
        x,
        y,
        z,
        id: 'minecraft:skull',
        note_block_sound: 'rsnote:' + sound.event,
        ...(modern
          ? { profile: { texture: 'rsnote:module/0/' + (sound.i ? 'pling' : 'harp') } }
          : {}),
      }));
    assert.equal(expected.length, 100);
    const projection = parse<{ Regions: { RSNote: { TileEntities: unknown[] } } }>(
      writeLitematic(p),
    );
    assert.deepEqual(projection.Regions.RSNote.TileEntities, expected);
    const tiles = writeStructures(p);
    assert.ok(tiles.length > 1);
    const actual = [];
    for (const { x, y, z, bytes } of tiles) {
      const root = parse<Structure & { DataVersion: number }>(bytes);
      assert.equal(root.DataVersion, modern ? 4554 : 3463);
      for (const b of root.blocks) {
        if (root.palette[b.state].Name !== 'minecraft:player_head') {
          assert.ok(!('nbt' in b));
          continue;
        }
        const [u, v, w] = b.pos;
        const note = root.blocks.find((n) => n.pos.join() === [u, v - 1, w].join());
        assert.equal(root.palette[note.state].Properties.instrument, 'custom_head');
        assert.equal(root.palette[note.state].Properties.note, '0');
        assert.ok('nbt' in b && typeof b.nbt === 'object');
        actual.push({ x: x + u, y: y + v, z: z + w, ...b.nbt });
      }
    }
    assert.deepEqual(new Set(actual), new Set(expected));
  }
});

test('投影回读每格，包括跨 long 的调色板索引和空气', () => {
  const q = sampleProject();
  q.name = '山谷 🎶\0';
  q.tracks[0].clips[0].ns[0].i = 17;
  const p = buildCircuit(q, { layout: 'snake', routing: 'track', support: 'polished_andesite' });
  const root = parse<Projection>(writeLitematic(p));
  assert.equal(root.MinecraftDataVersion, 4786);
  assert.equal(root.Metadata.Name, q.name);
  assert.equal(root.Metadata.TotalBlocks, p.blocks.length);
  const { Size, BlockStatePalette: palette, BlockStates: words } = root.Regions.RSNote;
  assert.deepEqual(Size, p.size);
  const bits = BigInt(Math.max(2, Math.ceil(Math.log2(palette.length))));
  const expected = new Map(p.blocks.map((b) => [(b.y * Size.z + b.z) * Size.x + b.x, b]));
  let buffer = 0n,
    available = 0n,
    j = 0;
  for (let i = 0; i < Size.x * Size.y * Size.z; i++) {
    if (available < bits) {
      buffer |= words[j++] << available;
      available += 64n;
    }
    const state = palette[Number(BigInt.asUintN(Number(bits), buffer))];
    if (expected.has(i)) match(expected.get(i), state);
    else assert.equal(state.Name, 'minecraft:air');
    buffer >>= bits;
    available -= bits;
  }
  assert.equal(j, words.length);
  assert.equal(buffer, 0n);
});

test('原版结构按偏移拼合，逐块核对坐标和完整属性', () => {
  for (const layout of ['snake', 'straight'] as const) {
    const p = buildCircuit(sampleProject(), {
      layout,
      routing: 'instrument',
      support: 'cobblestone',
    });
    const expected = new Map(p.blocks.map((b) => [[b.x, b.y, b.z].join(), b]));
    const tiles = writeStructures(p);
    assert.ok(tiles.length > 1);
    assert.equal(new Set(tiles.map((t) => t.name)).size, tiles.length);
    for (const { x, y, z, bytes } of tiles) {
      const { size, palette, blocks, entities } = parse<Structure>(bytes);
      assert.ok(size.every((n) => n > 0 && n <= 48));
      assert.deepEqual(entities, []);
      for (const { pos, state } of blocks) {
        assert.ok(pos.every((v, i) => v >= 0 && v < size[i]));
        const key = [x + pos[0], y + pos[1], z + pos[2]].join();
        match(expected.get(key), palette[state]);
        assert.ok(expected.delete(key));
      }
    }
    assert.equal(expected.size, 0);
  }
});

test('片头逐台回读独立按钮、实际底座、录音和头颅事件，正片不变', async () => {
  const { gunzipSync } = await import('node:zlib');
  const { introFiles } = await import('../domain/intro.ts');
  const { blank, clip, note, uid } = await import('../domain/score.js');
  const { run } = await import('../cli/build.ts');
  const { readFileSync, rmSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-intro-'));
  const song = join(dir, 'song.rsn');
  const samples = await Promise.all(
    [90, 54].map(async (root) => {
      const wave = Float32Array.from({ length: 4410 }, (_, j) => 0.4 * Math.sin((j * root) / 1000));
      return {
        ...(await makeSample({ id: 'harp', file: root + '.wav', bytes: pcm(wave, 44100) })),
        root,
      };
    }),
  );
  const q = { ...blank(), name: '片头', revision: uid(), gameVersion: '26.1.2', samples };
  q.tracks[0].clips.push(
    clip(0, 24, [note(0, 0, 0), note(4, 0, 6), note(8, 1, 8), note(12, 0, 36), note(16, 2, 6, 0)]),
  );
  const raw = JSON.stringify({ format: 'RSNote-prototype-1', project: q });
  writeFileSync(song, raw);
  try {
    for (const range of ['vanilla', 'extended', 'heads'] as const) {
      const end = range === 'vanilla' ? 12 : 24;
      const plan = buildCircuit(q, { range, end });
      const before = writeStructures(plan);
      const { manifest } = await introFiles(plan, q);
      assert.deepEqual(writeStructures(plan), before);
      const out = join(dir, range + '.zip');
      const args = ['intro', song, '--range', range, '--end', String(end), '--out', out];
      await run(args);
      await assert.rejects(run(args), /已存在/);
      const files = unzipSync(readFileSync(out));
      const json = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes));
      assert.deepEqual(json(files['intro.json']), JSON.parse(JSON.stringify(manifest)));
      assert.equal(manifest.needsPack, range !== 'vanilla');
      assert.equal(manifest.stations.length, range === 'vanilla' ? 2 : 3);
      const { palette, blocks } = parse<Structure>(gunzipSync(files['intro.nbt']));
      const cell = (x: number, y: number, z: number) =>
        blocks.find((b) => b.pos.join() === [x, y, z].join());
      const state = (x: number, y: number, z: number) => palette[cell(x, y, z).state];
      const notes = blocks.filter((b) => palette[b.state].Name === 'minecraft:note_block');
      assert.equal(notes.length, manifest.stations.length);
      assert.equal(
        blocks.filter((b) => palette[b.state].Name === 'minecraft:stone_button').length,
        notes.length,
      );
      const map =
        range === 'vanilla'
          ? []
          : json(unzipSync(await writeCircuitPack(plan, q))['circuit.json']).mapping;
      for (const a of manifest.stations) {
        const { x, y, z } = a.note;
        const b = a.button;
        assert.deepEqual(state(b.x, b.y, b.z), {
          Name: 'minecraft:stone_button',
          Properties: { face: 'floor', facing: 'south', powered: 'false' },
        });
        assert.equal(state(b.x, b.y - 1, b.z).Name, 'minecraft:stone');
        assert.deepEqual(
          notes.filter(
            ({ pos: [u, v, w] }) => Math.abs(u - b.x) + Math.abs(v - b.y) + Math.abs(w - b.z) === 1,
          ),
          [cell(x, y, z)],
        );
        assert.equal(state(x, y - 1, z).Name, 'minecraft:' + a.base);
        const source = plan.blocks.find(
          (n) => n.x === a.source.x && n.y === a.source.y && n.z === a.source.z,
        );
        match(source, state(x, y, z));
        assert.equal(state(x, y, z).Properties.powered, 'false');
        if (range === 'heads') {
          const head = cell(x, y + 1, z);
          const original = parse<Structure>(before[0].bytes).blocks.find(
            ({ pos }) => pos.join() === [source.x, source.y + 1, source.z].join(),
          );
          assert.equal(head.nbt.note_block_sound, a.event);
          assert.deepEqual(head.nbt, original.nbt);
        } else assert.equal(cell(x, y + 1, z), undefined);
        if (range === 'vanilla') assert.equal(a.sample, undefined);
        else {
          const entry = map.find((e) => e.event === a.event);
          assert.equal(entry.sourceHash, a.sample?.sourceHash);
          if (a.sample) {
            for (const field of ['root', 'center', 'shift', 'kind', 'unpitched'] as const)
              assert.equal(entry[field], a.sample[field]);
          }
        }
      }
      const harp = manifest.stations.filter((a) => a.voice === 'harp');
      if (range !== 'vanilla')
        assert.deepEqual(
          harp.map((a) => a.sample.root),
          [54, 90],
        );
      if (range === 'extended') assert.notEqual(harp[0].base, harp[1].base);
    }
    assert.equal(readFileSync(song, 'utf8'), raw);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('片头第 49 台沿 Z 分片，头颅和按钮随同一台放置', async () => {
  const { gunzipSync } = await import('node:zlib');
  const { introFiles } = await import('../domain/intro.ts');
  const { blank, clip, note } = await import('../domain/score.js');
  const samples = Array.from({ length: 49 }, (_, j) => ({
    id: 'harp',
    root: 54 + j,
    ogg: 'fixture',
  }));
  const q = { ...blank(), gameVersion: '26.1.2', samples };
  q.tracks[0].clips.push(
    clip(
      0,
      100,
      samples.map((_, j) => note(2 * j, 0, j)),
    ),
  );
  const { manifest, files } = await introFiles(buildCircuit(q, { range: 'heads' }), q);
  assert.deepEqual(manifest.structures, [
    { file: 'intro.nbt', z: 0 },
    { file: 'intro_z48.nbt', z: 48 },
  ]);
  const last = manifest.stations[48];
  assert.deepEqual(last.button, { x: 0, y: 2, z: 49 });
  const { palette, blocks } = parse<Structure>(gunzipSync(files['intro_z48.nbt']));
  assert.equal(blocks.length, 7);
  assert.equal(
    palette[blocks.find((b) => b.pos.join() === '0,2,1').state].Name,
    'minecraft:stone_button',
  );
  assert.equal(blocks.find((b) => b.pos.join() === '0,3,0').nbt.note_block_sound, last.event);
});
