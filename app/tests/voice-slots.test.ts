import test from 'node:test';
import assert from 'node:assert/strict';
import { recordingSlot, retargetTrack, slotCount, trackRoots } from '../domain/voice-slots.ts';
import { midi } from '../domain/pitch.ts';

const track = (i: number, keys: number[] = [], name = '轨') => ({
  i, name, clips: [{ ns: keys.map((k) => ({ i, k })) }],
});

test('录音乐器先用本轨没人共用的乐器位', () => {
  assert.equal(recordingSlot({ tracks: [track(3, [5]), track(0, [2])] }, 0), 3);
});

test('本轨乐器位被别的轨共用时，挑整个工程都没用、也没录音的位', () => {
  const project = { tracks: [track(0, [5]), track(0, [2]), track(1)], samples: [{ id: 'flute' }] };
  // 0 被第 2 轨共用，1 是第 3 轨的默认乐器，2 有录音，所以挑 3。
  assert.equal(recordingSlot(project, 0), 3);
});

test('乐器位用满时不悄悄改别的轨', () => {
  const tracks = Array.from({ length: 16 }, (_, i) => track(i));
  assert.equal(recordingSlot({ tracks: [track(0), ...tracks] }, 0), undefined);
  assert.equal(slotCount('1.21.11'), 16);
  assert.equal(slotCount('26.1'), 20);
});

test('整轨移到别的乐器位，音高不变，默认轨名跟着换', () => {
  const t = track(0, [0, 12, 24], '竖琴');
  const before = t.clips[0].ns.map((n) => midi(n.k, n.i));
  retargetTrack(t, 5);
  assert.equal(t.i, 5);
  assert.deepEqual(t.clips[0].ns.map((n) => midi(n.k, n.i)), before);
  assert.notEqual(t.name, '竖琴');
  // 只取写到的键，不再补两侧的范围。
  assert.equal(trackRoots(t), before.join(','));
  assert.equal(trackRoots(track(0)), '55-72');
});
