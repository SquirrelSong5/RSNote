import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { decode, pcm } from '../cli/audio.js';
import { recordingTail, selectRecording, type RecordingLayer } from '../domain/recording-layers.ts';
import { blank, clip, note, splitGesture, triggers, uid } from '../domain/score.js';
import { validateSamples } from '../domain/samples.ts';
import { serialize } from '../native/storage.js';

test('strict recording selection separates natural release from short takes', () => {
  const layer = (
    articulation: string,
    velocity: [number, number],
    durationMs?: [number, number],
  ): RecordingLayer => ({ articulation, velocity, durationMs, source: 'Test recording' });
  const samples = [
    { id: 'harp', root: 60 },
    { id: 'harp', root: 60, layer: layer('natural', [0, 1]) },
    { id: 'harp', root: 60, layer: layer('natural', [0, 0.49], [100, 300]) },
    { id: 'harp', root: 60, layer: layer('natural', [0.5, 1], [100, 300]) },
    { id: 'harp', root: 60, layer: layer('staccato', [0, 1], [100, 300]) },
  ];
  const req = { pitch: 60, velocity: 0.5 };
  assert.equal(selectRecording(samples, 0, req).sample, samples[1]);
  assert.equal(
    selectRecording(samples, 0, { ...req, durationMs: 200, velocity: 0 }).sample,
    samples[2],
  );
  assert.equal(selectRecording(samples, 0, { ...req, durationMs: 200 }).sample, samples[3]);
  assert.equal(
    selectRecording(samples, 0, { ...req, durationMs: 200, articulation: 'staccato' }).sample,
    samples[4],
  );
  assert.equal(selectRecording(samples, 0, { ...req, articulation: 'legacy' }).sample, samples[0]);
  assert.match(selectRecording(samples, 0, { ...req, pitch: 61 }).diagnostic, /音高/);
  assert.match(selectRecording(samples, 0, { ...req, articulation: 'sustain' }).diagnostic, /没有「持续音」的录音/);
  assert.match(selectRecording(samples.slice(2, 3), 0, req).diagnostic, /力度/);
  // 没有这个时长的录音：用同音高、同力度、同奏法的自然尾音录音。
  const natural = selectRecording(samples, 0, { ...req, durationMs: 400 });
  assert.deepEqual([natural.kind, natural.sample, natural.shift], ['recording', samples[1], 0]);
  // 自然尾音也没有，或者只在别的力度、奏法里有，才算缺录音。
  assert.match(selectRecording(samples.slice(2), 0, { ...req, durationMs: 400 }).diagnostic, /没有长约 0\.4 秒的录音/);
  assert.equal(selectRecording(samples, 0, { ...req, durationMs: 400, articulation: 'staccato' }).kind, 'missing');
  const loudOnly = [{ id: 'harp', root: 60, layer: layer('natural', [0.6, 1]) }, samples[3]];
  assert.equal(selectRecording(loudOnly, 0, { ...req, durationMs: 400 }).kind, 'missing');
  // 只有自然尾音，写短了、写长了都不提示音尾不同。
  assert.equal(recordingTail({ ...req, durationMs: 400 }, 2600, samples[1].layer), undefined);
  assert.match(recordingTail({ ...req, durationMs: 200 }, 300, samples[3].layer)!, /录音长 0\.3 秒/);
  const n = { ...note(0, 0, 6), tail: { kind: 'repeat', ticks: 8, step: 2 } };
  assert.equal(splitGesture(clip(0, 10, [n]), 3, samples).ns.length, 0);
  assert.equal(splitGesture(clip(0, 10, [n]), 3).ns.length, 2);
});

