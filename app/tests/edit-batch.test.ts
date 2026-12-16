import assert from 'node:assert/strict';
import test from 'node:test';
import { blank, clip, midi, note, track, uid, vis, voice } from '../domain/score.js';
import { edit } from '../domain/edit.js';

function fixture() {
  const tracks = ['竖琴', 'B', 'C'].map((name, i) => {
    const r = track(name, 0);
    r.clips = [
      clip(0, 10, [note(1, 0, 6 + i), note(5, 0, 12 + i)]),
      clip(10, 20, [note(12, 0, 14 + i)]),
      clip(25, 30),
    ];
    return r;
  });
  return {
    format: 'RSNote-prototype-1',
    project: { ...blank(), revision: uid(), tracks },
    view: { focus: 0, guide: 1 },
  };
}

test('分组重排保留焦点，复制生成独立编号，解散和删除行为不同', () => {
  const src = fixture();
  const g = edit(src, [
    { op: 'group.add', name: '合奏', tracks: [3, 1] },
    { op: 'group.set', group: '合奏', name: '伴奏', mute: true, solo: false },
    { op: 'group.move', group: '伴奏', to: 2 },
    { op: 'group.copy', group: '伴奏', name: '第二组', to: 1 },
    { op: 'group.set', group: '第二组', solo: true, mute: false },
  ]);
  assert.deepEqual(g.view, { focus: 3, guide: 2 });
  assert.deepEqual(
    g.project.tracks.map((r) => [r.name, r.group, r.mute, r.solo]),
    [
      ['竖琴', '第二组', false, true],
      ['C', '第二组', false, true],
      ['B', undefined, false, false],
      ['竖琴', '伴奏', true, false],
      ['C', '伴奏', true, false],
    ],
  );
  const [a, , , b] = g.project.tracks;
  assert.notEqual(a.clips[0].ns[0].id, b.clips[0].ns[0].id);
  const result = edit(g, [
    { op: 'group.delete', group: '伴奏' },
    { op: 'group.dissolve', group: '第二组' },
  ]);
  assert.deepEqual(result.view, { guide: 2 });
  assert.equal(result.project.tracks.length, 3);
  assert.ok(result.project.tracks.every((r) => !r.group));
});
test('默认组、辅助组和成员替换使用界面语义', () => {
  const q = edit(fixture(), [
    { op: 'group.copy', group: '默认分组', name: '副本' },
    { op: 'group.set', group: '默认分组', tracks: [2, 5] },
  ]);
  assert.deepEqual(
    q.project.tracks.map((r) => r.group),
    [undefined, '默认分组', undefined, '副本', '默认分组', '副本'],
  );
  const r = edit(fixture(), [
    { op: 'track.set', track: 1, aux: true },
    { op: 'group.set', group: '延音辅助', name: '延音' },
  ]).project.tracks[0];
  assert.equal(r.group, '延音');
  assert.equal(r.aux, undefined);
});
test('整轨换声涵盖隐藏音、保留 MIDI 或调音档位并更新默认轨名', () => {
  const q = fixture();
  q.project.tracks[0].clips[0].a = 3;
  const changed = edit(q, [{ op: 'track.voice', track: 1, voice: 'flute' }]).project.tracks[0];
  assert.equal(voice[changed.i], '长笛');
  assert.equal(changed.name, '长笛');
  assert.deepEqual(
    changed.clips.flatMap((c) => c.ns.map((n) => midi(n.k, n.i))),
    [60, 66, 68],
  );
  assert.ok(changed.clips.every((c) => c.ns.every((n) => n.i === changed.i)));
  const keep = edit(q, [{ op: 'track.voice', track: 2, voice: 'bell', keepClicks: true }]).project
    .tracks[1];
  assert.equal(keep.name, 'B');
  assert.deepEqual(
    keep.clips.flatMap((c) => c.ns.map((n) => n.k)),
    [7, 13, 15],
  );
  assert.throws(
    () =>
      edit(q, [
        { op: 'project', buildSoundScheme: 'vanilla' },
        { op: 'track.voice', track: 1, voice: 'bell' },
      ]),
    /原版音域/,
  );
  q.project.tracks[0].clips[0].ns[0].k = 70;
  assert.throws(
    () => edit(q, [{ op: 'track.voice', track: 1, voice: 'bell', keepClicks: true }]),
    /MIDI/,
  );
});
test('按范围批改起音，跨轨复制与剪切保留间距、时长、身份', () => {
  const q = fixture();
  const source = q.project.tracks[0].clips[0].ns[1];
  source.tail = { kind: 'hold', ticks: 3 };
  const out = edit(q, [
    { op: 'selection.set', kind: 'notes', tracks: [1, 3], start: 1, end: 5, a: 0.8, transpose: 1 },
    { op: 'selection.copy', kind: 'notes', tracks: [1, 3], start: 5, end: 6, at: 40 },
    { op: 'selection.move', kind: 'notes', ids: [source.id], to: 2, at: 45 },
  ]);
  const [a, b, c] = out.project.tracks;
  assert.deepEqual(
    [a, b, c].map((r) => r.clips[0].ns[0].a),
    [0.8, 0.5, 0.8],
  );
  assert.deepEqual(
    [a, b, c].map((r) => r.clips[0].ns[0].k),
    [7, 7, 9],
  );
  assert.deepEqual(
    [a, c].map((r) => r.clips.at(-1).a),
    [40, 40],
  );
  assert.notEqual(a.clips.at(-1).ns[0].id, source.id);
  assert.deepEqual(b.clips.at(-1).ns[0], { ...source, t: 45 });
  assert.equal(a.clips[0].ns.length, 1);
  assert.equal(a.clips.at(-1).b, 43);
});
test('选择相交完整片段，连续波纹删除，多轨拆分，音符按跨度向后复制', () => {
  const q = fixture();
  const doc = edit(q, [
    { op: 'selection.copy', kind: 'clips', start: 8, end: 11, tracks: [1], at: 40, to: 2 },
    { op: 'selection.delete', kind: 'clips', tracks: [1], start: 0, end: 20, ripple: true },
    { op: 'selection.split', kind: 'clips', tracks: [2, 3], at: 4 },
    { op: 'selection.copy', kind: 'notes', tracks: [3], start: 1, end: 2 },
  ]);
  const [a, b, c] = doc.project.tracks;
  assert.deepEqual(
    a.clips.map((p) => p.a),
    [5],
  );
  assert.ok([b, c].every((r) => r.clips.some((p) => p.a === 4)));
  assert.deepEqual(
    b.clips.filter((p) => p.a >= 40).map((p) => p.a),
    [40, 50],
  );
  assert.deepEqual(
    c.clips[0].ns.filter((n) => vis(c.clips[0], n)).map((n) => n.t),
    [1, 2],
  );
});
test('拒绝歧义、冲突、越界与误删，整批回滚', () => {
  const src = fixture(),
    original = structuredClone(src);
  const ids = src.project.tracks[0].clips.map((c) => c.id);
  for (const bad of [
    { op: 'group.add', name: '空', tracks: [] },
    { op: 'group.add', name: '重', tracks: [1, 1] },
    { op: 'group.delete', group: '默认分组' },
    { op: 'group.move', group: '默认分组', to: 2 },
    { op: 'group.copy', group: '默认分组', name: '默认分组' },
    { op: 'group.set', group: '默认分组', mute: 1 },
    { op: 'track.voice', track: 1, voice: 'bell', keepClicks: 'false' },
    { op: 'selection.delete', kind: 'clips' },
    { op: 'selection.delete', kind: 'clips', ids: [ids[0], ids[2]], ripple: true },
    { op: 'selection.delete', kind: 'notes', ids: [uid()] },
    { op: 'selection.move', kind: 'notes', tracks: [1] },
    { op: 'selection.copy', kind: 'notes', tracks: [1], at: 1 },
    { op: 'selection.move', kind: 'clips', tracks: [1, 3], to: 2 },
    { op: 'selection.copy', kind: 'clips', tracks: [1], at: 360000 },
    { op: 'selection.set', kind: 'notes', tracks: [1], bogus: true },
  ]) {
    assert.throws(
      () => edit(src, [{ op: 'project', name: '更新' }, bad]),
      /操作 2/,
      JSON.stringify(bad),
    );
    assert.deepEqual(src, original);
  }
});
