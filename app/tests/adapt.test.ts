import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blank, note, clip, uid, trackNotes } from '../domain/score.js';
import { validate } from '../domain/validate.js';
import { readMidi, writeNbs, readNbs } from '../domain/codecs.js';
import { health, suggest, adaptScore, scaleView, importTrack, precise } from '../domain/adapt.ts';
import { analyze, segment, transform, wave } from '../domain/adapt-audio.ts';
import { guideTrack, promptFor } from '../domain/adapt-guide.ts';
import { run } from '../cli/adapt.ts';

const make = () => ({ ...blank(), revision: uid() });
const doc = (p) => ({ format: 'RSNote-prototype-1', project: p });
function song() {
  const events = [
    0, 144, 45, 96, 50, 255, 81, 3, 15, 66, 64, 25, 128, 45, 0, 0, 144, 54, 80, 25, 144, 54, 0, 0,
    255, 47, 0,
  ];
  return Uint8Array.from([
    77,
    84,
    104,
    100,
    0,
    0,
    0,
    6,
    0,
    0,
    0,
    1,
    0,
    100,
    77,
    84,
    114,
    107,
    0,
    0,
    0,
    events.length,
    ...events,
  ]);
}
test('MIDI retains raw key, fractional timing and note-off across a tempo event', () => {
  const [row] = readMidi(song());
  assert.deepEqual(
    row.ns.map((n) => [n.time, n.source.duration, n.source.key]),
    [
      [0, 5, 45],
      [5, 2.5, 54],
    ],
  );
  const ns = trackNotes(importTrack(row));
  assert.deepEqual(
    ns.map((n) => n.k),
    [3, 12],
  );
  assert.equal(ns[0].source.vel, 96);
  assert.equal(ns[1].source.micros, 1000000);
  const nbs = readNbs(writeNbs([{ t: 7, i: 3, k: 15, a: 0.8, r: 0 }], make()));
  assert.equal(nbs[0].ns[0].source.key, 48);
  assert.equal(nbs[0].ns[0].source.tick, 7);
});
test('whole score scales once, respects trimmed notes and scales tail, anchors, lyrics and view', () => {
  const p = make();
  const n = note(4, 0, 1);
  n.tail = { kind: 'repeat', ticks: 6, step: 2 };
  n.residual = 0.4;
  p.tracks[0].clips = [clip(2, 10, [n, note(1, 0, 1), note(10, 0, 1), note(4, 7, 12)])];
  p.marks = [{ t: 4, name: 'A' }];
  p.origin = 2;
  p.shift = -4;
  p.lyrics = [[2.5, '词']];
  const { project: q } = adaptScore(p, { speed: 0.5, shift: -3 });
  validate(doc(q));
  const [out, drum] = trackNotes(q.tracks[0]);
  assert.deepEqual([out.t, out.k, out.tail.ticks, out.tail.step, drum.k], [9, 10, 12, 4, 12]);
  assert.deepEqual([q.origin, q.shift, q.lyrics[0][0], q.marks[0].t, q.bpm], [4, -8, 5, 8, 50]);
  assert.deepEqual(scaleView({ cursor: 2, range: [1, 2], loop: [2, 5] }, 0.5), {
    cursor: 4,
    range: [2, 4],
    loop: [4, 10],
  });
  assert.equal(precise(out), 8.8);
  assert.equal(n.t, 4);
  assert.equal(n.tail.ticks, 6);
  assert.equal(trackNotes(q.tracks[0]).length, 2);
  assert.throws(() => adaptScore(p, { speed: 0 }));
  p.tracks[0].clips = [clip(1, 2)];
  assert.throws(() => adaptScore(p, { speed: 2 }), /片段/);
});
test('tempo search uses unrounded source and phrase fitting respects rests', () => {
  const p = make();
  p.tracks = [
    importTrack({
      name: 'test',
      ns: [-1, 1, 23, 25].map((k, i) => ({ time: [0, 4.5, 18, 22.5][i], i: 0, k, a: 1 })),
    }),
  ];
  assert.deepEqual(
    trackNotes(p.tracks[0]).map((n) => n.k),
    [11, 13, 11, 13],
  );
  const { best, current } = suggest(p);
  assert.equal(best.speed, 0.9);
  assert.ok(best.meanMs < current.meanMs);
  const { project: q } = adaptScore(p, { speed: best.speed, original: true });
  assert.deepEqual(
    trackNotes(q.tracks[0]).map((n) => n.t),
    [0, 5, 20, 25],
  );
  assert.equal(trackNotes(q.tracks[0])[1].source.time, 4.5);
  assert.deepEqual(
    trackNotes(adaptScore(q, { speed: 1 / best.speed }).project.tracks[0]).map((n) => n.t),
    [0, 5, 18, 23],
  );
});
test('health uses real triggers, reports duplicate keys and clipped tails', () => {
  const p = make();
  const n = note(1, 0, 1);
  n.tail = { kind: 'repeat', step: 1, ticks: 6 };
  p.tracks[0].clips = [clip(0, 5, [n, note(3, 0, 1), note(3, 0, 1)])];
  const h = health(p);
  assert.deepEqual([h.hits, h.peak, h.counts['同轨同键重合'], h.counts['长音截断']], [4, 2, 1, 1]);
});
test('precise onset at a clip boundary follows free space without reviving hidden notes', () => {
  const p = make();
  const tr = importTrack({ name: 'melody', ns: [{ time: 4.5, k: 0, i: 0, a: 0.8 }] });
  tr.clips[0].ns.push(note(4, 0, 7));
  p.tracks = [tr];
  const { project } = adaptScore(p, { speed: 0.9 });
  validate(doc(project));
  assert.deepEqual(
    trackNotes(project.tracks[0]).map((n) => n.t),
    [5],
  );
});
function tone(freq = [440], seconds = 3) {
  return {
    sampleRate: 8000,
    data: Float32Array.from({ length: 8000 * seconds }, (_, j) =>
      freq.reduce((s, f) => s + 0.2 * Math.sin((2 * Math.PI * f * j) / 8000), 0),
    ),
  };
}
test('tempo, chroma, shifted selection, silence and independent speed/pitch', async () => {
  const x = tone();
  const slow = await transform(x, 0.75, 0);
  assert.equal(slow.data.length, 4 * 24000);
  assert.equal((await analyze(slow)).notes[0].midi, 69);
  const low = await transform(x, 1, -12);
  assert.equal(low.data.length, 3 * 24000);
  assert.equal((await analyze(low)).notes[0].midi, 57);
  assert.equal((await analyze(segment(x, 5, 7, 18))).notes[0].t, 7);
  assert.throws(() => segment(x, 50, 0, 10));
  const clicks = tone([440], 6);
  clicks.data = clicks.data.map((v, i) => (i % 4000 < 180 ? v : 0));
  assert.ok(Math.abs((await analyze(clicks)).bpm - 120) < 1);
  for (const [f, name] of [
    [[261.63, 329.63, 392], 'C'],
    [[220, 261.63, 329.63], 'Am'],
  ] satisfies [number[], string][])
    assert.equal((await analyze(tone(f))).chords[0].name, name);
  assert.deepEqual(await analyze(tone([])), { notes: [], chords: [], bpm: null });
  await assert.rejects(transform(x, 1, 13));
});
test('AI input validated and preview detached from project, prompt contains no names or audio', () => {
  const p = make();
  p.name = 'secret';
  p.ref = { data: 'private' };
  const prompt = promptFor(p, 0, 8);
  assert.doesNotMatch(prompt, /secret|private/);
  const tr = guideTrack(
    {
      notes: [
        { t: 2, midi: 60 },
        { t: 2, midi: 60 },
        { t: 7, midi: 62, confidence: 0.2 },
      ],
    },
    0,
    'melody',
    0.5,
  );
  assert.deepEqual(
    trackNotes(tr).map((n) => n.k),
    [6],
  );
  assert.equal(p.tracks[0].clips.length, 0);
  for (const row of [
    { t: -1, midi: 60 },
    { t: 1, midi: 128 },
    { t: 1, midi: '1' },
    { t: 2, midi: 60, a: 2 },
  ])
    assert.throws(() => guideTrack({ notes: [row] }));
});
test('CLI covers import, fit, analysis, prompt, confirmation, loop and no overwrite', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-adapt-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = (s) => join(dir, s),
    file = path('demo.rsn'),
    mid = path('song.mid'),
    out = path('next.rsn'),
    candidates = path('a.json');
  const p = make();
  p.ref = { name: 'A', data: Buffer.from(wave(tone())).toString('base64') };
  writeFileSync(file, JSON.stringify(doc(p)));
  writeFileSync(mid, song());
  assert.match(await run(['--help']), /analyze/);
  await run(['import', file, '--file', mid, '--out', out]);
  assert.equal((await run(['health', out])).imported, 2);
  const result = await run([
    'fit',
    out,
    '--sync-ref',
    '--pitch',
    '-2',
    '--speed',
    '1.2',
    '--out',
    path('fit.rsn'),
  ]);
  assert.equal(result.stats.count, 2);
  assert.equal((await run(['analyze', result.out])).notes[0].midi, 67);
  const a = await run(['analyze', file, '--out', candidates]);
  assert.equal(a.notes[0].midi, 69);
  assert.match((await run(['prompt', file, '--file', candidates])).prompt, /69/);
  assert.equal((await run(['write', file, '--file', candidates, '--dry-run'])).added, 1);
  await assert.rejects(run(['write', out, '--file', candidates, '--dry-run']), /版本/);
  const loop = await run(['loop', file, '--start', '2', '--end', '9', '--out', path('loop.rsn')]);
  assert.deepEqual(JSON.parse(readFileSync(loop.out, 'utf8')).view.loop, [2, 9]);
  const preview = await run([
    'preview',
    loop.out,
    '--loops',
    '2',
    '--speed',
    '0.5',
    '--out',
    path('preview.wav'),
  ]);
  assert.equal(preview.seconds, 2.8);
  assert.equal(readFileSync(preview.out).length, 44 + 2 * 24000 * 2.8);
  await assert.rejects(run(['ref', file, '--pitch', '5', '--out', file]), /EEXIST/);
  for (const args of [
    ['--pitch', '12.5'],
    ['--speed', '0'],
    ['--speed', 'a'],
    ['--speed', '1', '--speed', '2'],
    ['--in-place'],
    ['--revision', 'bad'],
  ])
    await assert.rejects(run(['fit', file, ...args, '--dry-run']));
  assert.equal(readFileSync(file, 'utf8'), JSON.stringify(doc(p)));
});
