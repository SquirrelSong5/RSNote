// Multi-track, time-scoped proposals: domain rules and the headless CLI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { sketch } from './legacy.js';
import { all, midi, uid, modify } from '../domain/score.js';
import {
  applyProposal,
  makeProposal,
  shiftOps,
  fingerprint,
  diffNotes,
} from '../domain/proposal-ops.ts';

type Any = any;
const doc = () => {
  const project: Any = { ...sketch(), revision: uid() };
  // Fields this version does not know about must survive every apply.
  project.futureProject = { keep: [1, 2] };
  project.tracks[0].futureTrack = 'kept';
  project.tracks[0].clips[0].futureClip = 7;
  project.tracks[0].clips[0].ns[0].futureNote = { x: 1 };
  project.tracks[3].clips[0].ns[0].futureNote = 'untouched';
  return { format: 'RSNote-prototype-1', project, view: {} } as Any;
};
const notes = (p: Any, r: number) => all(p).filter((n: Any) => n.r === r - 1);
const inRange = (p: Any, r: number, s: number, e: number) => notes(p, r).filter((n: Any) => n.t >= s && n.t < e);

test('multi-track proposal reuses edit ops and keeps other tracks and unknown fields intact', () => {
  const d = doc(),
    before = JSON.stringify(d);
  const ops = [
    ...shiftOps([1, 2], [0, 24], { transpose: 2 }),
    { op: 'note.set', track: 1, start: 0, end: 12, shift: 1 },
    { op: 'note.delete', track: 2, start: 20, end: 24 },
    { op: 'note.add', track: 1, t: 23, midi: 80, voice: 'harp', a: 0.4 },
  ];
  const made = makeProposal(d, { range: [0, 24], tracks: [1, 2], ops });
  assert.equal(JSON.stringify(d), before, 'source document is never mutated');
  assert.equal(made.proposal.format, 'RSNote-proposal-2');
  assert.equal(made.proposal.base, fingerprint(d.project, [1, 2]));
  const r = applyProposal(d, made.proposal);
  const p = r.doc.project as Any;
  for (const j of [2, 3]) assert.deepEqual(p.tracks[j], d.project.tracks[j]);
  assert.deepEqual(p.futureProject, { keep: [1, 2] });
  assert.equal(p.tracks[0].futureTrack, 'kept');
  assert.equal(p.tracks[0].clips[0].futureClip, 7);
  assert.deepEqual(p.tracks[0].clips[0].ns.find((n: Any) => n.futureNote).futureNote, { x: 1 });
  assert.equal(p.tracks[3].clips[0].ns[0].futureNote, 'untouched');
  const old = new Map(all(d.project).map((n: Any) => [n.id, n]));
  for (const n of inRange(d.project, 1, 0, 24)) {
    const m = all(p).find((x: Any) => x.id === n.id) as Any;
    assert.equal(midi(m.k, m.i), midi(n.k, n.i) + 2);
    assert.equal(m.t, n.t + (n.t < 12 ? 1 : 0));
  }
  assert.ok(all(p).some((n: Any) => !old.has(n.id) && n.t === 23 && midi(n.k, n.i) === 80));
  assert.ok(r.summary.delete > 0 && r.summary.add === 1);
  // Both sides share one audition window covering every change.
  for (const c of r.changes) {
    for (const t of [c.from, c.to]) if (t !== undefined) assert.ok(t >= r.window[0] && t < r.window[1]);
  }
});

test('selective acceptance by ops, stable range and tracks', () => {
  const d = doc();
  const ops = [
    { op: 'note.set', track: 1, start: 0, end: 24, transpose: 1 },
    { op: 'note.set', track: 2, start: 0, end: 24, transpose: -1 },
  ];
  const { proposal } = makeProposal(d, { range: [0, 24], tracks: [1, 2], ops });
  const only = applyProposal(d, proposal, { only: [2] });
  assert.deepEqual(only.doc.project.tracks[0], d.project.tracks[0]);
  assert.ok(only.changes.every((c) => c.track === 2));
  const part = applyProposal(d, proposal, { start: 0, end: 12 });
  assert.ok(part.changes.length > 0 && part.changes.every((c) => (c.from as number) < 12));
  for (const n of inRange(d.project, 1, 12, 24))
    assert.deepEqual(all(part.doc.project).find((x: Any) => x.id === n.id), n, 'outside accepted range stays original');
  const track2 = applyProposal(d, proposal, { tracks: [2], start: 6 });
  assert.ok(track2.changes.every((c) => c.track === 2 && (c.from as number) >= 6));
  assert.deepEqual(track2.doc.project.tracks[0], d.project.tracks[0]);
  for (const bad of [{ only: [3] }, { only: [1, 1] }, { tracks: [3] }, { start: 30, end: 40 }, { start: 5, end: 5 }])
    assert.throws(() => applyProposal(d, proposal, bad as Any));
});

