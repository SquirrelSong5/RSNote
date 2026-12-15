// Generates audible WAV files without invoking playback or a window.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { cacheSample, sampleStatus } from '../native/sample-cache.ts';
import { hash, serialize } from '../native/storage.js';
import { publicSounds, type Sample } from '../domain/samples.ts';
import { selectRecording, recordingRequest } from '../domain/recording-layers.ts';
import { blank, clip, note, track, uid } from '../domain/score.js';
import { keyFor } from '../domain/pitch.ts';
import { voices } from '../domain/catalog.js';
import { decode, render } from '../cli/audio.js';
import { buildCircuit } from '../domain/circuit.ts';
import { writeCircuitPack } from '../native/circuit-pack.ts';

type Input = { key: string; roots?: string; articulation?: string };
type Hit = [
  tick: number,
  midi: number,
  velocity: number,
  articulation?: string,
  durationTicks?: number,
];
type Comparison = { name: string; sources: Input[]; hits: Hit[]; end: number };

const phrase: Hit[] = [
  [0, 60, 0.35],
  [9, 62, 0.35],
  [18, 64, 0.35],
  [27, 67, 0.35],
  [39, 65, 0.35],
  [50, 60, 0.35],
];
const comparisons: Comparison[] = [
  { name: '01-old-piano-phrase', sources: [{ key: 'piano' }], hits: phrase, end: 180 },
  {
    name: '02-osiris-phrase',
    sources: [{ key: 'recorded-osiris-grand', roots: '60-67', articulation: 'natural' }],
    hits: phrase,
    end: 200,
  },
  {
    name: '03-osiris-E4',
    sources: [{ key: 'recorded-osiris-grand', roots: '64' }],
    end: 600,
    hits: [
      [0, 64, 0.25],
      [150, 64, 0.75],
      [300, 64, 0.25, 'pedal-down'],
      [450, 64, 0.75, 'pedal-down'],
    ],
  },
  {
    name: '04-bass-C3',
    sources: [{ key: 'recorded-electric-bass', roots: '48' }],
    end: 240,
    hits: [
      [0, 48, 0.15],
      [60, 48, 0.85],
      [120, 48, 0.65, 'pick'],
      [180, 48, 0.65, 'staccato', 3],
    ],
  },
  {
    name: '05-pianet-T',
    sources: [{ key: 'recorded-pianet-t', roots: '61' }],
    end: 260,
    hits: [
      [0, 61, 0.25],
      [140, 61, 0.75],
    ],
  },
  {
    name: '06-CP80',
    sources: [{ key: 'recorded-cp80', roots: '60' }],
    end: 260,
    hits: [
      [0, 60, 0.35],
      [140, 60, 0.9],
    ],
  },
  {
    name: '07-wurlitzer',
    sources: [{ key: 'recorded-wurlitzer', roots: '61' }],
    end: 160,
    hits: [
      [0, 61, 0.15],
      [80, 61, 0.9],
    ],
  },
  {
    name: '08-drums',
    sources: [
      { key: 'recorded-acoustic-drums', roots: '36-46' },
      { key: 'recorded-acoustic-toms', roots: '45-50' },
    ],
    end: 55,
    hits: [
      [0, 36, 0.85],
      [4, 42, 0.35],
      [8, 38, 0.85],
      [12, 42, 0.62],
      [16, 36, 0.35],
      [20, 46, 0.85],
      [25, 45, 0.4],
      [30, 50, 0.85],
    ],
  },
  {
    name: '09-acoustic-guitars',
    sources: [
      { key: 'recorded-steel-guitar', roots: '64' },
      { key: 'recorded-acoustic-c-strum', roots: '48' },
    ],
    end: 130,
    hits: [
      [0, 64, 0.5],
      [70, 48, 0.5, 'strum-c-major'],
    ],
  },
  {
    name: '10-salamander-Fsharp4',
    sources: [{ key: 'recorded-salamander-grand', roots: '66' }],
    end: 450,
    hits: [
      [0, 66, 0.2],
      [150, 66, 0.5],
      [300, 66, 0.8],
    ],
  },
  {
    name: '11-steinway-Gflat5',
    sources: [{ key: 'recorded-steinway-b', roots: '78' }],
    end: 330,
    hits: [
      [0, 78, 0.85],
      [160, 78, 0.85, 'pedal-down'],
    ],
  },
];

