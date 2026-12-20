import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { buildCircuit, checkCircuit, writeStructures } from '../domain/circuit.ts';
import { decode, pcm } from '../cli/audio.js';
import { spatial } from '../cli/build-audio.ts';
import { makeSample } from '../native/samples.ts';
import { writeCircuitPack } from '../native/circuit-pack.ts';
import { serialize } from '../native/storage.js';
import { validate } from '../domain/validate.js';
import { planManifest } from '../ui/engineering-data.ts';
import { run as timing } from '../cli/timing.ts';
import { blank } from '../domain/score.js';
import {
  inspectTiming,
  releaseGain,
  releaseVariant,
  timingHandoff,
  type ReleaseMode,
} from '../domain/note-timing.ts';

// Synthetic decaying tones stand in for three independent takes of one key:
// a free natural take, a long take for 600–1400 ms and a short take for 100–500 ms.
const rate = 44100;
const hz = 261.6256;
async function take(name: string, ms: number, durationMs?: [number, number]) {
  const length = (rate * ms) / 1000;
  const signal = Float32Array.from({ length }, (_, k) =>
    0.5 * Math.sin((2 * Math.PI * hz * k) / rate) * Math.exp(-k / length) * Math.min(1, k / 64, (length - k) / 64),
  );
  return makeSample({
    id: 'harp', root: 60, file: name + '.wav', bytes: pcm(signal, rate),
    layer: { articulation: 'natural', velocity: [0, 1], ...(durationMs ? { durationMs } : {}), source: '合成测试信号' },
  });
}
const held = (id: string, t: number, ticks?: number) => ({
  id, t, i: 0, k: 6, a: 0.6, ...(ticks ? { tail: { kind: 'recording', ticks } } : {}),
});
// 0 natural, 8 and 12 ticks, same key with different lengths, overlap, a rest and a chord.
const score = [
  held('a', 0),
  held('b', 8, 8),
  held('c', 12, 3),
  held('d', 20, 12),
  held('e', 40, 8),
  held('ab', 60, 2),
];
const chordNote = held('f', 40, 12);
let samples: Awaited<ReturnType<typeof take>>[];
const project = (release?: ReleaseMode, range: 'heads' | 'extended' = 'heads') => ({
  ...blank(),
  name: '时序', gameVersion: '26.1.2', revision: 'a1', samples,
  buildRange: range, buildSoundMode: 'recordings' as const,
  ...(release ? { buildRelease: release } : {}),
  tracks: [
    { name: '甲', i: 0, mute: false, solo: false, clips: [{ id: 'c1', a: 0, b: 80, ns: structuredClone(score) }] },
    { name: '乙', i: 0, mute: false, solo: false, clips: [{ id: 'c2', a: 0, b: 80, ns: [structuredClone(chordNote)] }] },
  ],
});
test.before(async () => {
  samples = await Promise.all([take('free', 1500), take('long', 1000, [600, 1400]), take('short', 300, [100, 500])]);
});

// The CLI returns help text or a JSON result; the test reads the JSON fields.
const run = (args: string[]) => timing(args) as Promise<any>;

test('release gain is unit gain, then a linear 25 ms release that never extends the take', () => {
  assert.equal(releaseGain(0, 1000, 800), 1);
  assert.equal(releaseGain(775, 1000, 800), 1);
  assert.equal(releaseGain(790, 1000, 800), 0.4);
  assert.equal(releaseGain(800, 1000, 800), 0);
  const data = Float32Array.from({ length: 500 }, () => 0.5);
  assert.equal(releaseVariant(data, 1000, 800).length, 500);
  const cut = releaseVariant(data, 1000, 200);
  assert.equal(cut.length, 200);
  assert.equal(cut[100], 0.5);
});

