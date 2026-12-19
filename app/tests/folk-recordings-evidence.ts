// Run from app/: node tests/folk-recordings-evidence.ts SOURCE_DIR OUTPUT_DIR [LEGACY_ZIP]
// SOURCE_DIR contains the source files named in the ledger. OUTPUT_DIR must be new.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { decode } from '../cli/audio.js';
import type { FetchResult } from '../cli/folk.ts';
import { folkArchives, type FolkGap } from '../domain/folk-recordings.ts';
import type { Sample } from '../domain/samples.ts';
import { archive } from '../native/samples.ts';
import { hash } from '../native/storage.js';

const [, , sourceDir, outputDir, legacyPack] = process.argv;
if (!sourceDir || !outputDir) throw Error('需要源码录音目录和新验收目录');
const source = resolve(sourceDir);
const output = resolve(outputDir);
await mkdir(output);
const path = (file: string) => join(output, file);
const profile = path('isolated-profile');
const noNetwork = 'data:text/javascript,' + encodeURIComponent(
  "import net from 'node:net'; const deny = () => { throw Error('evidence: network denied'); }; globalThis.fetch = deny; net.Socket.prototype.connect = deny;",
);
function cli<T = unknown>(args: string[], failure?: RegExp): T {
  const proc = spawnSync(process.execPath, ['--import', noNetwork, resolve('cli/main.js'), ...args, '--json'], {
    cwd: output, windowsHide: true, encoding: 'utf8', timeout: 120000,
    env: { ...process.env, RSNOTE_PROFILE: profile, RSNOTE_AUDIO_SINK: path('silent-playback.wav') },
  });
  assert.equal(proc.status, failure ? 1 : 0, proc.stderr || proc.error?.message);
  if (failure) assert.match(proc.stderr, failure);
  return JSON.parse(failure ? proc.stderr : proc.stdout);
}
const file = (name: string) => readFile(path(name));
const json = (name: string, value: unknown) => writeFile(path(name), JSON.stringify(value, null, 2) + '\n');
const checks: Record<string, unknown>[] = [];
const rawBundle: Record<string, Uint8Array> = {};
const originalManifest: Pick<Sample, 'id' | 'root' | 'name' | 'file' | 'layer' | 'license'>[] = [];
const importPacks: string[] = [];
const compactMappings: typeof originalManifest = [];
function ffmpeg(args: string[]) {
  const result = spawnSync(process.env.RSNOTE_FFMPEG || 'ffmpeg', ['-v', 'error', '-nostdin', ...args], {
    cwd: output, windowsHide: true, timeout: 30000,
  });
  assert.equal(result.status, 0, result.error?.message || result.stderr?.toString());
  return result.stdout;
}
const allGaps = cli<FolkGap[]>(['samples', 'gaps']);
assert.deepEqual(allGaps.map((item) => item.key), folkArchives.map((item) => item.key));
await json('gaps.json', allGaps);
cli(['new', '--game', '26.1.2', '--out', 'empty.rsn']);
let combined = 'empty.rsn';
for (const a of folkArchives) {
  const pack = a.key + '.zip';
  const project = a.key + '.rsn';
  const repack = a.key + '-roundtrip.zip';
  const reopened = a.key + '-reopened.rsn';
  const sources = await Promise.all(a.sources.map(async (s) => {
    const bytes = await readFile(join(source, s.file));
    assert.equal(hash(bytes), s.sha256, s.file);
    rawBundle['sources/' + s.file] = bytes;
    return s;
  }));
  if (a.key === 'folk-dizi') {
    for (const s of sources) {
      const annotation = s.file.replace(/\.wav$/, '.csv');
      const bytes = await readFile(join(source, annotation)).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (bytes) rawBundle['sources/' + annotation] = bytes;
    }
  }
  const built = cli<FetchResult>(['samples', 'fetch', a.key, '--from', source, '--out', pack]);
  const packed = await file(pack);
  assert.equal(hash(packed), built.sha256);
  assert.ok(built.takes.every((t) => t.via === 'from-source'));
  const entries = unzipSync(packed);
  for (const line of built.sums.trim().split('\n')) {
    const [digest, name] = line.split('  ');
    assert.equal(hash(entries[name]), digest);
  }
  rawBundle['notices/' + a.key + '.md'] = entries['NOTICE.md'];
  rawBundle['provenance/' + a.key + '.json'] = entries['provenance.json'];
  cli(['samples', 'import', 'empty.rsn', '--file', pack, '--out', project]);
  cli(['samples', 'pack', project, '--out', repack]);
  cli(['samples', 'import', 'empty.rsn', '--file', repack, '--out', reopened]);
  const manifest: (Sample & { sampleKey: string })[] = cli(['samples', 'list', reopened]);
  assert.equal(manifest.length, a.takes.length);
  const ops: Record<string, unknown>[] = [{ op: 'clip.add', track: 1, start: 0, end: a.takes.length * 80 }];
  for (const [index, take] of a.takes.entries()) {
    const sample = manifest.find((s) => s.root === take.root && s.layer?.articulation === take.articulation)!;
    assert.equal(sample.sha256, take.sha256);
    assert.deepEqual(sample.layer.velocity, [0, 1]);
    assert.equal(sample.layer.durationMs, undefined);
    const original = 'originals/' + take.file;
    const preview = 'previews/' + take.file;
    await mkdir(path('originals'), { recursive: true });
    await mkdir(path('previews'), { recursive: true });
    cli(['samples', 'original', reopened, '--voice', a.slot, '--sample-key', sample.sampleKey, '--out', original]);
    const originalBytes = await file(original);
    assert.equal(hash(originalBytes), take.sha256);
    const takeSource = sources.find((s) => s.id === take.source)!;
    if (takeSource.kind === 'rar') assert.equal(hash(originalBytes), takeSource.sha256);
    const selection = cli<{ kind: string; shift: number; sample: { sha256: string } }>([
      'samples', 'preview', reopened, '--voice', a.slot, '--midi', String(take.root),
      '--articulation', take.articulation, '--out', preview,
    ]);
    assert.equal(selection.kind, 'recording');
    assert.equal(selection.shift, 0);
    assert.equal(selection.sample.sha256, take.sha256);
    const originalAudio = await decode(originalBytes);
    const previewBytes = await file(preview);
    const rendered = await decode(previewBytes);
    assert.ok(rendered.data.some((s) => Math.abs(s) > 0.001), preview);
    assert.ok(rendered.data.length / rendered.sampleRate >= originalAudio.data.length / originalAudio.sampleRate - 0.001);
    rawBundle[original] = originalBytes;
    rawBundle[preview] = previewBytes;
    const mapping = { id: sample.id, root: sample.root, name: sample.name,
      file: original, license: sample.license, layer: sample.layer };
    originalManifest.push(mapping);
    if (a.key === 'folk-dizi') {
      // The combined project must fit the 32 MiB encoded-media limit. FLAC
      // keeps the dizi PCM intact and the per-instrument archive keeps its WAVs.
      await mkdir(path('lossless'), { recursive: true });
      const flac = 'lossless/' + take.file.replace(/\.wav$/, '.flac');
      ffmpeg(['-i', original, '-c:a', 'flac', '-sample_fmt', 's32', flac]);
      const pcmHash = (name: string) =>
        ffmpeg(['-i', name, '-c:a', 'pcm_s24le', '-f', 'hash', '-hash', 'sha256', 'pipe:1']);
      assert.deepEqual(pcmHash(flac), pcmHash(original));
      compactMappings.push({ ...mapping, file: flac });
    } else {
      compactMappings.push(mapping);
    }
    ops.push({ op: 'note.add', track: 1, t: index * 80, midi: take.root, voice: a.slot,
      articulation: take.articulation, a: 1 });
  }
  const scored = a.key + '-score.rsn';
  const exported = a.key + '-score.wav';
  await json(a.key + '-score.json', ops);
  cli(['edit', reopened, '--ops', a.key + '-score.json', '--out', scored]);
  const rendered = cli<{ hits: number }>(['export', scored, '--out', exported]);
  assert.equal(rendered.hits, a.takes.length);
  assert.ok((await decode(await file(exported))).data.some((s) => Math.abs(s) > 0.001));
  const previewArgs = ['samples', 'preview', reopened, '--voice', a.slot, '--midi', String(a.takes[0].root),
    '--articulation', a.takes[0].articulation];
  cli([...previewArgs, '--duration-ms', '300', '--out', 'should-not-exist.wav'], /没有长约 .* 秒的录音|缺一段自然收尾的录音/);
  cli([...previewArgs, '--out', 'should-not-exist.wav', '--articulation', 'never-recorded'], /参数重复/);
  importPacks.push(pack);
  checks.push({ key: a.key, sha256: built.sha256, takes: built.takes, sources: built.sources,
    export: { file: exported, sha256: hash(await file(exported)), hits: rendered.hits } });
}
combined = 'combined.rsn';
await json('recordings-compact.json', compactMappings);
cli(['samples', 'map', 'empty.rsn', '--file', 'recordings-compact.json', '--out', combined]);
assert.equal(cli<Sample[]>(['samples', 'list', combined]).length, originalManifest.length);
const combinedPack = 'rsnote-folk-recordings.zip';
cli(['samples', 'pack', combined, '--out', 'combined-base.zip']);
const combinedFiles: Record<string, Uint8Array> = unzipSync(await file('combined-base.zip'));
for (const [name, bytes] of Object.entries(rawBundle)) {
  if (name.startsWith('notices/') || name.startsWith('provenance/')) combinedFiles[name] = bytes;
}
combinedFiles['NOTICE.md'] = Buffer.from('请保留 notices/ 中每件乐器的署名和许可。逐条来源见 provenance/。\n');
combinedFiles['SHA256SUMS.txt'] = Buffer.from(Object.entries(combinedFiles)
  .map(([name, bytes]) => hash(bytes) + '  ' + name).join('\n') + '\n');