test('partial acceptance of a cross-track copy keeps the copy whole', () => {
  const d = doc();
  const { proposal } = makeProposal(d, {
    range: [0, 12],
    tracks: [1, 4],
    ops: [{ op: 'note.copy', track: 1, start: 0, end: 12, to: 4, shift: 1 }],
  });
  const r = applyProposal(d, proposal, { tracks: [4] });
  assert.equal(r.summary.add, inRange(d.project, 1, 0, 12).length);
  assert.deepEqual(r.doc.project.tracks[0], d.project.tracks[0]);
});

test('version conflicts, scope violations and bad ops are rejected', () => {
  const d = doc();
  const { proposal } = makeProposal(d, {
    range: [0, 24],
    tracks: [1],
    ops: [{ op: 'note.set', track: 1, start: 0, end: 24, transpose: 1 }],
  });
  assert.throws(() => applyProposal(d, { ...proposal, base: undefined, revision: uid() }), /版本不一致/);
  // With a fingerprint, a new revision alone (save, undo) does not block it.
  assert.ok(applyProposal({ ...d, project: { ...d.project, revision: uid() } }, proposal).changes.length);
  // Unsaved editor change keeps the revision but changes the scoped track.
  const edited = structuredClone(d);
  edited.project.tracks[0].clips[0].ns[0].a = 0.123;
  assert.throws(() => applyProposal(edited, proposal), /已变化/);
  // A change on an unrelated track does not block the proposal.
  const other = structuredClone(d);
  other.project.tracks[2].name = '别处改名';
  assert.ok(applyProposal(other, proposal).changes.length);
  const id3 = notes(d.project, 3)[0].id;
  const bad: Any[] = [
    { ops: [{ op: 'track.delete', track: 1 }] },
    { ops: [{ op: 'note.set', track: 2, start: 0, end: 24, shift: 1 }] },
    { ops: [{ op: 'note.set', track: 1, start: 0, end: 48, shift: 1 }] },
    { ops: [{ op: 'note.set', track: 1, ids: [id3], shift: 1 }] },
    { ops: [{ op: 'note.add', track: 1, t: 30, midi: 60 }] },
    { ops: [{ op: 'note.copy', track: 1, start: 0, end: 6, to: 3 }] },
    { ops: [] },
    { range: [10, 5] },
    { tracks: [1, 1] },
    { tracks: [9] },
    { format: 'RSNote-proposal-9' },
  ];
  for (const b of bad) assert.throws(() => applyProposal(d, { ...proposal, base: undefined, ...b }), JSON.stringify(b));
  // Unknown top-level proposal fields are tolerated.
  assert.ok(applyProposal(d, { ...proposal, futureHint: { from: 'agent' } }).changes.length);
});

test('version 1 proposals still apply exactly as before', () => {
  const d = doc(),
    ns = inRange(d.project, 1, 0, 6);
  const v1 = {
    format: 'RSNote-proposal-1',
    revision: d.project.revision,
    track: 0,
    ids: ns.map((n: Any) => n.id),
    shift: 1,
    voice: 'flute',
  };
  const r = applyProposal(d, v1);
  const legacy = structuredClone(d.project);
  assert.ok(modify(legacy, v1.ids, 1, 0, 2));
  assert.deepEqual(r.doc.project.tracks, legacy.tracks);
  assert.equal(diffNotes(d.project, r.doc.project).length, ns.length);
  assert.throws(() => applyProposal(d, { ...v1, revision: uid() }));
});

