import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { decode, pcm } from '../cli/audio.js';
import { recordedFilename, type RecordedPublicZone } from '../domain/recorded-public-sound.ts';
import { selectRecording, validRecordingLayer } from '../domain/recording-layers.ts';
import { p1Sounds } from '../domain/sample-recordings-p1.ts';
import { voices } from '../domain/catalog.js';

const { values } = parseArgs({ options: { out: { type: 'string' }, 'source-dir': { type: 'string' } } });
if (!values.out) throw Error('用法：node scripts/audit-p1-recordings.ts --out 新目录 [--source-dir 原音缓存目录]');
const output = resolve(values.out);
await mkdir(output);
const originals = join(output, 'originals');
await mkdir(originals);

const voice = voices.findIndex(({ id }) => id === 'harp');
const rootAudio = new Map<string, Awaited<ReturnType<typeof decode>>>();
const results: object[] = [];
const failures: string[] = [];
const roundSeconds = (value: number) => Math.round(value * 1000) / 1000;

async function original(key: string, zone: RecordedPublicZone, file: string) {
  if (values['source-dir']) {
    const cached = key === 'p1-music-box' ? 'box-' + file : key + '--' + file;
    return readFile(join(resolve(values['source-dir']), cached));
  }
  const response = await fetch(zone.source, {
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw Error('HTTP ' + response.status);
  return Buffer.from(await response.arrayBuffer());
}

function audioName(key: string, zone: RecordedPublicZone) {
  return key + '--' + recordedFilename(zone.source);
}

async function compare(name: string, entries: { key: string; zone: RecordedPublicZone }[]) {
  const stems = entries.map(({ key, zone }) => {
    const file = audioName(key, zone);
    const audio = rootAudio.get(file);
    if (!audio) throw Error('试听缺少已核验原音 ' + file);
    return { file, ...audio };
  });
  const rate = stems[0].sampleRate;
  // Preview groups contain only recordings captured at the same rate.
  assert.ok(stems.every((stem) => stem.sampleRate === rate), '试听录音采样率不同');
  const gap = Math.round(rate * 0.5);
  const data = new Float32Array(stems.reduce((n, stem) => n + stem.data.length + gap, 0));
  let offset = 0;
  const index = stems.map(({ file, data: samples }) => {
    data.set(samples, offset);
    const start = offset;
    offset += samples.length + gap;
    return { file, startSeconds: roundSeconds(start / rate), seconds: roundSeconds(samples.length / rate) };
  });
  await writeFile(join(output, name + '.wav'), pcm(data, rate));
  await writeFile(join(output, name + '.json'), JSON.stringify(index, null, 2) + '\n');
}

for (const { key, zones } of p1Sounds) {
  const sampleHashes = new Set<string>();
  const defaultRoot = zones[0].root;
  for (const zone of zones) {
    const file = recordedFilename(zone.source);
    try {
      assert.ok(validRecordingLayer(zone.layer));
      assert.equal(zone.layer.source, zone.source);
      assert.ok(!sampleHashes.has(zone.sha256), '同组存在重复录音');
      sampleHashes.add(zone.sha256);
      const raw = await original(key, zone, file);
      assert.equal(raw.length, zone.bytes);
      assert.ok(raw.length <= 4194304, '原档超过 4 MiB');
      assert.equal(createHash('sha256').update(raw).digest('hex'), zone.sha256);
      const mp3 =
        file.endsWith('.mp3') &&
        (raw.toString('ascii', 0, 3) === 'ID3' || (raw[0] === 0xff && (raw[1] & 0xe0) === 0xe0));
      assert.ok(mp3 || ['RIFF', 'fLaC'].includes(raw.toString('ascii', 0, 4)), '源文件格式不符');
      const audio = await decode(raw);
      const { sampleRate, data } = audio;
      assert.ok(data.length <= sampleRate * 15, '原档超过 15 秒');
      let peak = 0;
      let energy = 0;
      for (const sample of data) {
        peak = Math.max(peak, Math.abs(sample));
        energy += sample * sample;
      }
      assert.ok(Number.isFinite(energy) && peak > 0, '原档静音或非有效 PCM');
      const evidenceFile = audioName(key, zone);
      await writeFile(join(originals, evidenceFile), raw);
      if (zone.root === defaultRoot) rootAudio.set(evidenceFile, audio);
      results.push({
        key,
        file,
        root: zone.root,
        sha256: zone.sha256,
        bytes: raw.length,
        layer: zone.layer,
        sampleRate,
        seconds: roundSeconds(data.length / sampleRate),
        peak,
        rms: Math.sqrt(energy / data.length),
      });
    } catch (error) {
      failures.push(key + ' ' + file + ' ' + String(error));
    }
  }
  const entries = zones.map((zone) => ({ ...zone, id: 'harp' }));
  for (const entry of entries) {
    const { articulation, velocity } = entry.layer;
    const chosen = selectRecording(entries, voice, {
      pitch: entry.root,
      velocity: (velocity[0] + velocity[1]) / 2,
      articulation,
    });
    if (chosen.kind !== 'recording' || chosen.sample.sha256 !== entry.sha256 || chosen.shift !== 0)
      failures.push(key + ' 层未按来源零移调选中 ' + entry.source);
  }
  const missing = selectRecording(entries, voice, {
    pitch: defaultRoot,
    velocity: 0.5,
    articulation: 'unverified-articulation',
  });
  if (missing.kind !== 'missing') failures.push(key + ' 缺奏法未返回缺样');
  const layers = zones
    .filter((zone) => zone.root === defaultRoot)
    .sort((a, b) => a.layer.velocity[0] - b.layer.velocity[0]);
  try {
    await compare(key, layers.map((zone) => ({ key, zone })));
  } catch (error) {
    failures.push(key + ' 试听导出 ' + String(error));
  }
}

const flute = p1Sounds
  .filter(({ key }) => ['p1-flute-staccato', 'p1-flute-sustain', 'p1-flute-expressive'].includes(key))
  .sort((a, b) => Number(b.key.endsWith('staccato')) - Number(a.key.endsWith('staccato')));
try {
  await compare('p1-flute-72-articulations', flute.map(({ key, zones }) => ({ key, zone: zones[0] })));
} catch (error) {
  failures.push('长笛长短对照 ' + String(error));
}

const sources = p1Sounds.map(({ key, title, provider, homepage, license, revision, licenseUrl, gaps }) => ({
  key,
  title,
  provider,
  homepage,
  license,
  revision,
  licenseUrl,
  gaps,
}));
await writeFile(join(output, 'audit.json'), JSON.stringify({ sources, results, failures }, null, 2) + '\n');
for (const failure of failures) console.error(failure);
console.log('原档核验通过 ' + results.length + ' 条，问题 ' + failures.length + ' 项');
if (failures.length) process.exitCode = 1;