const mode = process.argv[2];
if (mode !== '--offline') {
  const evidenceRoot = resolve('test-output');
  await mkdir(evidenceRoot, { recursive: true });
  const out = await mkdtemp(join(evidenceRoot, 'public-recordings-'));
  console.log(out);
  const profile = join(out, 'profile');
  let requests = 0;
  const fetchOnline = globalThis.fetch;
  globalThis.fetch = async (...args: Parameters<typeof fetch>) => {
    requests++;
    return fetchOnline(...args);
  };
  for (const entry of comparisons)
    for (const selection of entry.sources) await cacheSample(profile, selection);
  await writeFile(join(out, 'fetch-count.txt'), String(requests) + '\n');
  const statuses = await sampleStatus(profile);
  assert.equal(statuses.piano.state, 'ready');
  assert.equal(statuses['recorded-osiris-grand'].state, 'partial');
  const node = fileURLToPath(import.meta.url);
  console.log(
    execFileSync(process.execPath, [node, '--offline', out], {
      env: { ...process.env, RSNOTE_PROFILE: profile },
      windowsHide: true,
      encoding: 'utf8',
    }),
  );
} else {
  const out = process.argv[3];
  assert.equal(process.env.RSNOTE_PROFILE, join(out, 'profile'));
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    throw Error('Offline comparison');
  };
  const { run } = await import('../cli/samples.ts');
  const i = voices.findIndex((voice) => voice.id === 'harp');
  const reports = [];
  let structurePack;
  for (const { name, hits, sources, end } of comparisons) {
    const notes = hits.map(([tick, midi, velocity, articulation, durationTicks]) => ({
      ...note(tick, i, keyFor(midi, i), velocity),
      ...(articulation ? { articulation } : {}),
      ...(durationTicks ? { tail: { kind: 'recording', ticks: durationTicks } } : {}),
    }));
    const project = {
      ...blank(),
      name,
      revision: uid(),
      gameVersion: '26.1.2',
      tracks: [{ ...track('试听', i), clips: [clip(0, end, notes)] }],
    };
    let path = join(out, name + '-score.rsn');
    await writeFile(path, serialize({ format: 'RSNote-prototype-1', project }));
    for (const [n, { key, roots, articulation }] of sources.entries()) {
      const file = join(out, name + (n + 1 === sources.length ? '' : '-part-' + n) + '.rsn');
      await run([
        'add',
        path,
        '--voice',
        'harp',
        '--public',
        key,
        ...(roots ? ['--roots', roots] : []),
        ...(articulation ? ['--public-articulation', articulation] : []),
        '--out',
        file,
      ]);
      path = file;
    }
    const reopened = JSON.parse(await readFile(path, 'utf8')).project;
    const bank: Sample[] = reopened.samples;
    const matches = notes.map((n) => {
      const { sample, shift, kind } = selectRecording(bank, i, recordingRequest(n));
      assert.ok(sample, name);
      if (sources[0].key !== 'piano') {
        assert.equal(kind, 'recording');
        assert.equal(shift, 0);
        const listed = publicSounds
          .flatMap((item) => item.zones ?? [])
          .find((z) => z.source === sample.source);
        assert.equal(hash(Buffer.from(sample.original, 'base64')), listed?.sha256);
        assert.ok(sample.recordedDurationMs > 0);
      }
      return {
        midi: recordingRequest(n).pitch,
        t: n.t,
        a: n.a,
        shift,
        source: sample.source,
        articulation: n.articulation ?? 'natural',
        recordedDurationMs: sample.recordedDurationMs,
        sha256: sample.sha256,
      };
    });
    const wav = await render(notes, reopened, {}, 0, end);
    const { data, sampleRate } = await decode(wav);
    assert.ok(data.some((v) => Math.abs(v) > 0.001) && data.every(Number.isFinite), name);
    const wavName = name + '.wav';
    await writeFile(join(out, wavName), wav);
    reports.push({
      name: wavName,
      seconds: data.length / sampleRate,
      samples: bank.length,
      matches,
    });
    if (name === '03-osiris-E4') {
      assert.equal(new Set(matches.map((match) => match.sha256)).size, 4);
      const first = notes[0];
      const onlyFirst = { ...reopened, tracks: [{ ...track('只导出实用录音', i), clips: [clip(0, 20, [first])] }] };
      const plan = buildCircuit(onlyFirst, { range: 'heads', soundMode: 'recordings' });
      const archive = await writeCircuitPack(plan, onlyFirst);
      const files = unzipSync(archive);
      const { mapping } = JSON.parse(Buffer.from(files['circuit.json']).toString('utf8'));
      assert.equal(mapping.length, 1);
      assert.equal(mapping[0].sourceHash, matches[0].sha256);
      assert.equal(mapping[0].shift, 0);
      assert.equal(Object.keys(files).filter((file) => file.endsWith('.ogg')).length, 1);
      const packName = '12-osiris-selected-pack.zip';
      await writeFile(join(out, packName), archive);
      structurePack = { name: packName, available: bank.length, exported: mapping };
      await assert.rejects(
        run([
          'preview',
          path,
          '--voice',
          'harp',
          '--midi',
          '63',
          '--out',
          join(out, 'missing.wav'),
        ]),
        /缺实录层/,
      );
    }
  }
  assert.equal(requests, 0);
  await writeFile(
    join(out, 'comparisons.json'),
    JSON.stringify({ requests, reports, structurePack }, null, 2) + '\n',
  );
  console.log(
    reports.map(({ name, matches }) => name + ' ' + matches.length + ' 次录音').join('\n'),
  );
}