test('headless CLI: propose, compare before/after on one window, accept selectively, undo', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'rsnote-proposal-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const profile = join(home, 'profile'),
    sink = join(home, 'sink');
  mkdirSync(sink);
  const env: Any = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    RSNOTE_PROFILE: profile,
    RSNOTE_AUDIO_SINK: sink,
  };
  const main = resolve('cli/main.js');
  function call(args: string[], fail = false) {
    const r = spawnSync(process.execPath, [main, ...args, '--json'], { windowsHide: true, cwd: home, env, encoding: 'utf8' });
    assert.equal(r.status, fail ? 1 : 0, r.stderr || r.stdout);
    return JSON.parse(fail ? r.stderr : r.stdout);
  }
  const d = doc();
  const raw = JSON.stringify(d);
  writeFileSync(join(home, 'song.rsn'), raw);
  // Old interface: single track shift still writes a version 1 file.
  call(['propose', 'song.rsn', '--track', '1', '--end', '6', '--shift', '1', '--out', 'v1.rsnp']);
  assert.equal(JSON.parse(readFileSync(join(home, 'v1.rsnp'), 'utf8')).format, 'RSNote-proposal-1');
  // Version 2 shortcut across tracks with a negative transpose.
  const made = call(['propose', 'song.rsn', '--tracks', '1,2', '--start', '0', '--end', '24', '--transpose', '-2', '--shift', '1', '--out', 'take.rsnp']);
  assert.deepEqual(made.tracks, [1, 2]);
  assert.deepEqual(made.range, [0, 24]);
  const take = JSON.parse(readFileSync(join(home, 'take.rsnp'), 'utf8'));
  assert.equal(take.format, 'RSNote-proposal-2');
  assert.equal(take.ops.length, 2);
  // Ops file, from disk and from stdin.
  const ops = [
    { op: 'note.set', track: 3, start: 12, end: 36, transpose: 12 },
    { op: 'note.delete', track: 3, start: 0, end: 12 },
  ];
  writeFileSync(join(home, 'ops.json'), JSON.stringify(ops));
  const fromFile = call(['propose', 'song.rsn', '--ops', 'ops.json', '--start', '0', '--end', '36', '--out', 'ops.rsnp']);
  assert.deepEqual(fromFile.tracks, [3]);
  assert.ok(fromFile.delete > 0 && fromFile.set > 0);
  const stdin = spawnSync(process.execPath, [main, 'propose', 'song.rsn', '--ops', '-', '--end', '36', '--dry-run', '--json'], {
    windowsHide: true, cwd: home, env, encoding: 'utf8', input: JSON.stringify(ops),
  });
  assert.equal(stdin.status, 0, stdin.stderr);
  // Before and after triggers use the same window.
  const a = call(['triggers', 'song.rsn', '--proposal', 'take.rsnp', '--side', 'before']);
  const b = call(['triggers', 'song.rsn', '--proposal', 'take.rsnp']);
  assert.deepEqual([a.start, a.end], [b.start, b.end]);
  assert.equal(b.side, 'after');
  assert.deepEqual([a.start, a.end], made.window);
  // WAV previews of both sides are the same length.
  call(['export', 'song.rsn', '--proposal', 'take.rsnp', '--side', 'before', '--out', 'before.wav']);
  call(['export', 'song.rsn', '--proposal', 'take.rsnp', '--out', 'after.wav']);
  const wa = readFileSync(join(home, 'before.wav')),
    wb = readFileSync(join(home, 'after.wav'));
  assert.equal(wa.length, wb.length);
  assert.notDeepEqual(wa, wb);
  assert.equal(wa.length, 44 + (made.window[1] - made.window[0] + 20) * 3200 * 2);
  call(['play', 'song.rsn', '--proposal', 'take.rsnp', '--only', '2', '--side', 'after']);
  assert.ok(existsSync(join(sink, 'rsnote-play.wav')));
  // Selective acceptance writes new files and leaves the source untouched.
  call(['apply', 'song.rsn', '--proposal', 'take.rsnp', '--only', '2', '--out', 'only2.rsn']);
  const p2 = JSON.parse(readFileSync(join(home, 'only2.rsn'), 'utf8')).project;
  assert.deepEqual(p2.tracks[0], d.project.tracks[0]);
  assert.deepEqual(p2.tracks.slice(2), d.project.tracks.slice(2));
  assert.deepEqual(p2.futureProject, d.project.futureProject);
  call(['apply', 'song.rsn', '--proposal', 'take.rsnp', '--accept-start', '0', '--accept-end', '12', '--tracks', '1', '--out', 'part.rsn']);
  const pp = JSON.parse(readFileSync(join(home, 'part.rsn'), 'utf8')).project;
  assert.deepEqual(pp.tracks.slice(1), d.project.tracks.slice(1));
  assert.equal(readFileSync(join(home, 'song.rsn'), 'utf8'), raw);
  // An edit on a target track outside the protected window merges.
  const edited = structuredClone(d);
  const last = edited.project.tracks[0].clips.flatMap((c: Any) => c.ns).sort((x: Any, y: Any) => y.t - x.t)[0];
  last.a = 0.27;
  writeFileSync(join(home, 'edited.rsn'), JSON.stringify(edited));
  const mergedRun = call(['apply', 'edited.rsn', '--proposal', 'take.rsnp', '--out', 'merged.rsn']);
  assert.equal(mergedRun.applied.merged, true);
  const pm = JSON.parse(readFileSync(join(home, 'merged.rsn'), 'utf8')).project;
  assert.equal(pm.tracks[0].clips.flatMap((c: Any) => c.ns).find((n: Any) => n.id === last.id).a, 0.27);
  assert.equal(call(['apply', 'song.rsn', '--proposal', 'take.rsnp', '--dry-run']).applied.merged, false);
  // Errors.
  for (const bad of [
    ['triggers', 'song.rsn', '--side', 'before'],
    ['apply', 'song.rsn', '--out', 'x.rsn'],
    ['apply', 'song.rsn', '--proposal', 'take.rsnp', '--only', '9', '--dry-run'],
    ['apply', 'song.rsn', '--proposal', 'take.rsnp', '--only', '1,x', '--dry-run'],
    ['play', 'song.rsn', '--proposal', 'take.rsnp', '--side', 'middle'],
    ['propose', 'song.rsn', '--tracks', '1', '--track', '1', '--shift', '1', '--dry-run'],
    ['propose', 'song.rsn', '--tracks', '9', '--shift', '1', '--dry-run'],
    ['propose', 'song.rsn', '--tracks', '1', '--dry-run'],
    ['propose', 'song.rsn', '--ops', 'ops.json', '--shift', '1', '--dry-run'],
    ['propose', 'song.rsn', '--ops', 'ops.json', '--end', '12', '--dry-run'],
    ['propose', 'song.rsn', '--tracks', '1', '--shift', '1', '--out', 'x.json'],
  ])
    assert.ok(call(bad, true).error, bad.join(' '));
  // In-place apply keeps one backup; stale proposals fail afterwards; undo restores.
  call(['apply', 'song.rsn', '--proposal', 'take.rsnp', '--in-place', '--revision', d.project.revision]);
  assert.notEqual(JSON.parse(readFileSync(join(home, 'song.rsn'), 'utf8')).project.revision, d.project.revision);
  assert.match(call(['apply', 'song.rsn', '--proposal', 'take.rsnp', '--dry-run'], true).error, /已变化/);
  call(['undo', 'song.rsn', '--out', 'restored.rsn']);
  const restored = JSON.parse(readFileSync(join(home, 'restored.rsn'), 'utf8')).project;
  assert.deepEqual(restored.tracks, d.project.tracks);
});

