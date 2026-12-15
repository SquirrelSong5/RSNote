import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCircuit, checkCircuit, type CircuitProject } from '../domain/circuit.ts';
import { edit } from '../domain/edit.js';
import { blank, clip, keyFor, midi, note, track, uid } from '../domain/score.js';
import { planSounds, setSoundRoute, setSoundScheme, trackSounds, type SoundRoute, type SoundScheme } from '../domain/sound-plan.ts';
import { validate } from '../domain/validate.js';
import { serialize } from '../native/storage.js';

function part(i: number, keys: number[], start = 0) {
  return {
    ...track('测试音轨', i),
    soundRoute: undefined as SoundRoute,
    clips: [clip(0, 100, keys.map((key, j) => note(start + j, i, keyFor(key, i))))],
  };
}

function project(...tracks: ReturnType<typeof part>[]) {
  return {
    ...blank(), revision: uid(), gameVersion: '1.21.11', buildSoundScheme: undefined as SoundScheme, tracks,
  } satisfies CircuitProject & { revision: string };
}

function recording(i = 0, pitch = 60, technique = 'natural') {
  assert.equal(i, 0);
  return {
    id: 'harp', root: pitch, sha256: '1'.repeat(64), original: 'abc', ogg: 'def',
    layer: { articulation: technique, source: 'fixture', velocity: [0, 1] as [number, number] },
  };
}

test('auto protects original events across the song and allocates same-track C4/C7 independently', () => {
  const q = { ...project(part(0, [60, 96]), part(1, [66], 20)), buildSoundScheme: 'auto' } as const;
  const plan = planSounds(q);
  assert.deepEqual(plan.events.map(({ midi, route }) => [midi, route]), [[60, 'vanilla'], [96, 'base'], [66, 'vanilla']]);
  const [low, high, other] = plan.events;
  assert.equal(low.event, 'block.note_block.harp');
  assert.equal(other.event, 'block.note_block.pling');
  assert.ok(high.slot > 1);
  assert.equal(midi(high.clicks + high.shift, high.i), 96);
  assert.deepEqual(plan.stats, { vanilla: 2, bases: 1, heads: 0, unassigned: 0 });
  assert.deepEqual(planSounds(q, { start: 1, end: 2 }).events, [high]);
  assert.deepEqual(trackSounds(q).byId.get(high.noteId), high);
  const reordered = planSounds({ ...q, tracks: q.tracks.toReversed() });
  assert.equal(reordered.events.find((e) => e.noteId === high.noteId).slot, high.slot);
});

test('a full score uses heads only when allowed and supported', () => {
  const q = project(...Array.from({ length: 16 }, (_, i) => part(i, [midi(12, i)])), part(0, [96]));
  const high = q.tracks.at(-1).clips[0].ns[0];
  const auto = planSounds(q, { soundScheme: 'auto' });
  assert.equal(auto.events.find((e) => e.noteId === high.id).head, true);
  assert.equal(auto.stats.vanilla, 16);
  const blocked = planSounds(q, { soundScheme: 'no-heads' });
  assert.equal(blocked.stats.unassigned, 1);
  assert.ok(blocked.issues.some((e) => e.code === 'slots' && e.r === 16 && e.noteId === high.id && e.fix));
  const old = planSounds({ ...q, gameVersion: '1.19.4' }, { soundScheme: 'auto' });
  assert.ok(old.issues.some((e) => e.code === 'head-target' && e.noteId === high.id));
  const allHeads = planSounds(q, { soundScheme: 'heads' });
  assert.equal(allHeads.stats.heads, 17);
  assert.ok(allHeads.events.every((e) => e.head && e.event.startsWith('note.') && !e.vanilla));
});

test('exact recordings and extension bands compete for free slots without replacing an original event', () => {
  const q = {
    ...project(...Array.from({ length: 15 }, (_, j) => part(j + 1, [midi(12, j + 1)])),
      part(0, [60, 60]), part(1, [104])),
    samples: [recording()],
  };
  const plan = planSounds(q, { soundScheme: 'auto' });
  const recorded = plan.events.filter((e) => e.recording);
  assert.equal(recorded.length, 2);
  assert.ok(recorded.every((e) => e.midi === 60 && e.slot === 0 && e.shift === 0 && e.clicks === 12));
  assert.equal(plan.events.find((e) => e.midi === 104).head, true);
  const missing = planSounds({ ...q, samples: [recording(0, 61)] }, { soundScheme: 'auto' });
  assert.equal(missing.issues.filter((e) => e.code === 'recording-missing').length, 2);
  assert.ok(missing.events.filter((e) => e.i === 0).every((e) => !e.event));
  const pure = planSounds(q, { soundScheme: 'vanilla' });
  assert.equal(pure.events.filter((e) => e.i === 0 && e.vanilla).length, 2);
});

