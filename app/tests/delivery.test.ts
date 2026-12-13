import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { unzipSync } from 'fflate';
import { sampleProject } from '../domain/sample.js';
import { adaptScore } from '../domain/adapt.ts';
import { serialize } from '../native/storage.js';
import { run as optimize } from '../cli/optimize.ts';
import { run as build } from '../cli/build.ts';
import { run as stems } from '../cli/stems.ts';
import { run as adapt } from '../cli/adapt.ts';
import { pcm } from '../cli/audio.js';

test('预算后的工程默认沿用折返宽度，交付包可直接取出投影与原版结构', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rsnote-publish-'));
  const project = {
    ...sampleProject(),
    gameVersion: '26.1.2',
    revision: crypto.randomUUID(),
    stage: [{ t: 60, level: 5, kind: 'pulse' }],
  };
  const path = join(dir, 'demo.rsn'),
    adjusted = join(dir, 'adjusted.rsn'),
    out = join(dir, 'deliver.zip');
  await writeFile(path, serialize({ format: 'RSNote-prototype-1', project }));
  const report = await optimize([
    '' + path,
    '--blocks',
    '600',
    '--width',
    '36',
    '--apply',
    'auto',
    '--out',
    adjusted,
  ]);
  assert.ok(typeof report === 'object' && 'applied' in report);
  const applied = report.candidates.find((c) => c.id === report.applied);
  const delivery = await build(['bundle', adjusted, '--out', out]);
  assert.ok(typeof delivery === 'object' && 'size' in delivery);
  assert.deepEqual(delivery.size, applied.stats.size);
  const files = unzipSync(await readFile(out));
  assert.ok(files['music.litematic'] && files['structure.zip'] && !files['resources.zip']);
  assert.ok(unzipSync(files['structure.zip'])['offsets.csv']);
  const original = JSON.parse(await readFile(path, 'utf8')).project;
  assert.equal(adaptScore(original, { speed: 1.5 }).project.stage[0].t, 40);
});
test('分离结果可在同版本工程校对，过期候选会被拒绝', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rsnote-guide-'));
  const file = join(dir, 'ref.rsn'),
    result = join(dir, 'candidate.json'),
    out = join(dir, 'write.rsn');
  const wav = pcm(
    Float32Array.from({ length: 64000 }, (_, i) => Math.sin((i * 440 * 2 * Math.PI) / 32000) * 0.6),
    32000,
  );
  const project = {
    ...sampleProject(),
    revision: crypto.randomUUID(),
    gameVersion: '26.1.2',
    ref: { name: 'a.wav', data: wav.toString('base64') },
  };
  await writeFile(file, serialize({ format: 'RSNote-prototype-1', project }));
  const analysis = await stems([file, '--stem', 'melody', '--analyze']);
  await writeFile(result, JSON.stringify(analysis));
  await adapt(['write', file, '--file', result, '--out', out]);
  assert.equal(JSON.parse(await readFile(out, 'utf8')).project.tracks.length, 9);
  await assert.rejects(adapt(['write', out, '--file', result, '--dry-run']), /版本/);
});