test('edits outside the protected window merge; edits inside it are refused', () => {
  const d = doc();
  const tr = (q: Any) => q.project.tracks[0];
  const { proposal } = makeProposal(d, {
    range: [0, 12],
    tracks: [1, 2],
    ops: [
      { op: 'note.set', track: 1, start: 0, end: 12, transpose: 1 },
      { op: 'note.set', track: 2, start: 0, end: 12, shift: 1 },
    ],
  });
  const w = proposal.region!.window;
  assert.ok(w[0] <= 0 && w[1] >= 12);
  const find = (q: Any, t: number) => tr(q).clips.flatMap((c: Any) => c.ns).find((n: Any) => n.t === t);
  const after = notes(d.project, 1).filter((n: Any) => n.t >= w[1]);
  const first = after[0].t,
    far = after[after.length - 1].t;
  assert.ok(far > first);
  // Outside the window: a velocity edit and an unknown field are kept.
  const outside = structuredClone(d);
  Object.assign(find(outside, far), { a: 0.31, futureEdit: 'mine' });
  const merged = applyProposal(outside, proposal);
  assert.equal(merged.merged, true);
  assert.deepEqual(find(merged.doc, far), find(outside, far));
  const exact = applyProposal(d, proposal);
  assert.equal(exact.merged, false);
  for (const n of inRange(d.project, 1, 0, 12))
    assert.deepEqual(all(merged.doc.project).find((x: Any) => x.id === n.id), all(exact.doc.project).find((x: Any) => x.id === n.id));
  // Partial acceptance while merging also keeps the outside edit.
  for (const choice of [{ only: [1] }, { start: 0, end: 6 }, { tracks: [2] }]) {
    const r = applyProposal(outside, proposal, choice as Any);
    assert.equal(r.merged, true);
    assert.deepEqual(find(r.doc, far), find(outside, far));
  }
  // Inside the window, the first note after it, or any clip boundary: refused.
  const inside = structuredClone(d);
  find(inside, 6).a = 0.31;
  assert.throws(() => applyProposal(inside, proposal), /保护区间 \d+–\d+ 刻内已变化/);
  const neighbour = structuredClone(d);
  find(neighbour, first).a = 0.31;
  assert.throws(() => applyProposal(neighbour, proposal), /保护区间/);
  const clipped = structuredClone(d);
  tr(clipped).clips.push({ id: uid(), a: 3000, b: 3010, ns: [] });
  assert.throws(() => applyProposal(clipped, proposal), /保护区间/);
  // No region to prove a merge with, or a tampered result fingerprint: refused.
  assert.throws(() => applyProposal(outside, { ...proposal, region: undefined }), /没有可合并的保护区间/);
  assert.throws(
    () => applyProposal(outside, { ...proposal, region: { ...proposal.region!, after: '0000000000000000' } }),
    /合并结果与提案生成时不一致/,
  );
});
