import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { publicSounds, validateSamples } from '../domain/samples.ts';
import { recommendedPublicSound } from '../domain/sample-catalog.ts';
import { metaPianoEntry, metaPianoSounds } from '../domain/sample-recordings-meta.ts';
import { iowaArchiveEntry, iowaSounds } from '../domain/sample-recordings-iowa.ts';
import { recordingDurationLimit } from '../domain/recording-limits.ts';
import { audioFormat, isMonoVorbis } from '../domain/audio-format.ts';
import { decodeOggOpus } from '../domain/ogg-opus.ts';
import { selectRecording } from '../domain/recording-layers.ts';
import { voices } from '../domain/catalog.js';
import { decode, renderMix } from '../cli/audio.js';
import { encodeMono, makeSample } from '../native/samples.ts';

const opus = readFileSync(join(import.meta.dirname, 'audio-fixtures', 'tone.opus.fixture'));
const harp = voices.findIndex((v) => v.id === 'harp');

test('Meta Piano is the recommended piano: 88 real keys, four velocity layers, CC0', () => {
  const [meta] = metaPianoSounds;
  assert.equal(recommendedPublicSound.key, 'recorded-meta-piano');
  assert.equal(publicSounds.filter((item) => item.recommended).length, 1);
  assert.equal(meta.license, 'CC0 1.0');
  assert.match(meta.licenseUrl, /Meta-open-sound\/blob\/514c926efecdb3c7812bf00eedf8e5c8d61dd681\/.*\/LICENSE$/);
  assert.equal(meta.zones.length, 352);
  assert.equal(meta.zones.reduce((sum, zone) => sum + zone.bytes, 0), 48_209_079);
  const roots = [...new Set(meta.zones.map((zone) => zone.root))].sort((a, b) => a - b);
  assert.deepEqual(roots, Array.from({ length: 88 }, (_, i) => i + 21));
  assert.equal(new Set(meta.zones.map((zone) => zone.sha256)).size, 352);
  for (const zone of meta.zones) {
    assert.ok(zone.source.startsWith('https://raw.githubusercontent.com/facebookincubator/Meta-open-sound/' +
      '514c926efecdb3c7812bf00eedf8e5c8d61dd681/systems/instruments/meta-piano/ogg/INSPiano_Vel0'));
    assert.ok(zone.bytes < 4 * 1024 * 1024 && zone.recordedDurationMs < 20_000);
    assert.equal(metaPianoEntry(zone.sha256, zone.source), zone);
  }
  // Every key and velocity picks its own recording, never a neighbour shifted in pitch.
  const samples = meta.zones.map((zone) => ({ id: 'harp', root: zone.root, layer: zone.layer }));
  for (const pitch of roots)
    for (const [velocity, layer] of [[0.1, 1], [0.35, 2], [0.6, 3], [0.9, 4]] as const) {
      const pick = selectRecording(samples, harp, { pitch, velocity });
      assert.equal(pick.kind, 'recording');
      assert.equal(pick.shift, 0);
      assert.match(pick.sample.layer.source, new RegExp('_Vel0' + layer + '_'));
    }
  // The tonejs piano stays in the catalog as an option.
  assert.ok(publicSounds.some((item) => item.key === 'piano' && !item.recommended));
});

test('Iowa downloads straight from the college and keeps the statement in the credit', () => {
  const [iowa] = iowaSounds;
  assert.ok(!iowa.recommended);
  assert.ok(iowa.zones.every((zone) => new URL(zone.source).origin === 'https://theremin.music.uiowa.edu'));
  assert.match(iowa.license, /may be downloaded and used for any projects, without restrictions/);
  assert.match(iowa.license, /不在 RSNote 商业授权范围内/);
  // Projects from 1.9.12 named the GitHub and Hugging Face mirrors. They still open.
  const c4 = iowa.zones.find((zone) => zone.root === 60 && zone.layer.velocity[1] === 1);
  const mirror = 'https://raw.githubusercontent.com/daviddeborin/Piano-Sounds-High-Quality-/' +
    '7d1681616cf67efb7030bbc0b8d384b15359d25a/UNEDITED%20Sounds%20(aiff)/Piano.ff.C4.aiff';
  assert.equal(iowaArchiveEntry(c4.sha256, mirror)?.root, 60);
  assert.equal(iowaArchiveEntry(c4.sha256, c4.source), c4);
});

