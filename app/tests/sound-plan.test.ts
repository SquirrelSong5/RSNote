import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import {
  midi,
  keyFor,
  blank,
  clip,
  note,
  uid,
  track,
  all,
  triggers,
  modify,
  pitch,
} from '../domain/score.js';
import { buildCircuit, checkCircuit, writeStructures } from '../domain/circuit.ts';
import { planSounds, trackSounds, type SoundMode, type SoundRange } from '../domain/sound-plan.ts';
import { sampleKey } from '../domain/multisample.ts';
import { baseId } from '../domain/circuit-check.ts';
import { exampleLayout } from '../domain/layout-rule.ts';
import { importTrack, adaptScore } from '../domain/adapt.ts';
import { readMidi, writeMidi, writeNbs } from '../domain/codecs.js';
import { validate } from '../domain/validate.js';
import { edit } from '../domain/edit.js';
import { run } from '../cli/build.ts';
import { readDoc } from '../cli/workflow.js';
import { serialize } from '../native/storage.js';
import { spatial } from '../cli/build-audio.ts';
import { pcm, decode } from '../cli/audio.js';
import { planManifest } from '../ui/engineering-data.ts';
import { makeSample } from '../native/samples.ts';

function score(keys: number[], i = 0, range: SoundRange = 'extended') {
  const tr = track('melody', i);
  tr.clips = [
    clip(
      0,
      200,
      keys.map((key, t) => note(t, i, keyFor(key, i))),
    ),
  ];
  return { ...blank(), revision: uid(), gameVersion: '1.21.11', tracks: [tr], buildRange: range };
}
const documentOf = (project: unknown) => ({ format: 'RSNote-prototype-1', project });
const key = (n: { i: number; k: number }) => midi(n.k, n.i);
test('spatial output shares the pack recording per band and keeps pure vanilla isolated', async (t) => {
  const profile = mkdtempSync(join(tmpdir(), 'rsnote-spatial-'));
  t.after(() => rmSync(profile, { recursive: true, force: true }));
  const samples = await Promise.all(
    [60, 72].map((root, j) =>
      makeSample({
        id: 'harp',
        root,
        file: root + '.wav',
        bytes: pcm(
          Float32Array.from(
            { length: 4800 },
            (_, k) => 0.4 * Math.sin((2 * Math.PI * (j ? 700 : 300) * k) / 24000),
          ),
          24000,
        ),
      }),
    ),
  );
  const q = { ...score([60, 72]), samples };
  q.tracks[0].clips[0].ns[1].t = 5;
  for (const range of ['extended', 'heads', 'vanilla'] as const) {
    const p = planManifest(buildCircuit(q, { range }), q, { range });
    const { bytes, custom } = await spatial(p, profile, p.start, 48, q);
    if (range === 'vanilla') {
      assert.deepEqual(custom, []);
      continue;
    }
    assert.deepEqual(custom, ['harp']);
    assert.deepEqual(
      p.sounds.events.map((e) => e.sampleTarget),
      [60, 72],
    );
    assert.equal(
      trackSounds({ ...q, buildRange: range }).tracks[0].length,
      range === 'heads' ? 1 : 2,
    );
    const { data, sampleRate } = await decode(bytes);
    for (const [j, hz] of [300, 700].entries()) {
      const from = ((p.latency + 5 * j) * sampleRate) / 10;
      let count = 0;
      for (let k = from + 1; k < from + sampleRate / 10; k++)
        if (data[k - 1] <= 0 && data[k] > 0) count++;
      assert.ok(Math.abs(count * 10 - hz) <= 10, String(count));
    }
  }
  // Reserving every other base must keep both keys playable with a single
  // recording. A tie at MIDI 66 selects the lower root in either import order.
  const legacy = { ...q, buildRange: undefined };
  const original = buildCircuit(legacy);
  assert.equal(original.pureVanilla, false);
  assert.ok(original.issues.some((issue) => issue.code === 'pack'));
  for (let i = 1; i < 16; i++) q.tracks.push(score([midi(12, i)], i).tracks[0]);
  q.samples.reverse();
  const constrained = buildCircuit(q);
  assert.deepEqual(
    constrained.issues.filter((issue) => issue.level === 'error'),
    [],
  );
  const keys = constrained.sounds.events.filter((e) => e.i === 0);
  assert.deepEqual(
    keys.map((e) => [e.slot, e.sampleTarget, e.shift, e.clicks]),
    [
      [0, 66, -6, 12],
      [0, 66, -6, 24],
    ],
  );
  assert.deepEqual(
    keys.map((e) => trackSounds(q).byId.get(e.noteId)),
    keys,
  );
});
test('unpitched zones keep their original recording speed and preserve written MIDI', () => {
  const q = {
    ...score([0, 60, 66, 67, 127]),
    samples: [60, 72].map((root) => ({ id: 'harp', ogg: 'x', root, unpitched: true })),
  };
  const p = buildCircuit(q);
  assert.deepEqual(checkCircuit(p), []);
  assert.deepEqual(
    p.sounds.events.map((e) => e.midi),
    [0, 60, 66, 67, 127],
  );
  assert.deepEqual(
    p.sounds.events.map((e) => e.sampleTarget),
    [60, 60, 60, 72, 72],
  );
  assert.ok(p.sounds.events.every((e) => e.unpitched && e.clicks === 12));
  assert.equal(trackSounds(q).tracks[0].length, 2);
  const b = p.blocks.find((b) => b.id === 'note_block');
  b.sound.clicks = 13;
  b.props.note = '13';
  assert.ok(checkCircuit(p).length);
});
test('MIDI 0–127, pitch names, tempo, mixed voice edits and unmapped percussion', () => {
  const keys = Array.from({ length: 128 }, (_, j) => j);
  for (let i = 0; i < 20; i++) for (const k of keys) assert.equal(midi(keyFor(k, i), i), k);
  assert.equal(pitch(keyFor(0, 5), 5), 'C-1');
  assert.equal(pitch(keyFor(127, 4), 4), 'G9');
  const p = score(keys, 5);
  const doc = validate(JSON.parse(JSON.stringify(documentOf(p))));
  const [row] = readMidi(writeMidi(all(doc.project), p));
  const tr = importTrack(row, 4);
  assert.deepEqual(all({ tracks: [tr] }).map(key), keys);
  assert.deepEqual(all(adaptScore(p, { speed: 1.25 }).project).map(key), keys);
  assert.throws(() => writeNbs(all(p), p), /NBS/);
  assert.throws(() => adaptScore(p, { shift: 1 }), /127/);
  const n = all(p)[0];
  assert.ok(!modify(p, [n.id], 0, -1));
  assert.ok(modify(p, [n.id], 0, 0, 3));
  assert.equal(key(all(p)[0]), 0);
  const changed = edit(doc, [{ op: 'note.add', track: 1, t: 0, midi: 127, voice: 'bass' }]);
  assert.equal(key(all(changed.project).at(-1)), 127);
  const drums = score([66], 8);
  Object.assign(drums.tracks[0].clips[0].ns[0], { source: { ch: 9, key: 40, i: 8 } });
  const drum = readMidi(writeMidi(all(drums), drums))[0].ns[0];
  assert.deepEqual([drum.source.key, drum.k, drum.i], [40, 12, 8]);
});
test('88 keys and full MIDI span use compact non-conflicting bands without touching notes', () => {
  for (const [low, length] of [
    [21, 88],
    [0, 128],
  ]) {
    const q = score(
      Array.from({ length }, (_, i) => low + i),
      3,
    );
    const before = structuredClone(q);
    const p = buildCircuit(q, { layout: 'snake' });
    assert.deepEqual(
      p.issues.filter((x) => x.level === 'error'),
      [],
    );
    assert.equal(p.hits, length);
    const bands = new Map<string, number>();
    for (const e of p.sounds.events) {
      assert.equal(e.midi, low + e.t);
      assert.equal(midi(e.clicks + e.shift, e.i), e.midi);
      assert.ok(e.clicks >= 0 && e.clicks <= 24);
      if (bands.has(e.event)) assert.equal(bands.get(e.event), e.shift);
      bands.set(e.event, e.shift);
    }
    assert.equal(bands.size, Math.ceil(length / 25));
    assert.deepEqual(checkCircuit(p), []);
    assert.ok(writeStructures(p).length);
    assert.deepEqual(q, before);
    const vanilla = buildCircuit(q, { range: 'vanilla' });
    assert.equal(vanilla.blocks.length, 0);
    assert.equal(vanilla.issues[0].noteId, all(q)[0].id);
    assert.throws(() => writeStructures(vanilla));
  }
});
test('track assignment matches simultaneous chords, tails, custom wiring and released slots', () => {
  const p = score([27, 60, 88]);
  const ns = p.tracks[0].clips[0].ns;
  ns[1].t = 0;
  Object.assign(ns[0], { tail: { kind: 'repeat', ticks: 5, step: 2 } });
  p.tracks.push(score([27]).tracks[0], score([66], 1).tracks[0]);
  const rule = exampleLayout();
  const live = trackSounds(p);
  assert.equal(live, trackSounds(p));
  assert.equal(live.tracks[0].length, 3);
  assert.equal(live.tracks[1].length, 1);
  assert.equal(live.tracks[1][0].slot, live.tracks[0][0].slot);
  assert.ok(!live.tracks[0].some((b) => b.slot === 1));
  const plan = buildCircuit(p, { rule });
  assert.deepEqual(
    plan.issues.filter((i) => i.level === 'error'),
    [],
  );
  assert.equal(plan.hits, [...triggers(p)].length);
  for (const b of plan.blocks.filter((b) => b.id === 'note_block')) {
    const e = live.byId.get(b.noteId);
    assert.equal(e.slot, b.sound.slot);
    assert.equal(
      plan.blocks.find((a) => a.x === b.x && a.z === b.z && a.y === 1).id,
      baseId(e.slot),
    );
  }
  p.tracks.pop();
  p.revision = uid();
  assert.ok(trackSounds(p).tracks[0].some((b) => b.slot === 1));
  const reserved = { ...p, samples: [{ id: 'pling', ogg: 'x' }] };
  assert.ok(!trackSounds(reserved).tracks[0].some((b) => b.slot === 1));
  p.buildRange = 'heads';
  assert.ok(trackSounds(p).tracks[0][0].heads);
  p.tracks = p.tracks.map((tr) => ({ ...tr, mute: true }));
  assert.equal(trackSounds(p).byId.size, 0);
  const crowded = score([0, 65, 127]);
  for (let i = 1; i < 16; i++) crowded.tracks.push(score([midi(12, i)], i).tracks[0]);
  assert.ok(trackSounds(crowded).tracks[0].some((b) => b.slot === -1));
  assert.ok(buildCircuit(crowded).issues.some((i) => i.code === 'slots'));
});
test('heads respect versions, sand support, occupied cells, event binding and per-key reuse', () => {
  const q = score([0, 127, 0], 8, 'heads');
  for (const gameVersion of [undefined, '1.19.3', '1.19.4']) {
    assert.ok(planSounds({ ...q, gameVersion }).issues.some((i) => i.code === 'target'));
  }
  for (const gameVersion of ['1.20', '1.21.11', '26.1']) {
    const p = buildCircuit({ ...q, gameVersion }, { rule: exampleLayout() });
    assert.deepEqual(
      p.issues.filter((i) => i.level === 'error'),
      [],
    );
    assert.equal(p.size.y, 4);
    assert.equal(p.materials.player_head, 3);
    assert.equal(p.materials.sand, 3);
    assert.equal(new Set(p.sounds.events.map((e) => e.event)).size, 2);
    assert.deepEqual(checkCircuit(p), []);
    assert.ok(writeStructures(p).length);
    p.blocks.find((b) => b.id === 'player_head').sound.event = 'bad';
    assert.ok(checkCircuit(p).length);
  }
});
test('CLI diagnose, save/reopen, manifest, WAV, resource pack and bundle', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-range-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = (name: string) => join(dir, name);
  const q = score([20, 109], 1);
  delete q.buildRange;
  const file = path('old.rsn');
  const raw = serialize(documentOf(q));
  writeFileSync(file, raw);
  const diag = (await run(['diagnose', file])) as any;
  assert.equal(diag.valid, false);
  assert.equal(diag.diagnostics[0].noteId, all(q)[0].id);
  for (const mode of ['extended', 'heads']) {
    const dest = path(mode + '.rsn');
    await run(['configure', file, '--range', mode, '--out', dest]);
    assert.deepEqual(readDoc(dest).doc.project.tracks, q.tracks);
    const json = path(mode + '.json');
    await run(['plan', dest, '--out', json]);
    assert.equal(((await run(['check', json])) as any).valid, true);
    const wav = path(mode + '.wav');
    await run(['listen', dest, '--out', wav]);
    assert.ok(
      readFileSync(wav)
        .subarray(44)
        .some((v) => v),
    );
    const pack = path(mode + '-pack.zip');
    await run(['pack', dest, '--out', pack]);
    const files = unzipSync(readFileSync(pack));
    assert.equal(JSON.parse(new TextDecoder().decode(files['circuit.json'])).mapping.length, 2);
    const bundle = path(mode + '-bundle.zip');
    await run(['bundle', dest, '--out', bundle]);
    assert.ok(
      Object.keys(unzipSync(readFileSync(bundle))).some((k) => k.endsWith('resources.zip')),
    );
  }
  assert.deepEqual(readDoc(file).doc.project, q);
});

