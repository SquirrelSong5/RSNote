// Real-recording timing comparison. Offline, silent, no window.
// Usage: node tests/note-timing-recordings.ts [originals directory]
// Default directory holds VSCO 2 CE flute takes cached by earlier P1 audits.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { decode, pcm } from '../cli/audio.js';
import { run } from '../cli/timing.ts';
import { buildCircuit, checkCircuit, writeStructures } from '../domain/circuit.ts';
import { blank, keyFor, uid } from '../domain/score.js';
import { validate } from '../domain/validate.js';
import { p1Sounds } from '../domain/sample-recordings-p1.ts';
import { inspectTiming, timingHandoff, type ReleaseMode } from '../domain/note-timing.ts';
import { makeSample } from '../native/samples.ts';
import { writeCircuitPack } from '../native/circuit-pack.ts';
import { serialize } from '../native/storage.js';
import { hash } from '../native/storage.js';

const dir = resolve(process.argv[2] ?? 'test-output/p1-recordings-26953955/originals');
mkdirSync('test-output', { recursive: true });
const out = mkdtempSync(resolve('test-output/timing-'));
const takes = [
  { set: 'p1-flute-staccato', file: 'LDFlute_stac_C4_v2_rr1.wav', window: [100, 600] as [number, number] },
  { set: 'p1-flute-sustain', file: 'LDFlute_susNV_C4_v1_1.wav', window: [700, 10000] as [number, number] },
];
const samples = [];
const credits = [];
for (const take of takes) {
  const sound = p1Sounds.find((s) => s.key === take.set);
  const zone = sound.zones.find((z) => z.source.endsWith('/' + take.file));
  const bytes = readFileSync(join(dir, take.set + '--' + take.file));
  assert.equal(hash(bytes), zone.sha256, 'pinned SHA-256 ' + take.file);
  samples.push(await makeSample({
    id: 'flute', root: zone.root, file: take.file, bytes, source: zone.source, license: sound.license,
    // Project-defined length windows over two independent real takes.
    layer: { articulation: 'natural', velocity: [0, 1], durationMs: take.window, source: zone.source },
  }));
  credits.push([sound.provider, sound.license, zone.source, zone.sha256].join(' · '));
}
const root = samples[0].root;
const n = (t: number, ticks: number) => ({ id: uid(), t, i: 2, k: 0, a: 0.6, tail: { kind: 'recording', ticks } });
// 150 BPM, one beat = 4 ticks. Onsets 0, 8, 12 on the beat grid, rest at 56–64.
const lead = [n(0, 2), n(8, 8), n(20, 12), n(40, 8), n(64, 2)];
const second = [n(40, 12), n(48, 4)];
const keyOf = (midi: number) => keyFor(midi, 2);
for (const x of [...lead, ...second]) x.k = keyOf(root);
const project = (release?: ReleaseMode, range: 'heads' | 'extended' = 'heads') => validate({
  format: 'RSNote-prototype-1',
  project: {
    ...blank(), revision: uid(), name: '原速时序对照', bpm: 150, gameVersion: '26.1.2', samples,
    buildRange: range, buildSoundMode: 'recordings', ...(release ? { buildRelease: release } : {}),
    tracks: [
      { name: '主奏', i: 2, mute: false, solo: false, clips: [{ id: uid(), a: 0, b: 80, ns: lead }] },
      { name: '同音', i: 2, mute: false, solo: false, clips: [{ id: uid(), a: 0, b: 80, ns: second }] },
    ],
  },
});
const evidence: Record<string, unknown> = { recordings: credits };
const db = (x: number) => (x > 0 ? Math.round(20 * Math.log10(x) * 10) / 10 : -Infinity);
const rms = (data: Float32Array, rate: number, from: number, to: number) => {
  let sum = 0, count = 0;
  for (let j = Math.floor(from * rate); j < Math.min(data.length, to * rate); j++, count++) sum += data[j] ** 2;
  return count ? Math.sqrt(sum / count) : 0;
};

const file = join(out, 'source.rsn');
writeFileSync(file, serialize(project()));
for (const release of ['natural', 'exact'] as const) {
  const wav = join(out, 'render-' + release + '.wav');
  const result = await run(['render', file, '--release', release, '--range', 'heads', '--out', wav]);
  const { data, sampleRate } = await decode(readFileSync(wav));
  // RMS of the rest at 5.6–6.4 s, relative to the loudest point of the same file.
  const peak = data.reduce((a, x) => Math.max(a, Math.abs(x)), 0);
  evidence['render-' + release] = {
    ...(result as object),
    restDb: db(rms(data, sampleRate, 5.6, 6.4) / peak),
  };
}

for (const range of ['heads', 'extended'] as const) {
  const q = project('exact', range).project;
  const plan = buildCircuit(q, { layout: 'straight' });
  assert.deepEqual(plan.issues.filter((i) => i.level === 'error'), []);
  assert.deepEqual(checkCircuit(plan), []);
  const { report } = inspectTiming(q);
  writeFileSync(join(out, range + '-timing.json'), JSON.stringify(timingHandoff(report, q), null, 2));
  const tiles = writeStructures(plan);
  tiles.forEach((tile, j) => writeFileSync(join(out, range + '-exact-' + j + '.nbt'), tile.bytes));
  const files = unzipSync(await writeCircuitPack(plan, q));
  const sounds = JSON.parse(Buffer.from(files['assets/' + (range === 'heads' ? 'rsnote' : 'minecraft') + '/sounds.json']).toString());
  // Read back every event file referenced by the plan and mix it at its onset.
  const rate = 32000;
  const mix = new Float32Array(rate * 18);
  const lengths = [];
  for (const e of plan.sounds.events) {
    const path = sounds[e.event].sounds[0].replace(/^rsnote:/, 'assets/rsnote/sounds/') + '.ogg';
    const { data, sampleRate } = await decode(Buffer.from(files[path]));
    lengths.push({ t: e.t, event: e.event.replace(/[0-9a-f]{64}/, '<sha>'), ms: Math.round((data.length / sampleRate) * 1000) });
    for (let j = 0; j * sampleRate < data.length * rate; j++) {
      const k = Math.floor((j * sampleRate) / rate);
      if (e.t * rate / 10 + j < mix.length) mix[e.t * rate / 10 + j] += data[k];
    }
  }
  writeFileSync(join(out, range + '-exact-readback.wav'), pcm(mix, rate));
  const peak = mix.reduce((a, x) => Math.max(a, Math.abs(x)), 0);
  evidence[range] = {
    summary: report.summary,
    issues: [...new Set(report.issues.map((i) => i.code))],
    lengths: lengths.sort((a, b) => a.t - b.t || a.ms - b.ms),
    restDb: db(rms(mix, rate, 5.6, 6.4) / peak),
  };
}
writeFileSync(join(out, 'evidence.json'), JSON.stringify(evidence, null, 2));
writeFileSync(join(out, 'CREDITS.txt'), credits.join('\n') + '\nTrimmed with a 25 ms linear release and mixed by RSNote. Original speed and gain.\n');
console.log(out);
console.log(JSON.stringify(evidence, null, 2));