await writeFile(path(combinedPack), archive(combinedFiles), { flag: 'wx' });
cli(['samples', 'import', 'empty.rsn', '--file', combinedPack, '--out', 'combined-reopened.rsn']);
assert.equal(cli<Sample[]>(['samples', 'list', 'combined-reopened.rsn']).length, originalManifest.length);
await json('recordings.json', originalManifest);
cli(['samples', 'map', 'empty.rsn', '--file', 'recordings.json', '--out', 'mapped.rsn'], /编码总量超过 32 MiB/);
for (const a of folkArchives) {
  const mapping = a.key + '-mapping.json';
  const mapped = a.key + '-mapped.rsn';
  await json(mapping, originalManifest.filter((s) => s.id === a.slot));
  rawBundle[mapping] = await file(mapping);
  cli(['samples', 'map', 'empty.rsn', '--file', mapping, '--out', mapped]);
  assert.equal(cli<Sample[]>(['samples', 'list', mapped]).length, a.takes.length);
}

if (legacyPack) {
  cli(['samples', 'import', 'empty.rsn', '--file', resolve(legacyPack), '--out', 'legacy.rsn']);
  const original = cli<Sample[]>(['samples', 'list', 'legacy.rsn']);
  cli(['samples', 'import', 'legacy.rsn', '--file', combinedPack, '--out', 'conflict.rsn'], /明确选择替换/);
  cli(['samples', 'import', 'legacy.rsn', '--file', combinedPack, '--replace', '--out', 'updated-copy.rsn']);
  assert.deepEqual(cli<Sample[]>(['samples', 'list', 'legacy.rsn']), original);
  assert.equal(cli<Sample[]>(['samples', 'list', 'updated-copy.rsn']).length, originalManifest.length);
}
await mkdir(path('bad'));
await writeFile(path('bad/guzheng-847157.mp3'), 'wrong');
cli(['samples', 'fetch', 'folk-guzheng', '--from', 'bad', '--out', 'wrong.zip'], /SHA-256/);
cli(['samples', 'fetch', 'folk-pipa', '--from', 'bad', '--out', 'wrong.zip'], /目录缺少/);
cli(['samples', 'fetch', 'folk-guzheng', '--from', source, '--out', 'folk-guzheng.zip'], /已存在/);
cli(['samples', 'fetch', 'folk-guzheng', '--from', source, '--out', 'wrong.wav'], /ZIP/i);
cli(['samples', 'gaps', 'no-such-key'], /没有名为/);

