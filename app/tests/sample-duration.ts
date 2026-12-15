import { eventsFor } from '../domain/sound-plan.ts';
// Offline comparison. Pass a directory of pinned piano recordings (0-C4.ogg etc).
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';
import { decode, pcm } from '../cli/audio.js';
import { buildCircuit } from '../domain/circuit.ts';
import { blank, clip, track, note, keyFor } from '../domain/score.js';
import { publicSounds } from '../domain/samples.ts';
import { makeSample } from '../native/samples.ts';
import { writeCircuitPack } from '../native/circuit-pack.ts';

const dir = process.argv[2];
if (!dir) throw Error('需要隔离的钢琴 Ogg 目录');
mkdirSync('test-output', { recursive: true });
const out = mkdtempSync(resolve('test-output/duration-'));
console.log(out);
const item = publicSounds.find((s) => s.key === 'piano');
const samples = await Promise.all(
  item.zones
    .filter((z) => [48, 60, 63, 66, 72, 84].includes(z.root))
    .map(async (z) => {
      const file = z.source.split('/').at(-1);
      const bytes = readFileSync(join(dir, '0-' + file));
      const sample = await makeSample({
        id: 'harp',
        file,
        root: z.root,
        bytes,
        source: z.source,
        license: item.license,
      });
      assert.equal(sample.sha256, z.sha256);
      return sample;
    }),
);
const rate = 32000,
  tick = rate / 10;
const scores = {
  join: [
    [0, 60, 8],
    [8, 64, 4],
    [12, 67, 8],
    [26, 60, 8],
    [26, 64, 8],
    [26, 67, 8],
    [40, 72, 4],
  ],
  lengths: [
    [0, 60, 2],
    [8, 60, 8],
    [20, 60, 12],
    [32, 60, 4],
  ],
  octaves: [
    [0, 48, 8],
    [12, 60, 8],
    [24, 72, 8],
    [36, 84, 8],
  ],
};
const evidence = [];
for (const [name, score] of Object.entries(scores)) {
  const tracks = [
    {
      ...track('piano', 0),
      clips: [
        clip(
          0,
          56,
          score.map(([t, key, ticks]) => ({
            ...note(t, 0, keyFor(key)),
            tail: { kind: 'hold', ticks },
          })),
        ),
      ],
    },
  ];
  const versions = [];
  for (const mode of ['single', 'pulses', 'zones', 'heads', 'gate']) {
    const q = {
      ...blank(),
      name,
      gameVersion: '26.1.2',
      tracks,
      samples: mode === 'single' ? samples.filter((s) => s.root === 60) : samples,
    };
    const range = mode === 'heads' || mode === 'gate' ? 'heads' : 'extended';
    const plan = buildCircuit(q, { range, mode: mode === 'pulses' ? undefined : 'natural' });
    const files = unzipSync(await writeCircuitPack(plan, q));
    const hits = eventsFor(q, 0, 56, mode === 'pulses' ? 'full' : 'natural');
    assert.ok(Array.isArray(hits));
    const events = plan.sounds.events;
    const starts = events.map((e) => [e.t, e.midi]);
    for (const [t, key] of score) assert.ok(events.some((e) => e.t === t && e.midi === key));
    if (mode !== 'pulses') assert.equal(events.length, score.length);
    const mix = new Float32Array(56 * tick);
    const audio = new Map<string, Awaited<ReturnType<typeof decode>>>();
    for (const [index, e] of events.entries()) {
      assert.equal(e.t, hits[index].t);
      if (!audio.has(e.event))
        audio.set(
          e.event,
          await decode(Buffer.from(files['assets/rsnote/sounds/circuit/' + e.event + '.ogg'])),
        );
      const { data, sampleRate } = audio.get(e.event);
      const step = (sampleRate / rate) * (range === 'heads' ? 1 : 2 ** ((e.clicks - 12) / 12));
      const end =
        mode === 'gate' ? score.find(([t, k]) => t === e.t && k === e.midi)[2] * tick : mix.length;
      for (let j = 0; j < end && j * step < data.length - 1 && j + e.t * tick < mix.length; j++) {
        const x = j * step,
          k = Math.floor(x);
        const fade = Math.min(
          1,
          (end - j) / (rate * 0.025),
          (mix.length - j - e.t * tick) / (rate * 0.05),
        );
        mix[j + e.t * tick] += (data[k] + (data[k + 1] - data[k]) * (x - k)) * fade * hits[index].a;
      }
    }
    const rms = Math.sqrt(mix.reduce((a, x) => a + x * x, 0) / mix.length);
    const peak = mix.reduce((a, x) => Math.max(a, Math.abs(x)), 0);
    assert.ok(peak > 0);
    const file = name + '-' + mode + '.wav';
    versions.push({ file, mix, rms, peak });
    evidence.push({
      file,
      starts,
      mapping: JSON.parse(Buffer.from(files['circuit.json']).toString()).mapping,
    });
  }
  const level = Math.min(...versions.map((v) => (0.88 * v.rms) / v.peak));
  for (const v of versions)
    writeFileSync(
      join(out, v.file),
      pcm(
        v.mix.map((x) => (x * level) / v.rms),
        rate,
      ),
    );
  console.log(name, level);
}
writeFileSync(join(out, 'events.json'), JSON.stringify(evidence, null, 2));
writeFileSync(
  join(out, 'CREDITS.txt'),
  [
    item.license,
    item.homepage,
    ...samples.map((s) => s.source + ' ' + s.sha256),
    'Edited and mixed by RSNote.',
  ].join('\n'),
);
