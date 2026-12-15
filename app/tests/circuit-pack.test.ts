import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, unzlibSync } from 'fflate';
import { decode, pcm } from '../cli/audio.js';
import { buildCircuit, writeStructures } from '../domain/circuit.ts';
import { deliverProject } from '../domain/delivery.ts';
import { headSkin } from '../domain/head-skin.ts';
import { introFiles } from '../domain/intro.ts';
import { blank, clip, note, track, uid } from '../domain/score.js';
import { makeSample, makeCue, archive, makePack } from '../native/samples.ts';
import { writeCircuitPack } from '../native/circuit-pack.ts';

function project(keys: number[], gameVersion = '26.1.2') {
  const ns = keys.map((m, j) => ({ id: String(j), i: 0, k: m - 54, t: Math.floor(j / 2), a: 1 }));
  return { name: '测试', gameVersion, tracks: [{ clips: [{ a: 0, b: keys.length, ns }] }] };
}
const json = (bytes: Uint8Array) => JSON.parse(Buffer.from(bytes).toString());
const zip = async (files: Record<string, Uint8Array>) => archive(files);

function tone(rate: number, hz: number) {
  return pcm(
    Float32Array.from(
      { length: rate / 4 },
      (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate),
    ),
    rate,
  );
}

test('完整 88 键和弦、重复音共用事件，解码逐音核对实际基频、头颅和底座的倍率', async () => {
  const keys = Array.from({ length: 88 }, (_, i) => i + 21);
  const q = project([...keys, 21, 108]);
  for (const range of ['extended', 'heads'] as const) {
    const p = buildCircuit(q, { range });
    const files = unzipSync(await writeCircuitPack(p));
    const heads = range === 'heads';
    const ns = heads ? 'rsnote' : 'minecraft';
    assert.ok(!files['assets/' + (heads ? 'minecraft' : 'rsnote') + '/sounds.json']);
    const sounds = json(files['assets/' + ns + '/sounds.json']);
    const events = p.sounds.events;
    assert.equal(events.length, 90);
    assert.equal(Object.keys(sounds).length, heads ? 88 : 4);
    assert.equal(p.materials.player_head ?? 0, heads ? 90 : 0);
    const frequencies = new Map<string, number>();
    for (const e of events) {
      if (!frequencies.has(e.event)) {
        const sound = sounds[e.event];
        assert.equal(sound.replace, true);
        assert.equal(sound.sounds.length, 1);
        const path = sound.sounds[0].split(':')[1];
        const bytes = Buffer.from(files['assets/rsnote/sounds/' + path + '.ogg']);
        assert.equal(bytes[39], 1);
        const { data, sampleRate } = await decode(bytes);
        // RSNote harp has a dominant fundamental. Estimate it from the central positive crossings.
        const crossings = [];
        for (let j = Math.floor(data.length * 0.07); j < data.length * 0.35; j++)
          if (data[j - 1] <= 0 && data[j] > 0)
            crossings.push(j - data[j] / (data[j] - data[j - 1]));
        const hz = ((crossings.length - 1) * sampleRate) / (crossings.at(-1) - crossings[0]);
        frequencies.set(e.event, hz);
      }
      const actual = frequencies.get(e.event) * (heads ? 1 : 2 ** ((e.clicks - 12) / 12));
      assert.ok(
        Math.abs(12 * Math.log2(actual / 440) + 69 - e.midi) < 0.15,
        e.midi + ' / ' + actual,
      );
    }
  }
});

test('三根音按区选样，逐键记录底座调音后的总移调，头颅共用可见底座', async () => {
  const samples = await Promise.all(
    [78, 54, 66].map(async (root) => ({
      ...(await makeSample({
        id: 'harp',
        file: root + '.wav',
        bytes: tone(44100, 440 * 2 ** ((root - 69) / 12)),
      })),
      root,
    })),
  );
  const q = { ...project([54, 60, 66, 73, 78, 78]), samples };
  for (const range of ['extended', 'heads'] as const) {
    const plan = buildCircuit(q, { range });
    const files = unzipSync(await writeCircuitPack(plan, q));
    const { mapping } = json(files['circuit.json']);
    assert.equal(mapping.length, range === 'heads' ? 5 : 3);
    const expected = new Map([
      [54, 54],
      // Equidistant key: either adjacent band is optimal, heads choose the lower root.
      [60, range === 'heads' ? 54 : 66],
      [66, 66],
      [73, 78],
      [78, 78],
    ]);
    for (const row of mapping) {
      const sample = samples.find((s) => s.root === row.root);
      assert.equal(row.sourceHash, sample.sha256);
      const bytes = files['assets/rsnote/sounds/circuit/' + row.event.split(':')[1] + '.ogg'];
      if (!row.shift) assert.deepEqual(Buffer.from(bytes), Buffer.from(sample.ogg, 'base64'));
      for (const key of row.keys) {
        assert.equal(row.root, expected.get(key.midi));
        assert.equal(key.playbackShift, key.midi - row.root);
        expected.delete(key.midi);
      }
    }
    assert.equal(expected.size, 0);
    const { files: intro } = await introFiles(plan, { tracks: [{ name: '竖琴' }], samples });
    const { stations } = json(intro['intro.json']);
    assert.equal(stations.length, 3);
    for (const station of stations) {
      const row = mapping.find((m) => m.event === station.event);
      assert.equal(station.sample.sourceHash, row.sourceHash);
      assert.equal(station.sample.root, row.root);
      assert.equal(station.sample.shift, row.shift);
    }
    if (range === 'heads') assert.equal(plan.materials.dirt, 6);
  }
});

