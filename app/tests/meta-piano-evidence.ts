// Reopen a pack from prepare-meta-piano.ts with network access disabled.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { decode } from '../cli/audio.js';
import { blank, uid } from '../domain/score.js';
import { hash, serialize } from '../native/storage.js';

if (process.argv.length !== 3) throw Error('需要指定 prepare-meta-piano.ts 的输出目录');
const dir = resolve(process.argv[2]);
const { pack, rows } = JSON.parse(await readFile(join(dir, 'verification.json'), 'utf8'));
assert.match(pack, /^meta-piano-\d{2,3}\.zip$/);
assert.equal(rows.length, 4);
const work = await mkdtemp(join(dir, 'offline-'));
process.env.RSNOTE_PROFILE = join(work, 'profile');
await mkdir(process.env.RSNOTE_PROFILE);
let requests = 0;
globalThis.fetch = async () => {
  requests++;
  throw Error('Meta Piano offline verification');
};
const { run } = await import('../cli/samples.ts');
const blankPath = join(work, 'blank.rsn');
const project = { ...blank(), gameVersion: '26.1.2', revision: uid() };
await writeFile(blankPath, serialize({ format: 'RSNote-prototype-1', project }));
const restored = join(work, 'reopened.rsn');
await run(['import', blankPath, '--file', join(dir, pack), '--out', restored]);
const {
  project: { samples },
} = JSON.parse(await readFile(restored, 'utf8'));
assert.equal(samples.length, rows.length);
for (const { file, root, sha256, recordedDurationMs, velocity } of rows) {
  assert.equal(hash(await readFile(join(dir, file))), sha256);
  const v = (velocity[0] + velocity[1]) / 2;
  const wav = join(work, `preview-${v}.wav`);
  const result = (await run([
    'preview',
    restored,
    '--voice',
    'harp',
    '--midi',
    String(root),
    '--velocity',
    String(v),
    '--articulation',
    'natural',
    '--out',
    wav,
  ])) as { kind: string; shift: number; sample: { sha256: string } };
  assert.equal(result.kind, 'recording');
  assert.equal(result.shift, 0);
  assert.equal(result.sample.sha256, sha256);
  assert.equal(
    hash(Buffer.from(samples.find((sample) => sample.sha256 === sha256).original, 'base64')),
    sha256,
  );
  const rendered = await decode(await readFile(wav));
  assert.ok(rendered.data.some((frame) => Math.abs(frame) > 0.001));
  assert.ok(rendered.data.length / rendered.sampleRate >= recordedDurationMs / 1000 - 0.001);
}
const reexport = join(work, pack);
await run(['pack', restored, '--out', reexport]);
const packed = unzipSync(await readFile(reexport));
for (const { sha256 } of rows) assert.equal(hash(packed['recordings/' + sha256]), sha256);
assert.equal(requests, 0);
console.log(work);