rawBundle['recordings.json'] = await file('recordings.json');
rawBundle['gaps.json'] = await file('gaps.json');
rawBundle['NOTICE.md'] = Buffer.from('请保留 notices/ 内的原录音人员、许可和出处。\n' +
  'originals/ 为实录取次，previews/ 为 RSNote 输出，sources/ 为来源档案成员或原试听流。\n' +
  'recordings.json 中路径相对于本文件。provenance/ 记录原档区间、根音和 SHA-256。\n');
rawBundle['SHA256SUMS.txt'] = Buffer.from(Object.entries(rawBundle)
  .map(([name, bytes]) => hash(bytes) + '  ' + name).join('\n') + '\n');
const evidenceZip = 'rsnote-folk-source-comparison.zip';
await writeFile(path(evidenceZip), archive(rawBundle), { flag: 'wx' });
const sums = await Promise.all([...importPacks, combinedPack, evidenceZip].map(async (name) =>
  hash(await file(name)) + '  ' + name));
await writeFile(path('SHA256SUMS.txt'), sums.join('\n') + '\n');
await json('verification.json', {
  network: 'fetch and TCP blocked in every CLI subprocess', takes: originalManifest.length,
  legacyPackVerified: Boolean(legacyPack), combinedDizi: 'FLAC verified against WAV by decoded PCM SHA-256',
  checks, files: sums,
});
console.log(`${originalManifest.length} recordings verified in ${output}`);
