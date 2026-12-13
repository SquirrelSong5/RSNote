import test from 'node:test';
import assert from 'node:assert/strict';
import { rangeSelection, alignRange, trialTransform } from '../domain/range-selection.js';
const n = (id, t, k = 12, tail) => ({
  id,
  t,
  k,
  i: 0,
  a: 0.5,
  ...(tail ? { tail: { kind: 'hold', ticks: tail } } : {}),
});
const project = () => ({
  bpm: 100,
  meter: 4,
  origin: 0,
  tracks: [
    {
      name: '旋律',
      clips: [
        { id: 'c1', a: 0, b: 40, ns: [n('before', 1), n('long', 8, 12, 12), n('end', 15, 16)] },
      ],
    },
    { name: '和声', clips: [{ id: 'c2', a: 0, b: 40, ns: [n('h', 10, 8)] }] },
  ],
});
test('explicit tracks and onset selection preserve cross-boundary notes', () => {
  const p = project();
  assert.deepEqual(
    rangeSelection(p, [], [5, 15]).flatMap((r) => r.ids),
    [],
  );
  assert.deepEqual(
    rangeSelection(p, [0, 1], [5, 15]).flatMap((r) => r.ids),
    ['long', 'h'],
  );
  assert.deepEqual(rangeSelection(p, [0], [5, 15], 'clips')[0].ids, ['before', 'long', 'end']);
});
test('batch changes preserve source and tails', () => {
  const p = project(),
    before = structuredClone(p),
    q = trialTransform(p, ['long', 'h'], { d: 2, k: 1, v: 2 });
  assert.deepEqual(p, before);
  assert.ok(q);
  const a = q.tracks[0].clips[0].ns[1];
  assert.deepEqual([a.t, a.k, a.a, a.i, a.tail.ticks], [10, 13, 0.5, 2, 12]);
  assert.deepEqual(q.tracks[0].clips[0].ns[0], before.tracks[0].clips[0].ns[0]);
});
test('bounds reject atomically', () => {
  const p = project(),
    before = structuredClone(p);
  for (const c of [{ d: -9 }, { d: 360000 }, { k: 20 }, { v: 999 }, { d: NaN }])
    assert.equal(trialTransform(p, ['long'], c), null);
  assert.deepEqual(p, before);
});
test('protect selected and unselected tails', () => {
  const p = project();
  assert.equal(trialTransform(p, ['end'], { k: -4 }), null);
  assert.equal(trialTransform(p, ['long'], { k: 4 }), null);
  p.tracks[0].clips.push({ id: 'next', a: 40, b: 50, ns: [n('next', 41)] });
  assert.equal(trialTransform(p, ['long'], { d: 25 }), null);
});
test('align to complete bars', () => assert.deepEqual(alignRange(project(), [5, 25]), [0, 48]));