test('目标版本决定皮肤映射和资源包元数据，拒绝实验性头颅或篡改的事件', async () => {
  for (const [gameVersion, major] of [
    ['1.20', 15],
    ['1.20.5', 32],
    ['1.21.9', 69],
    ['26.1.2', 84],
  ] as const) {
    const p = buildCircuit(project([66], gameVersion), { range: 'heads' });
    const files = unzipSync(await writeCircuitPack(p));
    const meta = json(files['pack.mcmeta']).pack;
    const texture = json(files['circuit.json']).mapping[0].texture;
    if (major >= 69) {
      assert.deepEqual(meta.min_format, [major, 0]);
      assert.deepEqual(meta.max_format, meta.min_format);
      assert.equal(texture, 'rsnote:module/0/harp');
      const bytes = Buffer.from(files['assets/rsnote/textures/module/0/harp.png']);
      assert.equal(bytes.readUInt32BE(16), 64);
      assert.equal(bytes.readUInt32BE(20), 64);
      const raw = unzlibSync(bytes.subarray(41, 41 + bytes.readUInt32BE(33)));
      const rgba = headSkin(0);
      for (let y = 0; y < 64; y++)
        assert.deepEqual(
          [...raw.slice(y * 257 + 1, y * 257 + 257)],
          [...rgba.slice(y * 256, y * 256 + 256)],
        );
      assert.notDeepEqual(rgba, headSkin(1));
    } else {
      assert.equal(meta.pack_format, major);
      assert.equal(texture, undefined);
      assert.ok(!Object.keys(files).some((n) => n.endsWith('.png')));
    }
    p.sounds.events[0].event = '../bad';
    await assert.rejects(writeCircuitPack(p));
  }
  for (const v of ['1.19.2', '1.19.3', '1.19.4']) {
    const p = buildCircuit(project([66], v), { range: 'heads' });
    assert.throws(() => writeStructures(p), /1.20/);
    await assert.rejects(writeCircuitPack(p), /1.20/);
  }
});

test('交付包只写所用原音和移调音，保留授权与独立音效，纯原版无需资源', async () => {
  const sample = await makeSample({
    id: 'harp',
    file: 'tone.wav',
    bytes: tone(44100, 440),
    license: '测试授权',
  });
  const cue = await makeCue({
    name: '提示音',
    kind: 'effect',
    volume: 1,
    t: 0,
    bytes: tone(44100, 200),
  });
  const q = {
    ...blank(),
    gameVersion: '26.1.2',
    revision: uid(),
    tracks: [{ ...track('钢琴', 0), clips: [clip(0, 3, [note(0, 0, 12), note(1, 0, 24)])] }],
    samples: [sample, { ...sample, id: 'bell' }],
    cues: [cue],
  };
  for (const range of ['vanilla', 'heads', 'extended'] as const) {
    const p = buildCircuit(q, { range });
    const bundle = unzipSync(
      await deliverProject(p, q, 3, zip, async (pack) => makePack(pack), writeCircuitPack),
    );
    assert.ok(bundle['structure.nbt'] && bundle['music.litematic']);
    if (range === 'vanilla') {
      assert.ok(
        !bundle['resources.zip'] && !bundle['performance.zip'] && !bundle['transparent-heads.zip'],
      );
      continue;
    }
    const files = unzipSync(bundle['resources.zip']);
    assert.ok(json(files['assets/rsnote/sounds.json'])['clip_' + cue.sha256]);
    assert.match(Buffer.from(files['CREDITS.txt']).toString(), /测试授权/);
    const mapping = json(files['circuit.json']).mapping;
    assert.ok(mapping.every((m) => m.voice === 'harp' && m.source === 'sample'));
    const original = Buffer.from(sample.ogg, 'base64');
    const first = files['assets/rsnote/sounds/circuit/' + p.sounds.events[0].event + '.ogg'];
    assert.deepEqual(Buffer.from(first), original);
    if (range === 'heads') {
      const overlay = unzipSync(bundle['transparent-heads.zip']);
      const path = 'assets/rsnote/textures/module/' + q.tracks[0].clips[0].ns[0].id + '/harp.png';
      assert.deepEqual(Object.keys(overlay).sort(), [path, 'pack.mcmeta']);
      assert.ok(files[path]);
      const png = Buffer.from(overlay[path]);
      const clear = unzlibSync(png.subarray(41, 41 + png.readUInt32BE(33)));
      assert.equal(clear.length, 64 * 257);
      assert.ok(clear.every((x) => x === 0));
      const shifted = files['assets/rsnote/sounds/circuit/note.harp.78.ogg'];
      const { data, sampleRate } = await decode(Buffer.from(shifted));
      assert.ok(Math.abs(data.length / sampleRate - 0.125) < 0.01);
    }
    await assert.rejects(
      writeCircuitPack(p, { ...q, samples: [{ ...sample, sha256: '0'.repeat(64) }] }),
      /校验/,
    );
  }
});