test('only exact catalog recordings get a longer duration limit', () => {
  const long = metaPianoSounds[0].zones.find((zone) => zone.recordedDurationMs > 15_000);
  assert.equal(recordingDurationLimit(long.sha256, long.source), 20_000);
  assert.equal(recordingDurationLimit(long.sha256, long.source + '?x'), 15_000);
  const iowa = iowaSounds[0].zones[0];
  assert.equal(recordingDurationLimit(iowa.sha256, iowa.source), 90_000);
});

test('Ogg Opus is told apart from Ogg Vorbis and decodes at 48 kHz', async () => {
  assert.equal(audioFormat(opus), 'opus');
  // libopus writes a pre-skip of 312 samples, so byte 39 is 1 just like a mono Vorbis header.
  assert.equal(opus[39], 1);
  assert.equal(isMonoVorbis(opus), false);
  const vorbis = await encodeMono(new Float32Array(4410).map((_, i) => Math.sin(i / 10) * 0.3), 44100);
  assert.equal(audioFormat(vorbis), 'vorbis');
  assert.equal(isMonoVorbis(vorbis), true);
  const { sampleRate, data } = await decode(opus);
  assert.equal(sampleRate, 48000);
  assert.equal(data.length, 7200);
  assert.ok(Math.max(...data.map(Math.abs)) > 0.05);
  const broken = Buffer.from(opus);
  broken.write('OpusHeax', 28, 'ascii');
  assert.equal(audioFormat(broken), undefined);
  await assert.rejects(decode(broken), /Opus/);
  await assert.rejects(decodeOggOpus(opus.subarray(0, 40)), /不完整/);
});

test('an Opus recording becomes a playable layer, a resource-pack Ogg and a WAV render', async () => {
  const source = 'https://example.invalid/tone.opus';
  const layer = { articulation: 'natural', velocity: [0, 1] as [number, number], source };
  const sample = await makeSample({ id: 'harp', root: 69, file: 'tone.opus', bytes: opus, layer });
  assert.equal(sample.recordedDurationMs, 150);
  assert.equal(Buffer.from(sample.original, 'base64').equals(opus), true);
  assert.equal(isMonoVorbis(Buffer.from(sample.ogg, 'base64')), true);
  validateSamples([sample], voices.map((v) => v.id));
  // The same Opus bytes named .ogg are accepted, a wrong extension is not.
  await makeSample({ id: 'harp', root: 69, file: 'tone.ogg', bytes: opus });
  await assert.rejects(makeSample({ id: 'harp', root: 69, file: 'tone.wav', bytes: opus }), /扩展名/);
  // A plain imported .opus note keeps its original and gets a mono Vorbis copy.
  const own = await makeSample({ id: 'harp', root: 69, file: 'tone.opus', bytes: opus });
  assert.equal(own.file, 'tone.opus');
  assert.equal(isMonoVorbis(Buffer.from(own.ogg, 'base64')), true);
  const project = {
    samples: [sample],
    cues: [],
    tracks: [{ clips: [{ a: 0, b: 10, ns: [] }] }],
  };
  const notes = [{ t: 0, i: harp, k: 69 - 54, a: 0.5, recording: { pitch: 69, velocity: 0.5 } }];
  const warnings = [];
  const { data, rate } = await renderMix(notes, project, {}, 0, 5, 'score', warnings);
  assert.equal(rate, 32000);
  const head = data.subarray(0, 4800);
  assert.ok(Math.max(...head.map(Math.abs)) > 0.02);
});