test('strict recordings preserve simultaneous takes, repeated sources and written onsets', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-recording-plan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = (name: string) => join(dir, name);
  const recording = (articulation: string, durationMs: number, frames: number, frequency: number) =>
    makeSample({
      id: 'harp',
      root: 66,
      file: articulation + '.wav',
      layer: { articulation, durationMs: [durationMs, durationMs], velocity: [0, 1], source: '隔离测试音源' },
      bytes: pcm(Float32Array.from({ length: frames }, (_, i) => 0.2 * Math.sin(i * 2 * Math.PI * frequency / 24000)), 24000),
    });
  const [short, long, same] = await Promise.all([
    recording('short', 100, 2400, 300),
    recording('long', 400, 100800, 700),
    recording('same', 200, 2400, 300),
  ]);
  const q = {
    ...score([66, 66, 66]),
    samples: [short, long, same],
    buildSoundMode: 'recordings' as SoundMode,
  };
  const notes = q.tracks[0].clips[0].ns;
  const chord = score([66]).tracks[0];
  const bind = (n: (typeof notes)[number], articulation: string, ticks: number) =>
    Object.assign(n, { articulation, tail: { kind: 'recording', ticks } });
  bind(notes[0], 'long', 4);
  bind(notes[1], 'short', 1);
  bind(notes[2], 'same', 2);
  bind(chord.clips[0].ns[0], 'short', 1);
  q.tracks.push(chord);
  const original = structuredClone(q);
  const p = buildCircuit(q);
  assert.deepEqual(checkCircuit(p), []);
  assert.deepEqual(p.sounds.events.map((e) => e.t), [0, 0, 1, 2]);
  assert.equal(p.sounds.events[0].recording.key, sampleKey(long));
  assert.notEqual(p.sounds.events[0].event, p.sounds.events[1].event);
  assert.equal(p.sounds.events[1].event, p.sounds.events[2].event);
  assert.equal(p.sounds.events[1].event, p.sounds.events[3].event);
  assert.notEqual(p.sounds.events[1].recording.key, p.sounds.events[3].recording.key);
  assert.ok(p.sounds.events.every((e) => e.shift === 0 && e.clicks === 12));
  assert.equal(p.sounds.allocation.recordings, 2);
  assert.deepEqual(q, original);
  assert.ok(p.issues.some((i) => i.code === 'recording-tail' && i.noteId === notes[0].id));

  const other = score([66], 1).tracks[0];
  const otherNote = bind(other.clips[0].ns[0], 'short', 1);
  const shared = { ...q, tracks: [...q.tracks, other], samples: [...q.samples, { ...short, id: 'pling' }] };
  const sharedPlan = buildCircuit(shared);
  const otherEvent = sharedPlan.sounds.events.find((e) => e.noteId === otherNote.id);
  assert.equal(otherEvent.event, p.sounds.events[1].event);
  assert.equal(sharedPlan.sounds.allocation.used.length, 2);
  assert.deepEqual(checkCircuit(sharedPlan), []);
  const reassigned = {
    ...shared,
    tracks: [...q.tracks, { ...other, clips: [clip(0, 10, [{ ...otherNote, k: keyFor(67, 1) }])] }],
    samples: [...q.samples, { ...short, id: 'pling', root: 67 }],
  };
  assert.ok(planSounds(reassigned).issues.some((i) => i.code === 'recording-source' && i.noteId === otherNote.id));

  for (let i = 1; i < 16; i++) q.tracks.push(score([midi(12, i)], i).tracks[0]);
  const exhausted = planSounds(q);
  assert.deepEqual(exhausted.allocation.available, [0]);
  const conflict = exhausted.issues.find((i) => i.code === 'recording-slots');
  assert.deepEqual([conflict.noteId, conflict.t, conflict.r], [notes[0].id, 0, 0]);
  assert.ok(exhausted.events.filter((e) => e.i !== 0).every((e) => e.vanilla));
  assert.ok(planSounds({ ...q, gameVersion: '1.19.4' }, { soundMode: 'hybrid' }).issues.some((i) => i.code === 'recording-target'));
  assert.ok(planSounds({ ...q, samples: [short] }).issues.some((i) => i.code === 'recording-missing' && i.noteId === notes[0].id));
  assert.equal(planSounds(q, { range: 'vanilla' }).events[0].recording, undefined);

  const file = path('source.rsn');
  const hybrid = path('hybrid.rsn');
  const manifest = path('hybrid.json');
  writeFileSync(file, serialize(documentOf(q)));
  await run(['configure', file, '--sound-mode', 'hybrid', '--out', hybrid]);
  assert.equal(readDoc(hybrid).doc.project.buildSoundMode, 'hybrid');
  await run(['plan', hybrid, '--out', manifest]);
  const readback = JSON.parse(readFileSync(manifest, 'utf8'));
  assert.equal(readback.size.y, 4);
  assert.equal(readback.sounds.events.filter((e) => e.head).length, 1);
  assert.equal((await run(['check', manifest]) as { valid: boolean }).valid, true);
  const invalid = path('invalid.json');
  writeFileSync(invalid, JSON.stringify({ ...readback, sounds: { ...readback.sounds, soundMode: 'recordings' } }));
  assert.equal((await run(['check', invalid]) as { valid: boolean }).valid, false);
  const wav = path('space.wav');
  const { x, y, z } = readback.blocks.find((b) => b.id === 'note_block' && b.sound.head);
  const rehearsal = await run(['listen', hybrid, '--at', `${x},${y},${z}`, '--radius', '2', '--out', wav]) as { recordingTails: { expectedMs: number; actualMs: number }[] };
  assert.ok(
    rehearsal.recordingTails.some(({ expectedMs, actualMs }) => expectedMs === 400 && actualMs === 4200),
    JSON.stringify(rehearsal),
  );
  const { data, sampleRate } = await decode(readFileSync(wav));
  const start = readback.latency * sampleRate / 10;
  let cycles = 0;
  for (let i = start + sampleRate + 1; i < start + sampleRate * 1.1; i++)
    if (data[i - 1] <= 0 && data[i] > 0) cycles++;
  assert.ok(Math.abs(cycles - 70) <= 1, String(cycles));
  assert.ok(data.length >= start + sampleRate * 4.2);

  const packed = path('pack.zip');
  await run(['pack', hybrid, '--out', packed]);
  const files = unzipSync(readFileSync(packed));
  const minecraft = JSON.parse(Buffer.from(files['assets/minecraft/sounds.json']).toString());
  assert.deepEqual(Object.keys(minecraft), ['block.note_block.harp']);
  const allHeads = buildCircuit(original, { range: 'heads' });
  assert.ok(allHeads.sounds.events.every((e) => e.head && e.slot === 0 && e.clicks === 0));
  assert.deepEqual(checkCircuit(allHeads), []);
});
