// Run from app/. Downloads selected real layers, then compares and exports in a
// separate process where network access is rejected. No audio device is opened.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import mp3 from '@audio/decode-mp3';
import { unzipSync } from 'fflate';
import { decode } from '../cli/audio.js';
import { blank, clip, note, track, uid } from '../domain/score.js';
import { buildCircuit } from '../domain/circuit.ts';
import { keyFor } from '../domain/pitch.ts';
import { voices } from '../domain/catalog.js';
import { iowaArchiveEntry, iowaSounds } from '../domain/sample-recordings-iowa.ts';
import { validateSamples } from '../domain/samples.ts';
import { strumSounds } from '../domain/sample-recordings-strums.ts';
import { cacheSample } from '../native/sample-cache.ts';
import { writeCircuitPack } from '../native/circuit-pack.ts';
import { hash, serialize } from '../native/storage.js';

const [iowa] = iowaSounds;
const chordPage = 'https://freesound.org/people/eqavox/sounds/683953/';
const chordSource = 'https://cdn.freesound.org/previews/683/683953_6217756-hq.mp3';
const chordHash = 'b5a70221d37a3c9f9009ef7c14ddc33be98d230eb6a1b066d09d5a4a3dc239bd';
type Preview = { kind: string; shift: number; sample: { sha256: string } };
const chordParts = [
  { name: 'a-minor', root: 45, start: 0, end: 6.4 },
  { name: 'c-major', root: 48, start: 6.4, end: 13.75 },
  { name: 'e-minor-over-b', root: 52, start: 13.75, end: 20.3 },
  { name: 'g-major-over-b', root: 55, start: 20.3 },
];
const emSource = 'https://cdn.freesound.org/previews/566/566172_12505132-hq.mp3';
const emStrums = {
  page: 'https://freesound.org/people/jay_mar/sounds/566172/',
  source: emSource,
  sha256: 'fdfe20de42a3f3741ab61b362218a65a5089ff9d05c4a4c9659b8461c921be2e',
  file: 'jay-mar-source-hq.mp3',
  author: 'jay_mar · Em Guitar Chord Strum',
  parts: [
    { name: 'e-minor-light', root: 52, start: 29.55, end: 36.13, velocity: [0, 0.5] },
    { name: 'e-minor-strong', root: 52, start: 17, end: 26.5, velocity: [0.5, 1] },
  ],
};
const strumSets = [
  {
    page: chordPage,
    source: chordSource,
    sha256: chordHash,
    file: 'eqavox-source-hq.mp3',
    author: 'eqavox · Acoustic Guitar Chords',
    parts: chordParts.map((part) => ({ ...part, velocity: [0, 1] })),
  },
  emStrums,
];
const openStrum = strumSounds.find((sound) => sound.key === 'recorded-acoustic-open-strum')!;
const pianoKeys = [22, 24, 60, 106, 107, 108];
const dynamics = (pitch: number) =>
  pitch === 22
    ? [0.2, 0.85]
    : pitch === 60 || pitch === 106
      ? [0.2, 0.5, 0.85]
      : pitch === 107
        ? [0.5]
        : [0.85];
const layerFilter = (pitch: number) =>
  dynamics(pitch).length === 1 ? { velocity: dynamics(pitch)[0] } : {};