test('CLI maps layers, persists notation, plays overlapping original tails and round trips originals', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'rsnote-recording-test-'));
  const main = join(import.meta.dirname, '../cli/main.js');
  const path = (filename: string) => join(cwd, filename);
  function cli(args: string[], fail = false) {
    const proc = spawnSync(process.execPath, [main, ...args, '--json'], {
      cwd,
      windowsHide: true,
      encoding: 'utf8',
      env: { ...process.env, RSNOTE_PROFILE: path('profile') },
    });
    assert.equal(proc.status, fail ? 1 : 0, proc.stderr || proc.error?.message);
    return JSON.parse(fail ? proc.stderr : proc.stdout);
  }
  const project = { ...blank(), revision: uid(), gameVersion: '26.1.2' };
  writeFileSync(path('before.rsn'), serialize({ format: 'RSNote-prototype-1', project }));
  const short = pcm(
    Float32Array.from({ length: 9600 }, () => 0.12),
    32000,
  );
  const long = pcm(
    Float32Array.from({ length: 83200 }, () => 0.24),
    32000,
  );
  writeFileSync(path('soft.wav'), short);
  writeFileSync(path('hard.wav'), long);
  const row = { id: 'harp', root: 60, license: 'Generated for tests' };
  writeFileSync(
    path('layers.json'),
    JSON.stringify([
      {
        ...row,
        file: 'soft.wav',
        layer: {
          articulation: 'staccato',
          velocity: [0, 0.49],
          durationMs: [200, 300],
          source: 'Synthetic soft short',
        },
      },
      {
        ...row,
        file: 'hard.wav',
        layer: {
          articulation: 'sustain',
          velocity: [0.5, 1],
          durationMs: [300, 800],
          source: 'Synthetic loud long',
        },
      },
    ]),
  );
  const mapped = cli([
    'samples',
    'map',
    'before.rsn',
    '--file',
    'layers.json',
    '--out',
    'layers.rsn',
  ]);
  assert.deepEqual(
    mapped.samples.map((s) => s.recordedDurationMs),
    [300, 2600],
  );
  const report = cli([
    'samples',
    'preview',
    'layers.rsn',
    '--voice',
    'harp',
    '--midi',
    '60',
    '--velocity',
    '0.1',
    '--articulation',
    'staccato',
    '--duration-ms',
    '200',
    '--out',
    'soft-preview.wav',
  ]);
  assert.equal(report.sample.sha256, mapped.samples[0].sha256);
  const missing = cli(
    ['samples', 'preview', 'layers.rsn', '--voice', 'harp', '--midi', '61', '--out', 'missing.wav'],
    true,
  );
  assert.match(JSON.stringify(missing), /没有这个音高的录音/);
  const ops = [
    { op: 'clip.add', track: 1, start: 0, end: 12 },
    {
      op: 'note.add',
      track: 1,
      t: 0,
      midi: 60,
      a: 0.2,
      articulation: 'staccato',
      tail: { kind: 'recording', ticks: 3 },
    },
    {
      op: 'note.add',
      track: 1,
      t: 1,
      midi: 60,
      a: 0.7,
      articulation: 'sustain',
      tail: { kind: 'recording', ticks: 4 },
    },
  ];
  writeFileSync(path('ops.json'), JSON.stringify(ops));
  cli(['edit', 'layers.rsn', '--ops', 'ops.json', '--out', 'score.rsn']);
  const { project: saved } = JSON.parse(readFileSync(path('score.rsn'), 'utf8'));
  assert.deepEqual(
    Array.from(triggers(saved, { recordings: true })).map((n) => [
      n.t,
      n.articulation,
      n.tail.ticks,
    ]),
    [
      [0, 'staccato', 3],
      [1, 'sustain', 4],
    ],
  );
  const exported = cli(['export', 'score.rsn', '--end', '2', '--out', 'overlap.wav']);
  assert.equal(exported.hits, 2);
  assert.match(exported.warnings[0], /录音长 2.6 秒，谱面写了 0.4 秒/);
  const { data } = await decode(readFileSync(path('overlap.wav')));
  const expected = (at: number, amplitude: number) =>
    assert.ok(Math.abs(data[at] - amplitude * 0.68) < 0.0002);
  expected(3199, 0.12);
  expected(3200, 0.36);
  expected(9599, 0.36);
  expected(9600, 0.24);
  expected(75000, 0.24);
  assert.equal(data.length, 86400);
  cli(['samples', 'pack', 'score.rsn', '--out', 'takes.zip']);
  const roundTrip = cli([
    'samples',
    'import',
    'before.rsn',
    '--file',
    'takes.zip',
    '--out',
    'restored.rsn',
  ]);
  assert.deepEqual(roundTrip.samples, mapped.samples);
  cli([
    'samples',
    'original',
    'score.rsn',
    '--voice',
    'harp',
    '--sample-key',
    mapped.samples[0].sampleKey,
    '--out',
    'original.wav',
  ]);
  assert.deepEqual(readFileSync(path('original.wav')), short);
  const padded = 'A'.repeat(4 * 1024 * 1024);
  const over = Array.from({ length: 9 }, (_, root) => ({
    ...saved.samples[0],
    root,
    original: padded,
  }));
  assert.throws(() => validateSamples(over, ['harp']), /超过 32 MiB/);
});
