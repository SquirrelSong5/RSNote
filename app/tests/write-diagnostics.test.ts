import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, clip, keyFor, note, track } from '../domain/score.js';
import { writeDiagnostics } from '../domain/write-diagnostics.ts';

function song(ns: ReturnType<typeof note>[]) {
  return { ...blank(), gameVersion: '26.1.2', buildSoundScheme: 'auto',
    tracks: [{ ...track('钢琴', 0), clips: [clip(0, 3000, ns)] }] };
}

test('quiet writes add nothing, errors in diagnostics cannot veto a write', () => {
  assert.deepEqual(writeDiagnostics(song([note(0, 0, 6)])), {});
  assert.deepEqual(writeDiagnostics(null), { diagnostics: { unavailable: true } });
});

test('one example per cause, including after 100 findings, with no edits', () => {
  const leap = note(202, 0, 22);
  const p = song([...Array.from({length: 150}, (_, t) => note(t, 0, 6, 0)), note(200, 0, 6), leap]);
  const before = structuredClone(p);
  const { diagnostics: d } = writeDiagnostics(p);
  assert.equal(d.facts, 150);
  assert.equal(d.listen, 1);
  assert.deepEqual(d.examples.map(item => item.level), ['fact', 'listen']);
  assert.equal(d.examples[1].noteId, leap.id);
  assert.deepEqual(p, before);
});

test('out-of-range notes are silent, listed once per track with the first position', () => {
  const ns = Array.from({ length: 500 }, (_, t) => note(t, 0, keyFor(96)));
  const { diagnostics: d } = writeDiagnostics({ ...song(ns), buildSoundScheme: 'vanilla' });
  assert.equal(d.silent.length, 1);
  assert.deepEqual({ ...d.silent[0], message: undefined }, {
    track: 1, name: '钢琴', notes: 500, causes: { pitch: 500 }, t: 0, noteId: ns[0].id, message: undefined });
  assert.match(d.silent[0].message, /原版音域/);
  // Silent notes are not repeated as output problems.
  assert.equal(d.output, undefined);
  assert.equal(d.facts, undefined);
  assert.ok(JSON.stringify(d).length < 500);
});

test('muted, solo-hidden and missing-recording tracks are silent, each note counted once', () => {
  const p = song([note(0, 0, 6)]);
  const muted = [note(9, 1, 6), note(4, 1, 6)];
  p.tracks.push({ ...track('伴奏', 1), mute: true, clips: [clip(0, 100, muted)] });
  const recorded = [{ ...note(7, 0, keyFor(60)), articulation: 'pizzicato' }, { ...note(3, 0, keyFor(60)), articulation: 'pizzicato' }];
  p.tracks.push({ ...track('拨弦', 0), clips: [clip(0, 100, recorded)] });
  const samples = [{ id: 'harp', root: 60, sha256: '1'.repeat(64), original: 'abc', ogg: 'def',
    recordedDurationMs: 800, layer: { articulation: 'natural', source: 'fixture', velocity: [0, 1] } }];
  const { diagnostics: d } = writeDiagnostics({ ...p, samples });
  assert.deepEqual(d.silent.map(({ track, notes, causes, t, noteId }) => ({ track, notes, causes, t, noteId })), [
    { track: 2, notes: 2, causes: { muted: 2 }, t: 4, noteId: muted[1].id },
    { track: 3, notes: 2, causes: { 'recording-missing': 2 }, t: 3, noteId: recorded[1].id },
  ]);
  assert.match(d.silent[0].message, /静音/);
  assert.equal(d.output, undefined);
  // Soloing another track silences the rest, including the old muted reason.
  p.tracks[0].solo = true;
  const solo = writeDiagnostics(p).diagnostics.silent;
  assert.deepEqual(solo.map(({ track, causes }) => ({ track, causes })),
    [{ track: 2, causes: { muted: 2 } }, { track: 3, causes: { solo: 2 } }]);
});

test('a version that cannot map any base silences every note under that one reason', () => {
  const ns = [note(0, 0, 6), note(5, 0, 8)];
  const { diagnostics: d } = writeDiagnostics({ ...song(ns), gameVersion: '1.12.2' });
  assert.equal(d.silent?.[0]?.notes, 2, JSON.stringify(d));
  assert.equal(Object.keys(d.silent[0].causes).length, 1);
});

test('a natural tail is a notice even when hundreds of notes share it', () => {
  const ns = Array.from({ length: 907 }, (_, t) => ({
    ...note(t * 3, 0, keyFor(60)), tail: { kind: 'recording', ticks: 3 },
  }));
  const samples = [{ id: 'harp', root: 60, sha256: '1'.repeat(64), original: 'abc', ogg: 'def',
    recordedDurationMs: 1418.083, layer: { articulation: 'natural', source: 'fixture',
      velocity: [0, 1], durationMs: [300, 300] } }];
  assert.deepEqual(writeDiagnostics({ ...song(ns), samples }), {
    diagnostics: { scope: 'project', notices: { 'recording-tail': 907, pack: 1 } },
  });
});
