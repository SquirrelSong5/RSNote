import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { unzipSync } from 'fflate';
import { sampleProject } from '../domain/sample.js';
import { adaptScore } from '../domain/adapt.ts';
import { serialize } from '../native/storage.js';
import { run as build } from '../cli/build.ts';

test('保存布线设置后工程默认沿用折返宽度，交付包可直接取出投影与原版结构', async () => {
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
  await build(['configure', path, '--width', '36', '--out', adjusted]);
  const plan = await build(['plan', path, '--width', '36']);
  assert.ok(typeof plan === 'object' && 'size' in plan);
  const delivery = await build(['bundle', adjusted, '--out', out]);
  assert.ok(typeof delivery === 'object' && 'size' in delivery);
  assert.deepEqual(delivery.size, plan.size);
  const files = unzipSync(await readFile(out));
  assert.ok(files['music.litematic'] && files['structure.zip'] && !files['resources.zip']);
  assert.ok(unzipSync(files['structure.zip'])['offsets.csv']);
  const original = JSON.parse(await readFile(path, 'utf8')).project;
  assert.equal(adaptScore(original, { speed: 1.5 }).project.stage[0].t, 40);
});
