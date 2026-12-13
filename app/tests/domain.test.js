import { sketch } from './legacy.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  uid,
  note,
  clip,
  all,
  triggers,
  splitGesture,
  heard,
  validTail,
  hits,
  voice,
  base,
} from '../domain/score.js';
import { voices } from '../domain/catalog.js';
import { readNbs, writeNbs, readMidi, writeMidi, readLyrics } from '../domain/codecs.js';
import { validate } from '../domain/validate.js';
import { checkProposal } from '../domain/proposal.js';

function example() {
  return { project: { ...sketch(), revision: uid() }, format: 'RSNote-prototype-1' };
}
test('legacy project and catalog', () => {
  const data = validate(JSON.parse(JSON.stringify(example())));
  assert.equal(all(data.project).length, 70);
  for (const values of [voice, base, voices.map((v) => v.id), voices.map((v) => v.block)])
    assert.equal(new Set(values).size, 20);
});
test('retrigger cutoff, split and dynamics', () => {
  const n = note(2, 0, 12);
  n.tail = { kind: 'fade', ticks: 12 };
  assert.equal(hits(n).length, 6);
  assert.ok(Math.abs(hits(n).at(-1).level - 0.14) < 1e-8);
  const c = clip(2, 14, [n, note(9, 2, 12)]);
  const q = { tracks: [{ clips: [c] }] };
  const events = () => [...triggers(q)].map(({ t, a }) => [t, a]).sort((a, b) => a[0] - b[0]);
  const initial = events();
  assert.deepEqual(
    initial.map((x) => x[0]),
    [2, 4, 6, 8, 9],
  );
  q.tracks[0].clips.push(splitGesture(c, 5));
  assert.deepEqual(events(), initial);
  assert.ok(!validTail({ kind: 'repeat', ticks: 2, step: 0 }));
});
test('refuse unsafe scores and normalize view', () => {
  for (const edit of [
    (d) => (d.schema = 2),
    (d) => d.project.tracks[0].clips.push(d.project.tracks[0].clips[0]),
    (d) => (d.project.tracks[0].clips[0].ns[0].k = 25),
    (d) => (d.project.id = '../foo'),
    (d) => (d.project.bpm = NaN),
    (d) => (d.project.marks = [{ t: -1, name: 'x' }]),
  ]) {
    const data = example();
    edit(data);
    assert.throws(() => validate(data));
  }
  assert.deepEqual(validate({ ...example(), view: { z: 0, loop: [0, 0], focus: 88 } }).view, {
    z: 0.025,
  });
});
test('proposals are revision scoped, unique and non-destructive', () => {
  const { project: p } = example(),
    n = all(p)[0];
  const a = {
    format: 'RSNote-proposal-1',
    revision: p.revision,
    ids: [n.id],
    shift: 1,
    track: 0,
    voice: 'flute',
  };
  assert.equal(checkProposal(a, p).v, 2);
  assert.equal(all(p)[0].t, 0);
  for (const bad of [
    { revision: uid() },
    { ids: [n.id, n.id] },
    { track: 1 },
    { voice: 'bad' },
    { shift: -2 },
  ])
    assert.throws(() => checkProposal({ ...a, ...bad }, p));
});
test('multiple solos and mute', () => {
  const p = sketch();
  p.tracks[1].solo = p.tracks[2].solo = true;
  p.tracks[1].mute = true;
  assert.deepEqual(
    p.tracks.map((_, i) => heard(i, p)),
    [false, false, true, false],
  );
});
test('MIDI and NBS preserve expanded onsets, malformed files rejected', () => {
  const p = sketch(),
    ns = [...triggers(p)];
  for (const [read, write] of [
    [readMidi, writeMidi],
    [readNbs, writeNbs],
  ]) {
    const bytes = write(ns, p);
    assert.deepEqual(
      read(bytes)
        .flatMap((r) => r.ns.map((n) => n.time))
        .sort(),
      ns.map((n) => n.t).sort(),
    );
    assert.throws(() => read(bytes.slice(0, 24)));
  }
  assert.deepEqual(readLyrics('[00:01.20][00:03.00]词'), [
    [12, '词'],
    [30, '词'],
  ]);
});

import { transport } from '../domain/transport.js';
test('lookahead spans multiple one-tick loops without drift or duplicate notes', () => {
  const q = sketch(),
    out = [];
  const clock = transport(q, q, 0, [0, 1], 5);
  clock.drain(5, (e) => out.push(e));
  clock.drain(5, (e) => out.push(e));
  const markers = out.filter((e) => !e.n);
  assert.equal(markers.length, 4);
  assert.ok(Math.abs(markers.at(-1).at - 5.3) < 1e-9);
  assert.equal(out.filter((e) => e.n?.bus === 0).length, 16);
  assert.equal(out.filter((e) => e.n?.bus === 1).length, 16);
  assert.ok(Math.abs(clock.position(65.025) - 0.25) < 1e-9);
});
