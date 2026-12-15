import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pcm } from '../cli/audio.js';
import { recordingMap } from '../domain/recording-map.ts';

const { values } = parseArgs({ options: { out: { type: 'string' } } });
if (!values.out) throw Error('用法：node scripts/audit-p1-mappings.ts --out 新目录');
const output = resolve(values.out);
await mkdir(output);
const cli = resolve(import.meta.dirname, '../cli/main.js');
const examples = resolve(import.meta.dirname, '../../docs/examples');
const offline = 'data:text/javascript,' + encodeURIComponent(
  'globalThis.fetch = async () => { throw Error("Network disabled in mapping audit"); };',
);

function run(args: string[], expected?: RegExp) {
  const result = spawnSync(process.execPath, ['--import', offline, cli, ...args, '--json'], {
    cwd: output,
    env: { ...process.env, RSNOTE_PROFILE: join(output, 'profile') },
    windowsHide: true,
    encoding: 'utf8',
  });
  assert.equal(result.status, expected ? 1 : 0, result.stderr || result.error?.message);
  if (expected) {
    assert.match(result.stderr, expected);
    return JSON.parse(result.stderr);
  }
  return JSON.parse(result.stdout);
}

const blank = join(output, 'blank.rsn');
run(['new', '--game', '26.1.2', '--out', blank]);
const results = [];
const diagnostics = [];
let index = 0;
for (const name of ['p1-string-crescendo', 'p1-flute-air', 'p1-synth-velocity']) {
  const rows = recordingMap(JSON.parse(await readFile(join(examples, name + '.json'), 'utf8')));
  const folder = join(output, name);
  await mkdir(folder);
  const map = join(folder, 'map.json');
  const project = join(folder, 'mapped.rsn');
  // Check the distributed template as-is first. Its WAV paths require the user's recordings.
  await writeFile(map, JSON.stringify(rows));
  diagnostics.push({ name, ...run(['samples', 'map', blank, '--file', map, '--out', project], /ENOENT/) });
  await assert.rejects(stat(project), { code: 'ENOENT' });

  const digests = new Map<string, string>();
  for (const row of rows) {
    const file = join(folder, row.file);
    await mkdir(dirname(file), { recursive: true });
    index++;
    const samples = row.layer.durationMs ? 32000 * 2 : 8000 + index * 320;
    // Independent machine-readable markers. They do not represent the named instruments or techniques.
    const audio = pcm(Float32Array.from({ length: samples }, (_, i) => 0.06 * Math.sin(i / (index + 6))), 32000);
    digests.set(row.file, createHash('sha256').update(audio).digest('hex'));
    await writeFile(file, audio);
    row.name = '合成测试标记 ' + index;
    row.license = 'CC0 1.0 · RSNote 独立测试标记';
    row.layer.source = 'synthetic-test-marker-' + index;
  }
  assert.equal(new Set(digests.values()).size, rows.length);
  await writeFile(map, JSON.stringify(rows));
  run(['samples', 'map', blank, '--file', map, '--out', project]);
  const layers = run(['samples', 'list', project]);
  assert.equal(layers.length, rows.length);
  for (const [i, row] of rows.entries()) {
    const sha256 = digests.get(row.file);
    const sample = layers.find((candidate) => candidate.sha256 === sha256);
    assert.deepEqual(sample.layer, row.layer);
    assert.ok(sample.recordedDurationMs > 0);
    const [low, high] = row.layer.velocity;
    const preview = join(folder, 'marker-' + i + '.wav');
    const played = run([
      'samples', 'preview', project, '--voice', row.id, '--midi', String(row.root),
      '--velocity', String((low + high) / 2), '--articulation', row.layer.articulation,
      ...(row.layer.durationMs ? ['--duration-ms', String(row.layer.durationMs[0])] : []),
      '--out', preview,
    ]);
    assert.equal(played.kind, 'recording');
    assert.equal(played.shift, 0);
    assert.equal(played.sample.sha256, sha256);
    assert.equal((await readFile(preview)).toString('ascii', 0, 4), 'RIFF');
    if (row.layer.durationMs) assert.match(played.timing, /实录 2000 ms，谱面 1800 ms/);
    const original = join(folder, 'marker-' + i + '-original.wav');
    run(['samples', 'original', project, '--voice', row.id, '--sample-key', sample.sampleKey, '--out', original]);
    assert.equal(createHash('sha256').update(await readFile(original)).digest('hex'), sha256);
    results.push({ name, row, sha256, preview, original, recordedDurationMs: sample.recordedDurationMs });
  }

  const missing = join(folder, 'missing.wav');
  const first = rows[0];
  const preview = ['samples', 'preview', project, '--voice', first.id, '--out', missing];
  diagnostics.push({ name, ...run([...preview, '--midi', String(first.root + 1)], /缺实录层（音高）/) });
  diagnostics.push({ name, ...run([...preview, '--midi', String(first.root), '--articulation', 'unmapped-articulation'], /缺实录层（奏法）/) });
  if (name === 'p1-string-crescendo') {
    diagnostics.push({ name, ...run([
      ...preview, '--midi', '72', '--articulation', 'crescendo', '--duration-ms', '900',
    ], /缺实录层（时值）/) });
  }
  if (name === 'p1-synth-velocity') {
    const weakOnly = join(folder, 'weak-only.rsn');
    await writeFile(map, JSON.stringify([first]));
    run(['samples', 'map', blank, '--file', map, '--out', weakOnly]);
    diagnostics.push({ name, ...run([
      'samples', 'preview', weakOnly, '--voice', 'pling', '--midi', '60', '--velocity', '0.75', '--out', missing,
    ], /缺实录层（力度）/) });
  }
  await assert.rejects(stat(missing), { code: 'ENOENT' });
}
await writeFile(join(output, 'mapping-audit.json'), JSON.stringify({ results, diagnostics }, null, 2) + '\n');
console.log(`${results.length} 个独立测试文件通过导入、零移调试听及原档复核，${diagnostics.length} 个缺样分支通过`);
