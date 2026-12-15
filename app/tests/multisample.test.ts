import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { unzipSync, zipSync } from 'fflate';
import { selectSample, sampleRoot } from '../domain/multisample.ts';
import { validateSamples } from '../domain/samples.ts';
import { blank, uid } from '../domain/score.js';
import { pcm, decode } from '../cli/audio.js';
import { serialize } from '../native/storage.js';
import { gamePack, readPack } from '../native/samples.ts';

test('MIDI roots, ties, unpitched hits, fallback and old recordings', () => {
  const a = { id: 'harp', root: 60 },
    b = { id: 'harp', root: 72 };
  assert.equal(selectSample([b, a], 0, 66).sample, a);
  assert.equal(selectSample([b, a], 0, 66.5, 67).shift, -5);
  assert.equal(selectSample([{ ...a, unpitched: true }], 0, 95).shift, 0);
  assert.equal(selectSample([], 0, 60).kind, 'synth');
  assert.equal(sampleRoot({ id: 'harp' }), 66);
});

test('CLI multi-root save, reopen, preview, standalone pack and missing recording', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-zones-'));
  const old = process.env.RSNOTE_PROFILE;
  process.env.RSNOTE_PROFILE = dir;
  t.after(() => {
    if (old === undefined) delete process.env.RSNOTE_PROFILE;
    else process.env.RSNOTE_PROFILE = old;
    rmSync(dir, { recursive: true, force: true });
  });
  const { run } = await import('../cli/samples.ts');
  const path = (file: string) => join(dir, file);
  const project = { ...blank(), gameVersion: '26.1.2', revision: uid() };
  let file = path('blank.rsn');
  writeFileSync(file, serialize({ format: 'RSNote-prototype-1', project }));
  for (const root of [60, 72]) {
    const wav = path(root + '.wav'),
      out = path(root + '.rsn');
    writeFileSync(
      wav,
      pcm(
        Float32Array.from(
          { length: 16000 },
          (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * 2 ** ((root - 69) / 12) * i) / 32000),
        ),
        32000,
      ),
    );
    const add = ['add', file, '--voice', 'harp', '--file', wav, '--root', String(root)];
    await run([...add, '--out', out]);
    file = out;
    await assert.rejects(run(['add', file, ...add.slice(2), '--dry-run']), /替换/);
  }
  const q = JSON.parse(readFileSync(file, 'utf8')).project;
  assert.deepEqual(
    q.samples.map((s) => s.root),
    [60, 72],
  );
  const renamed = await run(['rename', file, '--voice', 'harp', '--name', '钢琴', '--dry-run']);
  assert.deepEqual(renamed['samples'].map((s) => s.name), ['钢琴', '钢琴']);
  const legacy = { ...q.samples[0], root: undefined };
  for (const root of [66, -1, 128, 1.5, null])
    assert.throws(() => validateSamples([legacy, { ...legacy, root }], ['harp']));
  await assert.rejects(run(['original', file, '--voice', 'harp', '--out', path('x.wav')]), /root/);
  await run(['original', file, '--voice', 'harp', '--root', '72', '--out', path('x.wav')]);
  assert.deepEqual(readFileSync(path('x.wav')), readFileSync(path('72.wav')));
  for (const key of [60, 72, 73]) {
    const out = path('preview' + key + '.wav');
    const result = await run([
      'preview',
      file,
      '--voice',
      'harp',
      '--midi',
      String(key),
      '--out',
      out,
    ]);
    assert.equal(result['kind'], key === 73 ? 'transposed' : 'original');
    assert.equal(result['root'], key === 60 ? 60 : 72);
    assert.ok(readFileSync(out).length > 32000);
  }
  const zip = await gamePack(q);
  assert.deepEqual(
    (await readPack(zip)).map((s) => s.ogg),
    q.samples.map((s) => s.ogg),
  );
  const files = unzipSync(zip);
  const { data, sampleRate } = await decode(
    Buffer.from(files['assets/minecraft/sounds/rsnote/harp.ogg']),
  );
  const crossings = data.reduce((sum, x, j) => sum + Number(x > 0 && data[j - 1] <= 0), 0);
  assert.ok(Math.abs((crossings * sampleRate) / data.length - 370) < 10);
  delete files['assets/minecraft/sounds/rsnote/harp_72.ogg'];
  await assert.rejects(readPack(zipSync(files)), /缺失/);
  await run(['remove', file, '--voice', 'harp', '--root', '60', '--out', path('one.rsn')]);
  assert.deepEqual(
    JSON.parse(readFileSync(path('one.rsn'), 'utf8')).project.samples.map((s) => s.root),
    [72],
  );
});