if (process.argv[2] !== '--offline') {
  const root = resolve('test-output');
  await mkdir(root, { recursive: true });
  const work = await mkdtemp(join(root, 'iowa-and-strums-'));
  console.log(work);
  const profile = join(work, 'profile');
  const archived = process.argv[2] === '--archive-dir' && process.argv[3];
  if (process.argv.length > 2 && !archived)
    throw Error('用法：node tests/extended-recordings-evidence.ts [--archive-dir 原档目录]');
  let fetches = 0;
  let localReads = 0;
  const online = globalThis.fetch;
  globalThis.fetch = async (...args: Parameters<typeof fetch>) => {
    const url = new URL(String(args[0]));
    if (archived && url.hostname === 'theremin.music.uiowa.edu') {
      const name = url.pathname.split('/').at(-1);
      assert.match(name, /^Piano\.(?:ff|mf|pp)\.[A-G]b?\d\.aiff$/);
      const original = await readFile(join(archived, name));
      localReads++;
      return new Response(new Uint8Array(original));
    }
    fetches++;
    return online(...args);
  };
  for (const midi of pianoKeys) {
    const result = await cacheSample(profile, {
      key: iowa.key,
      roots: String(midi),
      ...layerFilter(midi),
    });
    assert.equal(result.state, 'partial');
  }
  await cacheSample(profile, { key: 'recorded-acoustic-palm-muted-d', roots: '50' });
  await cacheSample(profile, { key: 'recorded-acoustic-c-strum', roots: '48' });
  await cacheSample(profile, { key: openStrum.key, roots: '40' });
  for (const { source, sha256, file } of strumSets) {
    const response = await fetch(source, { redirect: 'error' });
    assert.ok(response.ok);
    const raw = Buffer.from(await response.arrayBuffer());
    assert.equal(hash(raw), sha256);
    await writeFile(join(work, file), raw);
  }
  await writeFile(join(work, 'requests.txt'), String(fetches) + '\n');
  await writeFile(
    join(work, 'downloads.json'),
    JSON.stringify({ fetches, localReads }, null, 2) + '\n',
  );
  console.log(
    execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--offline', work], {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, RSNOTE_PROFILE: profile },
    }),
  );
} else {
  const work = process.argv[3];
  assert.equal(process.env.RSNOTE_PROFILE, join(work, 'profile'));
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    throw Error('Offline evidence process');
  };
  const { run } = await import('../cli/samples.ts');
  const empty = join(work, 'empty.rsn');
  const newScore = () => ({ ...blank(), gameVersion: '26.1.2', revision: uid() });
  await writeFile(empty, serialize({ format: 'RSNote-prototype-1', project: newScore() }));
  const pianoEvidence = [];
  await assert.rejects(
    run(['cache', '--public', iowa.key, '--roots', '21', '--public-velocity', '0.85']),
    /缺少实录/,
  );
  for (const pitch of pianoKeys) {
    const path = join(work, 'iowa-' + pitch + '.rsn');
    await run([
      'add',
      empty,
      '--voice',
      'harp',
      '--public',
      iowa.key,
      '--roots',
      String(pitch),
      ...('velocity' in layerFilter(pitch)
        ? ['--public-velocity', String(dynamics(pitch)[0])]
        : []),
      '--out',
      path,
    ]);
    const pack = join(work, 'iowa-' + pitch + '-recordings.zip');
    await run(['pack', path, '--out', pack]);
    const reopened = join(work, 'iowa-' + pitch + '-reopened.rsn');
    await run(['import', empty, '--file', pack, '--out', reopened]);
    const project = JSON.parse(await readFile(reopened, 'utf8')).project;
    for (const velocity of dynamics(pitch)) {
      const wav = join(work, 'iowa-' + pitch + '-' + velocity + '.wav');
      const result = (await run([
        'preview',
        reopened,
        '--voice',
        'harp',
        '--midi',
        String(pitch),
        '--velocity',
        String(velocity),
        '--out',
        wav,
      ])) as Preview;
      assert.equal(result.kind, 'recording');
      assert.equal(result.shift, 0);
      const sample = project.samples.find((sample) => sample.sha256 === result.sample.sha256);
      const source = iowa.zones.find((zone) => zone.sha256 === sample.sha256);
      assert.equal(source.root, pitch);
      assert.equal(hash(Buffer.from(sample.original, 'base64')), source.sha256);
      const audio = await decode(await readFile(wav));
      assert.ok(audio.data.length / audio.sampleRate >= sample.recordedDurationMs / 1000 - 0.001);
      assert.ok(audio.data.some((value) => Math.abs(value) > 0.001));
      pianoEvidence.push({
        pitch,
        velocity,
        ...result,
        recordedDurationMs: sample.recordedDurationMs,
      });
    }
    if (pitch === 106) {
      const corrected = project.samples.find((sample) => sample.layer.velocity[0] === 0.33);
      const filename = corrected.source.split('/').at(-1);
      const previousSource = iowa.zones
        .find((zone) => zone.source.includes('huggingface.co'))!
        .source.replace(/[^/]+$/, filename);
      assert.equal(iowaArchiveEntry(corrected.sha256, previousSource)?.root, 107);
      const oldSample = {
        ...corrected,
        root: 107,
        source: previousSource,
        layer: { ...corrected.layer, source: previousSource },
      };
      validateSamples([oldSample], ['harp']);
      const originalProject = join(work, 'iowa-legacy-b7.rsn');
      const previousPack = join(work, 'iowa-legacy-b7.zip');
      const importedLegacy = join(work, 'iowa-legacy-b7-reopened.rsn');
      await writeFile(
        originalProject,
        serialize({ format: 'RSNote-prototype-1', project: { ...project, samples: [oldSample] } }),
      );
      await run(['pack', originalProject, '--out', previousPack]);
      await run(['import', empty, '--file', previousPack, '--out', importedLegacy]);
      const {
        project: {
          samples: [restored],
        },
      } = JSON.parse(await readFile(importedLegacy, 'utf8'));
      assert.equal(restored.root, 107);
      assert.equal(restored.source, previousSource);
      assert.equal(restored.sha256, corrected.sha256);
    }
    if (pitch === 24) {
      const i = voices.findIndex((voice) => voice.id === 'harp');
      project.tracks = [
        { ...track('C1', i), clips: [clip(0, 20, [note(0, i, keyFor(24, i), 0.85)])] },
      ];
      const plan = buildCircuit(project, { range: 'heads', soundMode: 'recordings' });
      const zip = await writeCircuitPack(plan, project);
      const entries = unzipSync(zip);
      const oggs = Object.entries(entries).filter(([name]) => name.endsWith('.ogg'));
      assert.equal(oggs.length, 1);
      assert.deepEqual(oggs[0][1], new Uint8Array(Buffer.from(project.samples[0].ogg, 'base64')));
      const exported = await decode(Buffer.from(oggs[0][1]));
      const diff = Math.abs(
        (1000 * exported.data.length) / exported.sampleRate - project.samples[0].recordedDurationMs,
      );
      assert.ok(diff < 1);
      await writeFile(join(work, 'iowa-C1-structure-pack.zip'), zip);
    }
  }
  const downloads = join(work, 'strums-direct.rsn');
  const c = join(work, 'strum-c.rsn');
  const d = join(work, 'strum-d.rsn');
  await run([
    'add',
    empty,
    '--voice',
    'guitar',
    '--public',
    'recorded-acoustic-c-strum',
    '--roots',
    '48',
    '--out',
    c,
  ]);
  await run([
    'add',
    c,
    '--voice',
    'guitar',
    '--public',
    'recorded-acoustic-palm-muted-d',
    '--roots',
    '50',
    '--out',
    d,
  ]);
  await run([
    'add',
    d,
    '--voice',
    'guitar',
    '--public',
    openStrum.key,
    '--roots',
    '40',
    '--out',
    downloads,
  ]);
  const rows = [];
  for (const set of strumSets) {
    const original = await readFile(join(work, set.file));
    assert.equal(hash(original), set.sha256);
    const { channelData, sampleRate } = await mp3(new Uint8Array(original));
    assert.equal(channelData.length, 2);
    for (const { name, root, start, end, velocity } of set.parts) {
      const lo = Math.round(start * sampleRate);
      const hi = end === undefined ? channelData[0].length : Math.round(end * sampleRate);
      const encoded = Buffer.alloc(44 + (hi - lo) * 6);
      encoded.write('RIFF');
      encoded.writeUInt32LE(encoded.length - 8, 4);
      encoded.write('WAVEfmt ', 8);
      encoded.writeUInt32LE(16, 16);
      encoded.writeUInt16LE(1, 20);
      encoded.writeUInt16LE(2, 22);
      encoded.writeUInt32LE(sampleRate, 24);
      encoded.writeUInt32LE(sampleRate * 6, 28);
      encoded.writeUInt16LE(6, 32);
      encoded.writeUInt16LE(24, 34);
      encoded.write('data', 36);
      encoded.writeUInt32LE(encoded.length - 44, 40);
      for (let frame = lo, at = 44; frame < hi; frame++)
        for (const audio of channelData) {
          assert.ok(Math.abs(audio[frame]) < 1);
          encoded.writeIntLE(Math.round(audio[frame] * 8388607), at, 3);
          at += 3;
        }
      const file = name + '.wav';
      await writeFile(join(work, file), encoded);
      rows.push({
        id: 'guitar',
        root,
        file,
        name,
        license:
          set.author +
          ' · CC0 1.0 · ' +
          set.page +
          ' · Freesound HQ MP3 decoded to PCM and separated at quiet gaps',
        layer: {
          articulation: set === emStrums ? 'strum-em' : 'strum-eqavox-' + name,
          velocity,
          source: set.source + '#t=' + start + ',' + hi / sampleRate,
        },
      });
    }
  }
  const map = join(work, 'strums-map.json');
  await writeFile(map, JSON.stringify(rows, null, 2));
  const mapped = join(work, 'strums.rsn');
  await run(['map', downloads, '--file', map, '--out', mapped]);
  const pack = join(work, 'acoustic-strums-recordings.zip');
  await run(['pack', mapped, '--out', pack]);
  const local = join(work, 'strums-reopened.rsn');
  await run(['import', empty, '--file', pack, '--out', local]);
  const guitarEvidence = [];
  const archive = JSON.parse(await readFile(local, 'utf8')).project;
  const auditions: {
    pitch: number;
    articulation: string;
    velocity: number;
    name: string;
    sha256?: string;
  }[] = [
    { pitch: 48, articulation: 'strum-c-major', velocity: 0.5, name: 'c-major-catalog' },
    { pitch: 50, articulation: 'palm-muted-d-major', velocity: 0.5, name: 'palm-muted-d-major' },
    {
      pitch: 40,
      articulation: 'strum-all-strings',
      velocity: 0.5,
      name: 'all-strings',
      sha256: openStrum.zones[0].sha256,
    },
    ...(await Promise.all(
      rows.map(async (row) => ({
        pitch: row.root,
        articulation: row.layer.articulation,
        name: row.name,
        velocity: (row.layer.velocity[0] + row.layer.velocity[1]) / 2,
        sha256: hash(await readFile(join(work, row.file))),
      })),
    )),
  ];
  for (const { pitch, articulation, name, velocity, sha256 } of auditions) {
    const wav = join(work, 'audition-' + pitch + '-' + name + '.wav');
    const result = (await run([
      'preview',
      local,
      '--voice',
      'guitar',
      '--midi',
      String(pitch),
      '--articulation',
      articulation,
      '--velocity',
      String(velocity),
      '--out',
      wav,
    ])) as Preview;
    assert.equal(result.kind, 'recording');
    assert.equal(result.shift, 0);
    const sample = archive.samples.find((entry) => entry.sha256 === result.sample.sha256);
    assert.ok(sample);
    if (sha256) assert.equal(hash(Buffer.from(sample.original, 'base64')), sha256);
    const audio = await decode(await readFile(wav));
    assert.ok(audio.data.some((value) => Math.abs(value) > 0.001));
    guitarEvidence.push({ pitch, articulation, velocity, ...result });
  }
  assert.equal(requests, 0);
  await writeFile(
    join(work, 'verification.json'),
    JSON.stringify({ requests, pianoEvidence, guitarEvidence, strumSets }, null, 2),
  );
  console.log(
    pianoEvidence.length +
      ' piano takes and ' +
      guitarEvidence.length +
      ' chord takes reopened offline',
  );
}
