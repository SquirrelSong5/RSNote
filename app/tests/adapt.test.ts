import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blank, note, clip, keyFor, uid, track, trackNotes } from '../domain/score.js';
import { validate } from '../domain/validate.js';
import { readMidi, writeNbs, readNbs } from '../domain/codecs.js';
import { health, suggest, adaptScore, scaleView, importTrack, precise } from '../domain/adapt.ts';
import { segment, transform, wave } from '../domain/adapt-audio.ts';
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
    [-9, 0],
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
  assert.deepEqual([out.t, out.k, out.tail.ticks, out.tail.step, drum.k], [9, -2, 12, 4, 12]);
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
    }, -1, true),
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
  assert.deepEqual([h.hits, h.peak, h.counts.overlap, h.counts.tail], [4, 2, 1, 1]);
});
test('health compares single onsets, independent of chord order, instrument changes and held voices', () => {
  const p = make();
  const check = (ns) => {
    p.tracks[0].clips = [clip(0, 20, ns)];
    assert.deepEqual(health(p).issues, []);
  };
  const chord = [note(2, 0, 0), note(2, 0, 20)];
  for (const pair of [chord, [...chord].reverse()])
    check([note(1, 0, 1), ...pair, note(3, 0, 1)]);
  check([{ ...note(1, 0, 0), tail: { kind: 'hold', ticks: 4 } }, note(2, 0, 20), note(3, 0, 1)]);
  check([note(1, 0, 0), note(2, 2, 20), note(3, 8, 1), note(4, 8, 23)]);
  check([note(1, 0, 12), note(1, 2, 0)]); // Same sounding pitch, different timbres.
  check([0, 16, 0, 16, 0].map((k, t) => note(t, 0, k)));
  check([0, 7, 16, 0, 7, 16, 0].map((k, t) => note(t, 0, k)));
  check([note(1, 0, 0), note(2, 0, 12), note(6, 0, 0), note(10, 0, 23)]);
});
test('health identifies a single leap by sounding pitch and preserves its location across silent notes', () => {
  const p = make();
  const silent = note(2, 2, 7, 0);
  p.tracks[0].clips = [clip(0, 10, [note(1, 2, 6), silent, note(4, 2, 19)])];
  const { factCount, listenCount, issues } = health(p);
  assert.deepEqual([factCount, listenCount], [1, 1]);
  assert.deepEqual(issues.map(i => [i.level, i.trackName, i.time]), [
    ['fact', '旋律', '00:00.2'], ['listen', '旋律', '00:00.4'],
  ]);
  assert.match(issues[1].message, /0\.3 秒.*C5.*C♯6.*升 13 个半音/);
  p.tracks[0].clips[0].ns.push(note(5, 2, 6));
  assert.equal(health(p).listenCount, 2); // An isolated out-and-back is not a repeated pattern.
});
test('health separates clip and key cutoffs, including a zero-velocity stop', () => {
  const p = make();
  const held = (t) => ({ ...note(t, 0, 12), tail: { kind: 'repeat', ticks: 5, step: 1 } });
  p.tracks[0].clips = [clip(0, 11, [held(1), note(3, 2, 0, 0), held(8)])];
  const result = health(p);
  assert.equal(result.hits, 5);
  assert.deepEqual(result.issues.flatMap(({ detail: d }) => d.kind === 'tail' ? [[d.cause, d.actualTicks]] : []),
    [['sameKey', 2], ['clip', 3]]);
});
test('health excludes zero velocity from density and counts a pulse at its actual tick', () => {
  const p = make();
  const ns = Array.from({ length: 8 }, (_, i) => note(5, 0, i));
  p.tracks[0].clips = [clip(0, 10, [note(5, 0, 0, 0), ...ns])];
  assert.deepEqual(health(p).counts, { silent: 1 });
  p.tracks[0].clips[0].ns.push({ ...note(3, 0, 12), tail: { kind: 'repeat', ticks: 3, step: 2 } });
  const result = health(p);
  assert.deepEqual([result.peak, result.peakAt], [9, 5]);
  const density = result.issues.find(i => i.detail.kind === 'density');
  assert.equal(density.noteId, p.tracks[0].clips[0].ns.at(-1).id);
  assert.match(density.message, /9 下.*补敲.*F♯4/);
});
test('health handles the 35 ms boundary and keeps facts visible after 100 listening suggestions', () => {
  const p = make();
  const ns = [0.35, -0.35, 0.351, -0.351].map((residual, j) => ({ ...note(100 + j, 0, 1), residual }));
  p.tracks[0].clips = [clip(0, 300, ns)];
  assert.deepEqual(health(p).issues.map(i => i.t), [102, 103]);
  for (let j = 0; j < 100; j++) ns.push({ ...note(110 + j, 0, 1), residual: 0.4 });
  p.tracks[0].clips[0].ns.push(note(240, 0, 1, 0));
  const result = health(p);
  assert.deepEqual([result.factCount, result.listenCount, result.issues.length, result.issues[0].level], [1, 102, 100, 'fact']);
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
test('shifted segment and independent speed/pitch', async () => {
  const x = tone();
  const slow = await transform(x, 0.75, 0);
  assert.equal(slow.data.length, 4 * 24000);
  const cycles = (samples: Float32Array) =>
    samples.reduce((n, v, i) => n + Number(v > 0 && samples[i - 1] <= 0), 0);
  assert.ok(Math.abs(cycles(slow.data) / 4 - 440) < 5);
  const low = await transform(x, 1, -12);
  assert.equal(low.data.length, 3 * 24000);
  assert.ok(Math.abs(cycles(low.data) / 3 - 220) < 5);
  assert.equal(segment(x, 5, 7, 18).offset, 7);
  assert.throws(() => segment(x, 50, 0, 10));
});
test('whole project health includes muted tracks and cross-track density', () => {
  const p = make();
  assert.deepEqual(health(p).issues, []);
  for (let i = 0; i < 9; i++) {
    if (i) p.tracks.push(track('轨' + i, 0));
    p.tracks[i].mute = true;
    p.tracks[i].clips = [clip(0, 10, [note(4, 0, i)])];
  }
  const result = health(p);
  assert.equal(result.peak, 9);
  assert.deepEqual(result.issues[0].tracks, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(result.issues[0].noteId, p.tracks[8].clips[0].ns[0].id);
  assert.equal(result.issues[0].level, 'listen');
});
test('health reports the detected notes and direction across adjacent clips', () => {
  const p = make();
  const from = note(7, 0, keyFor(74, 0));
  const to = note(9, 0, keyFor(60, 0));
  const trimmed = note(8, 0, keyFor(62, 0));
  p.tracks[0].clips = [clip(9, 12, [to]), clip(0, 8, [from, trimmed])];
  const report = health(p);
  assert.equal(report.notes, 2);
  assert.equal(report.issues.length, 1);
  assert.deepEqual(report.issues[0].detail, {
    kind: 'leap',
    from: { id: from.id, t: 7, k: from.k, i: 0 },
    to: { id: to.id, t: 9, k: to.k, i: 0 },
    semitones: -14,
  });
});
test('CLI covers import, fit, reference, loop and no overwrite', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-adapt-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = (s) => join(dir, s),
    file = path('demo.rsn'),
    mid = path('song.mid'),
    out = path('next.rsn');
  const p = make();
  p.ref = { name: 'A', data: Buffer.from(wave(tone())).toString('base64') };
  writeFileSync(file, JSON.stringify(doc(p)));
  writeFileSync(mid, song());
  assert.match(await run(['--help']), /变速和移调/);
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
  assert.ok(JSON.parse(readFileSync(result.out, 'utf8')).project.ref.proxy);
  const loop = await run(['loop', file, '--start', '2', '--end', '9', '--out', path('loop.rsn')]);
  assert.deepEqual(JSON.parse(readFileSync(loop.out, 'utf8')).view.loop, [2, 9]);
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
