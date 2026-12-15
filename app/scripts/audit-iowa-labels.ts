import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { decodeAiff } from '../domain/aiff-pcm.ts';

const study = [
  ['ff', 'A0 B0 Bb0 C1 Db1 G7 Ab7 A7 Bb7 B7 C8'],
  ['mf', 'B0 C1 Db1 F7 Gb7 G7 Ab7 A7 Bb7 B7 C8'],
  ['pp', 'Bb0 B0 C1 Db1 D1 G7 Ab7 A7 Bb7 B7 C8'],
] as const;
const fileNames = study.flatMap(([dynamic, notes]) =>
  notes.split(' ').map((note) => `Piano.${dynamic}.${note}.aiff`),
);
const archive = 'https://theremin.music.uiowa.edu/sound%20files/MIS/Piano_Other/piano/';
const output = resolve('test-output');
await mkdir(output, { recursive: true });
const work = await mkdtemp(join(output, 'iowa-labels-'));
console.log(work);
const input = process.argv[2];
const digest = (buffer: Uint8Array) => createHash('sha256').update(buffer).digest('hex');
const pairs = [
  ['ff.A0', 'pp.Bb0'],
  ['ff.Bb0', 'ff.B0'],
  ['ff.Bb0', 'ff.C1'],
  ['pp.B0', 'pp.C1'],
];
const attackFrames = 22_050;
const lagFrames = 4410;
const pairNames = new Set(pairs.flat().map((label) => `Piano.${label}.aiff`));
const attacks = new Map<string, Float32Array[]>();

function attack(channel: Float32Array) {
  const peak = channel.reduce((best, value) => Math.max(best, Math.abs(value)), 0);
  const first = channel.findIndex((value) => Math.abs(value) > peak * 0.3);
  assert.ok(first >= lagFrames);
  return channel.slice(first - lagFrames, first + attackFrames + lagFrames);
}

function correlation(left: Float32Array, right: Float32Array) {
  let best = 0;
  for (let lag = -lagFrames; lag <= lagFrames; lag++) {
    let aa = 0,
      bb = 0,
      ab = 0;
    for (let i = lagFrames; i < lagFrames + attackFrames; i += 12) {
      const a = left[i],
        b = right[i + lag];
      aa += a * a;
      bb += b * b;
      ab += a * b;
    }
    best = Math.max(best, ab / Math.sqrt(aa * bb));
  }
  return +best.toFixed(4);
}

// Take the strongest tonal window in each band. A quiet hammer/pedal transient
// can precede the note, especially in the second session's top octave.
function spectrum(signal: Float32Array, offset: number, length: number, size: number) {
  const real = new Float64Array(size);
  const imag = new Float64Array(size);
  for (let i = 0, j = 0; i < size; i++) {
    if (i < length)
      real[j] = signal[offset + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / length));
    let bit = size >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
  }
  for (let span = 2; span <= size; span *= 2) {
    for (let i = 0; i < span / 2; i++) {
      const angle = (-2 * Math.PI * i) / span;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      for (let a = i; a < size; a += span) {
        const b = a + span / 2;
        const x = real[b] * cos - imag[b] * sin;
        const y = real[b] * sin + imag[b] * cos;
        real[b] = real[a] - x;
        imag[b] = imag[a] - y;
        real[a] += x;
        imag[a] += y;
      }
    }
  }
  return real.slice(0, size / 2).map((value, i) => Math.hypot(value, imag[i]));
}

function peaks(channel: Float32Array, sampleRate: number, bass: boolean) {
  const size = bass ? 131072 : 32768;
  const length = size / 2;
  const binHz = sampleRate / size;
  const low = Math.ceil((bass ? 25 : 2600) / binHz);
  const high = Math.floor((bass ? 550 : 4600) / binHz);
  const values = new Float64Array(high + 2);
  for (let offset = 0; offset + length <= channel.length; offset += length / 2) {
    const bins = spectrum(channel, offset, length, size);
    for (let i = low - 1; i <= high + 1; i++) values[i] = Math.max(values[i], bins[i]);
  }
  return Array.from({ length: high - low + 1 }, (_, i) => low + i)
    .filter((i) => values[i] > values[i - 1] && values[i] > values[i + 1])
    .sort((a, b) => values[b] - values[a])
    .slice(0, 16)
    .map((i) => {
      const [left, center, right] = [values[i - 1], values[i], values[i + 1]].map(Math.log);
      const hz = (i + (0.5 * (left - right)) / (left - 2 * center + right)) * binHz;
      return { hz: +hz.toFixed(2), magnitude: +values[i].toFixed(4) };
    });
}

const results = [];
for (const name of fileNames) {
  const source = archive + name;
  const file = input ? join(resolve(input), name) : join(work, name);
  if (!input) {
    const response = await fetch(source, { redirect: 'error', signal: AbortSignal.timeout(90000) });
    assert.ok(response.ok, `${response.status} ${source}`);
    await writeFile(file, Buffer.from(await response.arrayBuffer()));
  }
  const bytes = await readFile(file);
  const { channelData, sampleRate } = decodeAiff(bytes);
  assert.equal(sampleRate, 44100);
  assert.equal(channelData.length, 2);
  if (pairNames.has(name)) attacks.set(name, channelData.map(attack));
  const channels = channelData.map((channel) => ({
    pcmSha256: digest(Buffer.from(channel.buffer)),
    peaks: peaks(channel, sampleRate, /[01]\.aiff$/.test(name)),
  }));
  const row = {
    name,
    source,
    bytes: bytes.length,
    sha256: digest(bytes),
    frames: channelData[0].length,
    sampleRate,
    channels,
  };
  results.push(row);
}
await writeFile(join(work, 'iowa-labels.json'), JSON.stringify(results, null, 2) + '\n');
const correlations = pairs.map(([left, right]) => {
  const [channel] = attacks.get(`Piano.${left}.aiff`)!;
  const [a, b] = attacks.get(`Piano.${right}.aiff`)!;
  return {
    left,
    right,
    sameChannel: correlation(channel, a),
    swappedChannel: correlation(channel, b),
  };
});
await writeFile(join(work, 'iowa-correlation.json'), JSON.stringify(correlations, null, 2) + '\n');
