import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { pcm, decode, render } from '../cli/audio.js';
import { makeSample, makePack, readPack, installPack } from '../native/samples.ts';
import { mergeSamples, validateSamples } from '../domain/samples.ts';
import { sampleProject } from '../domain/sample.js';
import { serialize } from '../native/storage.js';
import { run } from '../cli/samples.ts';

const wav = pcm(
  Float32Array.from({ length: 16000 }, (_, i) => 0.5 * Math.sin(i / 8)),
  32000,
);
const sample = await makeSample({ id: 'harp', bytes: wav, file: 'C4.wav', name: '试音' });
const pack = { name: '山谷', gameVersion: '26.1.2', samples: [sample] };
test('source and converted audio remain distinct, mono preview and resource event match', async () => {
  assert.deepEqual(Buffer.from(sample.original, 'base64'), wav);
  const ogg = Buffer.from(sample.ogg, 'base64');
  assert.equal(ogg[39], 1);
  const data = await decode(ogg);
  assert.ok(data.data.some((x) => x > 0.15));
  const project = { ...sampleProject(), ...pack, revision: crypto.randomUUID() };
  const doc = JSON.parse(serialize({ format: 'RSNote-prototype-1', project }));
  const ns = [{ i: 0, k: 12, t: 0, a: 1 }];
  const preview = await render(ns, doc.project, {}, 0, 12);
  assert.notDeepEqual(preview, await render(ns, sampleProject(), {}, 0, 12));
  const zip = makePack(project),
    files = unzipSync(zip);
  assert.deepEqual(
    JSON.parse(Buffer.from(files['pack.mcmeta']).toString()).pack.min_format,
    [84, 0],
  );
  assert.deepEqual(
    JSON.parse(Buffer.from(files['assets/minecraft/sounds.json']).toString())[
      'block.note_block.harp'
    ],
    { replace: true, sounds: ['rsnote/harp'] },
  );
  assert.equal((await readPack(zip))[0].ogg, sample.ogg);
  assert.equal(
    Object.keys(files).some((k) => k.endsWith('.wav')),
    false,
  );
  files['assets/minecraft/sounds/rsnote/harp.ogg'][60] ^= 1;
  await assert.rejects(readPack(zipSync(files)), /校验/);
  assert.throws(() => mergeSamples([sample], [sample]), /替换/);
  assert.throws(() => validateSamples([{ ...sample, file: '../x.wav' }], ['harp']), /无效/);
  assert.throws(
    () => makePack({ ...pack, samples: [{ ...sample, sha256: '0'.repeat(64) }] }),
    /校验/,
  );
});
test('world packs follow the Java 26.1 directory change and refuse to overwrite', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rsnote-world-'));
  await assert.rejects(installPack(dir, pack), /level.dat/);
  for (const gameVersion of ['1.21.4', '26.1', '26.1.2', '26.4']) {
    const world = join(dir, gameVersion);
    await mkdir(world);
    await writeFile(join(world, 'level.dat'), 'fixture');
    const path = await installPack(world, { ...pack, gameVersion });
    assert.equal(
      path,
      join(world, ...(gameVersion.startsWith('1.') ? [] : ['resourcepacks']), 'resources.zip'),
    );
    const before = await readFile(path);
    await assert.rejects(installPack(world, { ...pack, gameVersion }), /未覆盖/);
    assert.deepEqual(await readFile(path), before);
    assert.equal((await readPack(before))[0].name, sample.name);
  }
});
test('CLI extracts an original, exports and reads packs with collision protection', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rsnote-samples-'));
  const path = join(dir, 'test.rsn'),
    out = join(dir, '声音.zip'),
    original = join(dir, '原始.wav');
  const project = { ...sampleProject(), ...pack, revision: crypto.randomUUID() };
  await writeFile(path, serialize({ format: 'RSNote-prototype-1', project }));
  await run(['original', path, '--voice', 'harp', '--out', original]);
  assert.deepEqual(await readFile(original), wav);
  await run(['pack', path, '--out', out]);
  await assert.rejects(run(['import', path, '--file', out, '--dry-run']), /替换/);
  await run(['import', path, '--file', out, '--dry-run', '--replace']);
  await assert.rejects(run(['pack', path, '--out', out]), /EEXIST/);
});