test('explicit routes inherit by score level, preserve overlaps, and fail when incompatible', () => {
  const q = project(part(0, [60, 96, 88]), part(0, [60]));
  const [first, second, third] = q.tracks[0].clips[0].ns;
  setSoundScheme(q, 'custom');
  setSoundRoute(q.tracks[0], 'base');
  setSoundRoute(first, 'head');
  setSoundRoute(third, 'auto');
  const events = new Map(planSounds(q).events.map((e) => [e.noteId, e]));
  assert.deepEqual([events.get(first.id).route, events.get(first.id).routeSource], ['head', 'note']);
  assert.deepEqual([events.get(second.id).route, events.get(second.id).routeSource], ['base', 'track']);
  assert.deepEqual([events.get(third.id).requestedRoute, events.get(third.id).routeSource], ['auto', 'note']);
  assert.notEqual(events.get(second.id).slot, 0);
  assert.equal(planSounds(q).events.filter((e) => e.t === 0).length, 2);
  setSoundRoute(second, 'vanilla');
  const invalid = planSounds(q);
  assert.ok(invalid.issues.some((e) => e.code === 'pitch' && e.path.endsWith('.clips[0].ns[1]')));
  setSoundRoute(second, null);
  setSoundScheme(q, 'heads');
  assert.equal(planSounds(q).events.find((e) => e.noteId === second.id).route, 'head');
  assert.equal(q.tracks[0].soundRoute, 'base');
  assert.equal(planSounds(q, { soundScheme: null }).issues.some((e) => e.code === 'pitch'), true);
});

test('exact release requires individually addressable recordings and explicit recordings cannot become vanilla', () => {
  const q = {
    ...project(part(0, [60]), part(0, [60])),
    buildRelease: 'exact' as const,
    samples: [{
      ...recording(),
      recordedDurationMs: 800,
      layer: { ...recording().layer, durationMs: [200, 400] as [number, number] },
    }],
  };
  for (const [r, tr] of q.tracks.entries())
    Object.assign(tr.clips[0].ns[0], { tail: { kind: 'recording', ticks: r + 2 } });
  const heads = planSounds(q, { soundScheme: 'auto' });
  assert.equal(heads.stats.heads, 2);
  assert.ok(heads.events.every((e) => e.recording && e.head));
  q.tracks[1].clips[0].b = 2;
  const circuit = buildCircuit(q, { soundScheme: 'auto' });
  assert.deepEqual(checkCircuit(circuit), []);
  assert.deepEqual(circuit.sounds.events.map((e) => [e.durationMs, e.release.ms]), [[200, 200], [300, 200]]);
  assert.equal(planSounds(q, { soundScheme: 'no-heads' }).issues.filter((e) => e.code === 'recording-release').length, 2);
  assert.equal(planSounds(q, { soundScheme: 'vanilla' }).issues.filter((e) => e.code === 'recording-route').length, 2);
});

test('edits, copies, splits and serialization round-trip the scheme and unknown score fields', () => {
  const q = project(part(0, [60, 66]));
  const [first, second] = q.tracks[0].clips[0].ns;
  Object.assign(q, { futureProject: { a: 1 } });
  Object.assign(q.tracks[0], { futureTrack: true });
  Object.assign(first, { tail: { kind: 'fade', ticks: 6 }, futureNote: ['a'] });
  second.t = 8;
  const raw = { format: 'RSNote-prototype-1', project: q, view: {} };
  const edited = edit(validate(JSON.parse(JSON.stringify(raw))), [
    { op: 'project', buildSoundScheme: 'custom' },
    { op: 'track.set', track: 1, soundRoute: 'base' },
    { op: 'note.set', track: 1, ids: [first.id, second.id], soundRoute: 'head' },
    { op: 'clip.split', track: 1, clip: 1, at: 2 },
    { op: 'track.copy', track: 1 },
    { op: 'note.copy', track: 1, ids: [first.id], shift: 20 },
  ]);
  const { project: saved } = validate(JSON.parse(serialize(edited)));
  assert.deepEqual(saved.futureProject, { a: 1 });
  assert.equal(saved.buildSoundScheme, 'custom');
  assert.equal(saved.tracks[1].soundRoute, 'base');
  assert.equal(saved.tracks[1].futureTrack, true);
  const [a, b, c] = saved.tracks[0].clips;
  assert.deepEqual(a.ns[0].futureNote, ['a']);
  assert.ok(b.ns.filter((n) => n.t < 6).every((n) => n.soundRoute === 'head' && n.futureNote[0] === 'a'));
  assert.ok((c ?? b).ns.some((n) => n.t === 20 && n.soundRoute === 'head'));
  const cleared = edit(edited, [
    { op: 'project', buildSoundScheme: null },
    { op: 'track.set', track: 1, soundRoute: null },
    { op: 'note.set', track: 1, ids: [first.id], soundRoute: null },
  ]);
  assert.equal(cleared.project.buildSoundScheme, undefined);
  assert.equal(cleared.project.tracks[0].soundRoute, undefined);
  assert.equal(cleared.project.tracks[0].clips[0].ns[0].soundRoute, undefined);
  assert.throws(() => edit(raw, [{ op: 'project', buildSoundScheme: 'unknown' }]), /未知播放方案/);
  assert.equal(raw.project.tracks[0].clips[0].ns[0].t, 0);
});