test('natural timing keeps original tails and reports overflow, gaps and same-key overlaps', () => {
  const { plan, report } = inspectTiming(project());
  assert.deepEqual(plan.issues.filter((i) => i.level === 'error'), []);
  const by = Object.fromEntries(report.notes.map((n) => [n.noteId, n]));
  assert.deepEqual(report.notes.map((n) => n.t).sort((x, y) => x - y), [0, 8, 12, 20, 40, 40, 60]);
  assert.equal(by.a.writtenMs, undefined);
  assert.equal(by.a.soundingMs, 1500);
  assert.equal(by.a.recording.window, undefined);
  assert.deepEqual([by.b.writtenMs, by.b.recording.recordedMs, by.b.overflowMs], [800, 1000, 200]);
  assert.deepEqual(by.b.recording.window, [600, 1400]);
  assert.deepEqual([by.c.recording.recordedMs, by.c.overflowMs, by.c.gapMs], [300, 0, 0]);
  assert.deepEqual([by.d.writtenMs, by.d.gapMs], [1200, 200]);
  assert.deepEqual([by.ab.writtenMs, by.ab.overflowMs], [200, 100]);
  assert.ok(report.notes.every((n) => n.release === 'natural' && !n.event.includes('.release.')));
  assert.ok(by.c.sameKey.includes('a') && by.c.sameKey.includes('b'));
  assert.ok(by.e.sameKey.includes('f'));
  assert.deepEqual(by.ab.sameKey, []);
  const codes = (code: string) => report.issues.filter((i) => i.code === code).map((i) => i.noteId).sort();
  assert.deepEqual(codes('timing-overflow'), ['ab', 'b', 'e']);
  assert.deepEqual(codes('timing-short'), ['d', 'f']);
  assert.equal(report.summary.peakVoices, 3);
  // Natural handoff: stopping the shared long event at e's end would also stop f.
  const data = timingHandoff(report, { name: '时序', gameVersion: '26.1.2' });
  const e = data.notes.find((n) => n.noteId === 'e');
  assert.equal(e.releaseGameTick, 96);
  assert.equal(e.stop.safe, false);
  assert.deepEqual(e.stop.wouldAlsoStop, ['f']);
  assert.match(e.stop.command, /^stopsound @a record rsnote:note\.harp\.recording\.[0-9a-f]{64}$/);
  assert.equal(data.notes.find((n) => n.noteId === 'b').stop.safe, true);
  assert.equal(data.notes.find((n) => n.noteId === 'd').stop, null);
});

