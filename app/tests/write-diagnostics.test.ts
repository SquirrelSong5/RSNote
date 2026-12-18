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

test('vanilla range limits affect output, not missing recordings or melody', () => {
  const ns = Array.from({ length: 500 }, (_, t) => note(t, 0, keyFor(96)));
  const { diagnostics: d } = writeDiagnostics({ ...song(ns), buildSoundScheme: 'vanilla' });
  assert.equal(d.output.length, 1);
  assert.equal(d.output[0].track, 1);
  assert.equal(d.output[0].count, 500);
  assert.equal(d.output[0].noteId, ns[0].id);
  assert.equal(d.missingRecordings, undefined);
  assert.equal(d.facts, undefined);
  assert.ok(JSON.stringify(d).length < 500);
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
