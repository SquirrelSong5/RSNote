// Retains the original evidence layout while using the shipped CLI implementation.
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { prepareMetaPiano } from '../cli/meta-piano.ts';
import type { Sample } from '../domain/samples.ts';

if (process.argv.length !== 3) throw Error('用法：node scripts/prepare-meta-piano.ts MIDI（21–108）');
const root = process.argv[2];
if (!/^\d{2,3}$/.test(root) || Number(root) < 21 || Number(root) > 108)
  throw Error('用法：node scripts/prepare-meta-piano.ts MIDI（21–108）');
const out = resolve('test-output');
await mkdir(out, { recursive: true });
const work = await mkdtemp(join(out, `meta-piano-${root}-`));
console.log(work);
const pack = `meta-piano-${root}.zip`;
const result = await prepareMetaPiano({ root, out: join(work, pack) });
const entries = unzipSync(await readFile(result.out));
const samples = JSON.parse(strFromU8(entries['rsnote-recordings.json'])) as Sample[];
for (const { file, sha256 } of samples) await writeFile(join(work, file), entries['recordings/' + sha256]);
const mapping = samples.map(({ id, file, root, layer, license }) => ({ id, file, root, layer, license }));
const evidence = { ...result.source, pack, rows: result.takes };
await writeFile(join(work, 'mapping.json'), JSON.stringify(mapping, null, 2) + '\n');
await writeFile(join(work, 'verification.json'), JSON.stringify(evidence, null, 2) + '\n');