test('exact release gives heads independent release events, read back from NBT and pack', async () => {
  const q = project('exact');
  const plan = buildCircuit(q, { layout: 'straight' });
  assert.deepEqual(plan.issues.filter((i) => i.level === 'error'), []);
  assert.deepEqual(checkCircuit(plan), []);
  assert.ok(!plan.issues.some((i) => i.code === 'recording-tail' && ['ab', 'b', 'e'].includes(i.noteId)));
  assert.ok(plan.issues.some((i) => i.code === 'recording-tail' && i.noteId === 'd'));
  const events = Object.fromEntries(plan.sounds.events.map((e) => [e.noteId, e]));
  for (const id of ['b', 'e']) assert.match(events[id].event, /\.release\.800$/);
  assert.match(events.ab.event, /\.release\.200$/);
  assert.equal(events.b.event, events.e.event);
  assert.notEqual(events.e.event, events.f.event);
  for (const id of ['a', 'c', 'd', 'f']) assert.ok(!events[id].event.includes('.release.'));
  assert.deepEqual(events.b.release, { ms: 800, fadeMs: 25 });

  const [tile] = writeStructures(plan);
  const root = parse(tile.bytes);
  const files = unzipSync(await writeCircuitPack(plan, q));
  const sounds = JSON.parse(Buffer.from(files['assets/rsnote/sounds.json']).toString());
  const { mapping } = JSON.parse(Buffer.from(files['circuit.json']).toString());
  assert.equal(mapping.filter((m: { release?: unknown }) => m.release).length, 2);
  const blocks = (id: string) => root.blocks.filter((b) => root.palette[b.state].Name === 'minecraft:' + id);
  const delays = blocks('repeater');
  const hits = [];
  const out = process.env.RSNOTE_TIMING_PROOF === '1' && mkdtempSync(join(tmpdir(), 'rsnote-timing-'));
  const mix = new Float32Array(rate * 8);
  for (const b of blocks('note_block')) {
    const [x, y, z] = b.pos;
    const head = root.blocks.find((n) => n.pos.join() === [x, y + 1, z].join());
    const key = head.nbt.note_block_sound.slice('rsnote:'.length);
    const path = sounds[key].sounds[0].replace('rsnote:', 'assets/rsnote/sounds/') + '.ogg';
    const { data, sampleRate } = await decode(Buffer.from(files[path]));
    const t = delays.filter((r) => r.pos[0] < x)
      .reduce((sum, r) => sum + Number(root.palette[r.state].Properties.delay), -1);
    hits.push({ t, ms: Math.round((data.length / sampleRate) * 1000), hz: pitch(data, sampleRate) });
    for (let j = 0; j < data.length && (t * rate) / 10 + j < mix.length; j++)
      mix[(t * rate) / 10 + Math.floor((j * rate) / sampleRate)] += data[j];
  }
  hits.sort((p, q2) => p.t - q2.t || p.ms - q2.ms);
  assert.deepEqual(hits.map((h) => h.t), [0, 8, 12, 20, 40, 40, 60]);
  assert.deepEqual(hits.map((h) => Math.round(h.ms / 10) * 10), [1500, 800, 300, 1000, 800, 1000, 200]);
  // Original speed: every take keeps C4, including the released copies.
  for (const h of hits) assert.ok(Math.abs(h.hz - hz) < 3, String(h.hz));
  if (out) {
    writeFileSync(join(out, 'heads-exact.wav'), pcm(mix, rate));
    writeFileSync(join(out, 'heads-exact.nbt'), tile.bytes);
    console.log(out);
  }

  const preview = planManifest(plan, q, { range: 'heads' });
  const profile = mkdtempSync(join(tmpdir(), 'rsnote-timing-spatial-'));
  try {
    const result = await spatial(preview, profile, preview.start, 64, q);
    assert.ok(!result.recordingTails.some((r) => ['ab', 'b', 'e'].includes(r.noteId)));
    assert.ok(result.recordingTails.some((r) => r.noteId === 'd'));
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});

test('exact release on shared base events stays natural and says why', () => {
  const plan = buildCircuit(project('exact', 'extended'));
  assert.deepEqual(plan.issues.filter((i) => i.level === 'error'), []);
  assert.ok(plan.sounds.events.every((e) => !e.release && !e.event.includes('.release.')));
  const base = plan.issues.filter((i) => i.code === 'timing-base').map((i) => i.noteId).sort();
  assert.deepEqual(base, ['ab', 'b', 'e']);
  const { report } = inspectTiming(project('exact', 'extended'));
  assert.equal(report.summary.unreleasable, 3);
  assert.equal(report.summary.variant, 0);
});

test('timing CLI inspects, configures, hands off and renders original-speed comparisons', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-timing-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'song.rsn');
  writeFileSync(file, serialize(validate({ format: 'RSNote-prototype-1', project: project() })));
  const inspect = await run(['inspect', file, '--release', 'exact', '--notes']);
  assert.deepEqual([inspect.release, inspect.summary.variant, inspect.summary.gap], ['exact', 3, 2]);
  assert.equal(inspect.notes.length, 7);
  const one = await run(['inspect', file, '--track', '2']);
  assert.equal(one.summary.notes, 1);
  const window = await run(['inspect', file, '--start', '40', '--end', '60']);
  assert.equal(window.summary.notes, 2);

  const dry = await run(['configure', file, '--release', 'exact', '--dry-run', '--revision', 'a1']);
  assert.equal(dry.dryRun, true);
  const exact = join(dir, 'exact.rsn');
  const configured = await run(['configure', file, '--release', 'exact', '--out', exact]);
  assert.equal(configured.summary.variant, 3);
  const doc = JSON.parse(readFileSync(exact, 'utf8'));
  assert.equal(doc.project.buildRelease, 'exact');
  assert.notEqual(doc.project.revision, 'a1');
  const natural = join(dir, 'natural.rsn');
  await run(['configure', exact, '--release', 'natural', '--out', natural]);
  assert.equal(JSON.parse(readFileSync(natural, 'utf8')).project.buildRelease, undefined);

  const handoff = await run(['handoff', exact, '--out', join(dir, 'timing.json')]);
  const data = JSON.parse(readFileSync(join(dir, 'timing.json'), 'utf8'));
  assert.equal(handoff.format, 'RSNote-timing-1');
  assert.equal(data.notes.filter((n: { release: string }) => n.release === 'variant').length, 3);
  assert.ok(data.notes.filter((n: { release: string }) => n.release === 'variant').every((n: { stop: unknown }) => n.stop === null));

  const lengths = [];
  for (const release of ['natural', 'exact']) {
    const wav = join(dir, release + '.wav');
    const result = await run(['render', file, '--release', release, '--start', '60', '--out', wav]);
    assert.equal(result.recordings, 1);
    const { data: audio, sampleRate } = await decode(readFileSync(wav));
    lengths.push(Math.round((audio.length / sampleRate) * 1000));
  }
  assert.deepEqual(lengths, [300, 200]);

  const fail = async (args: string[], pattern: RegExp) => assert.rejects(run(args), pattern);
  await fail(['stretch', file], /未知 timing 子命令/);
  await fail(['inspect', file, '--release', 'gate'], /--release/);
  await fail(['inspect', file, '--range', 'nowhere'], /--range/);
  await fail(['inspect', file, '--out', 'x.json'], /不支持 --out/);
  await fail(['inspect', file, '--start', '9', '--end', '9'], /--end/);
  await fail(['inspect', file, '--track', '3'], /--track/);
  await fail(['configure', file, '--release', 'exact'], /--out 或 --dry-run/);
  await fail(['configure', file, '--release', 'exact', '--revision', 'old', '--dry-run'], /版本已变化/);
  await fail(['handoff', exact, '--out', join(dir, 'timing.json')], /已存在/);
  await fail(['render', file, '--start', '70', '--out', join(dir, 'none.wav')], /没有|触发/);
  await fail(['inspect', file, '--range', 'vanilla'], /只用游戏原声/);
  assert.equal(existsSync(join(dir, 'none.wav')), false);
  assert.match(await run(['--help']), /rsnote timing render/);
});

function pitch(data: Float32Array, sampleRate: number) {
  const end = Math.min(data.length, Math.round(sampleRate * 0.15));
  const at: number[] = [];
  for (let j = 1; j < end; j++)
    if (data[j - 1] < 0 && data[j] >= 0) at.push(j - 1 + data[j - 1] / (data[j - 1] - data[j]));
  return ((at.length - 1) * sampleRate) / (at.at(-1) - at[0]);
}

type State = { Name: string; Properties?: Record<string, string> };
type Structure = {
  palette: State[];
  blocks: { pos: number[]; state: number; nbt?: { note_block_sound: string } }[];
};
function parse(bytes: Uint8Array): Structure {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  const byte = () => view.getUint8(p++);
  const int = () => view.getInt32((p += 4) - 4);
  const long = () => view.getBigUint64((p += 8) - 8);
  const utf = () => {
    const length = view.getUint16(p);
    p += 2;
    const text = Buffer.from(bytes.subarray(p, p + length)).toString('utf8');
    p += length;
    return text;
  };
  const read = (type: number): unknown => {
    if (type === 3) return int();
    if (type === 4) return long();
    if (type === 8) return utf();
    if (type === 9) {
      const item = byte();
      return Array.from({ length: int() }, () => read(item));
    }
    if (type === 10) {
      const obj: Record<string, unknown> = {};
      for (let tag = byte(); tag; tag = byte()) obj[utf()] = read(tag);
      return obj;
    }
    if (type === 12) return Array.from({ length: int() }, long);
    throw Error('Unexpected NBT tag ' + type);
  };
  assert.equal(byte(), 10);
  utf();
  return read(10) as Structure;
}
