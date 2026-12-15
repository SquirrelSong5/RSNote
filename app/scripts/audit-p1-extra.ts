// Headless audit for the P1 follow-up catalog module. Run from app/:
//   node scripts/audit-p1-extra.ts --out 新目录 [--source-dir 原档目录]
// Verifies every pinned zone, matches each Iowa single-note file against the
// 1997 scale recording it was cut from, writes full-length comparisons at the
// source level, then imports, reopens, previews and exports in a child process
// whose network access is rejected. No audio device or window is opened.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { unzipSync } from 'fflate';
import { decode, pcm } from '../cli/audio.js';
import { voices } from '../domain/catalog.js';
import { buildCircuit } from '../domain/circuit.ts';
import { keyFor } from '../domain/pitch.ts';
import { recordedFilename, type RecordedPublicZone } from '../domain/recorded-public-sound.ts';
import { selectRecording, validRecordingLayer } from '../domain/recording-layers.ts';
import { p1ExtraSounds } from '../domain/sample-recordings-p1-extra.ts';
import { blank, clip, note, track, uid } from '../domain/score.js';

const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const round = (value: number, digits = 3) => Math.round(value * 10 ** digits) / 10 ** digits;
const horn = p1ExtraSounds.find(({ key }) => key === 'p1-iowa-horn')!;
// The two ff scale recordings published on the pre-2012 Iowa horn page.
const runs = [
  { file: 'Horn.ff.C4B4.aiff', notes: [60, 71] },
  { file: 'Horn.ff.C5F5.aiff', notes: [72, 77] },
].map((run) => ({
  ...run,
  source: 'https://theremin.music.uiowa.edu/sound%20files/MIS/Brass/frenchhorn/' + run.file,
}));
const gapRoots = [60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74];

// Harmonic-sum check around the labelled root, searched within ±150 cents.
function harmonicCents(data: Float32Array, rate: number, root: number) {
  let peak = 0;
  for (const x of data) peak = Math.max(peak, Math.abs(x));
  const start = data.findIndex((x) => Math.abs(x) > peak * 0.1) + Math.round(rate * 0.3);
  const size = 1 << 15;
  const w = new Float64Array(size);
  for (let i = 0; i < size && start + i < data.length; i++)
    w[i] = data[start + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const magnitude = (f: number) => {
    const c = 2 * Math.cos((2 * Math.PI * f) / rate);
    let s1 = 0;
    let s2 = 0;
    for (let i = 0; i < size; i++) [s1, s2] = [w[i] + c * s1 - s2, s1];
    return Math.sqrt(s1 * s1 + s2 * s2 - c * s1 * s2);
  };
  let best = 0;
  let score = -1;
  for (let cents = -150; cents <= 150; cents += 5) {
    const f = 440 * 2 ** ((root + cents / 100 - 69) / 12);
    let sum = 0;
    for (let h = 1; h <= 6 && h * f < rate / 2; h++) sum += magnitude(h * f) / h;
    if (sum > score) [score, best] = [sum, cents];
  }
  return best;
}

function correlation(a: Float32Array, b: Float32Array, offset: number, length: number, step = 1) {
  let s = 0;
  let ea = 0;
  let eb = 0;
  for (let i = 0; i < length; i += step) {
    const x = a[i];
    const y = b[offset + i] ?? 0;
    s += x * y;
    ea += x * x;
    eb += y * y;
  }
  return s / Math.sqrt(ea * eb + 1e-20);
}

function envelope(data: Float32Array, hop: number) {
  const out = new Float32Array(Math.floor(data.length / hop));
  for (let i = 0; i < out.length; i++) {
    let s = 0;
    for (let j = 0; j < hop; j++) s += data[i * hop + j] ** 2;
    out[i] = Math.sqrt(s / hop);
  }
  return out;
}

// Envelope candidates first, then a sample-level search on the first second.
function locate(noteData: Float32Array, run: Float32Array, rate: number) {
  const hop = Math.round(rate / 100);
  const e = envelope(noteData, hop);
  const r = envelope(run, hop);
  const candidates = [];
  for (let o = 0; o + e.length <= r.length; o++) candidates.push([correlation(e, r, o, e.length), o]);
  candidates.sort((a, b) => b[0] - a[0]);
  const length = Math.min(noteData.length, rate);
  let best = { offset: 0, envelope: 0, waveform: -2 };
  for (const [env, o] of candidates.slice(0, 40)) {
    for (let at = Math.max(0, o * hop - 2 * hop); at <= o * hop + 2 * hop; at++) {
      const c = correlation(noteData, run, at, length, 2);
      if (c > best.waveform) best = { offset: at, envelope: env, waveform: c };
    }
  }
  return {
    runStartSeconds: round(best.offset / rate),
    envelopeCorrelation: round(best.envelope, 4),
    waveformCorrelation: round(correlation(noteData, run, best.offset, length), 6),
  };
}

async function fetchPinned(source: string, file: string, sourceDir?: string) {
  if (sourceDir) return readFile(join(resolve(sourceDir), file));
  const response = await fetch(source, { redirect: 'error', signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw Error('HTTP ' + response.status + ' ' + source);
  return Buffer.from(await response.arrayBuffer());
}

if (process.argv[2] === '--offline') {
  const work = process.argv[3];
  assert.equal(process.env.RSNOTE_PROFILE, join(work, 'profile'));
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    throw Error('离线复验进程禁止联网');
  };
  const { run } = await import('../cli/samples.ts');
  const { serialize, hash } = await import('../native/storage.js');
  const { writeCircuitPack } = await import('../native/circuit-pack.ts');
  const empty = join(work, 'empty.rsn');
  await writeFile(
    empty,
    serialize({ format: 'RSNote-prototype-1', project: { ...blank(), gameVersion: '26.1.2', revision: uid() } }),
  );
  const rows = [];
  const added = join(work, 'horn-gap.rsn');
  await run(['add', empty, '--voice', 'harp', '--public', horn.key, '--roots', '60-74', '--out', added]);
  const pack = join(work, 'horn-gap-recordings.zip');
  await run(['pack', added, '--out', pack]);
  const reopened = join(work, 'horn-gap-reopened.rsn');
  await run(['import', empty, '--file', pack, '--out', reopened]);
  const project = JSON.parse(await readFile(reopened, 'utf8')).project;
  assert.equal(project.samples.length, gapRoots.length);
  for (const midi of gapRoots) {
    const wav = join(work, 'preview-' + midi + '.wav');
    const result = (await run([
      'preview', reopened, '--voice', 'harp', '--midi', String(midi), '--velocity', '0.9',
      '--articulation', 'sustain', '--out', wav,
    ])) as { kind: string; shift: number; sample: { sha256: string } };
    assert.equal(result.kind, 'recording');
    assert.equal(result.shift, 0);
    const sample = project.samples.find((s: { sha256: string }) => s.sha256 === result.sample.sha256);
    const zone = horn.zones.find((z) => z.sha256 === sample.sha256)!;
    assert.equal(zone.root, midi);
    assert.equal(hash(Buffer.from(sample.original, 'base64')), zone.sha256);
    const audio = await decode(await readFile(wav));
    assert.ok(audio.data.length / audio.sampleRate >= sample.recordedDurationMs / 1000 - 0.001);
    rows.push({ midi, file: recordedFilename(zone.source), sha256: zone.sha256, recordedDurationMs: sample.recordedDurationMs, previewSha256: hash(await readFile(wav)) });
  }
  // Missing branches stay explicit instead of borrowing another articulation.
  const missing = (await run([
    'preview', reopened, '--voice', 'harp', '--midi', '67', '--velocity', '0.5',
    '--articulation', 'staccato', '--out', join(work, 'missing-staccato.wav'),
  ]).catch((error: Error) => ({ kind: 'error', message: error.message }))) as { kind: string };
  assert.notEqual(missing.kind, 'recording');
  const i = voices.findIndex((voice) => voice.id === 'harp');
  project.tracks = [{ ...track('Horn', i), clips: [clip(0, 20, [{ ...note(0, i, keyFor(67, i), 0.9), articulation: 'sustain' }])] }];
  const zip = await writeCircuitPack(buildCircuit(project, { range: 'heads', soundMode: 'recordings' }), project);
  const oggs = Object.entries(unzipSync(zip)).filter(([name]) => name.endsWith('.ogg'));
  assert.equal(oggs.length, 1);
  const g4 = project.samples.find((s: { root: number }) => s.root === 67);
  assert.deepEqual(oggs[0][1], new Uint8Array(Buffer.from(g4.ogg, 'base64')));
  await writeFile(join(work, 'horn-G4-structure-pack.zip'), zip);
  await writeFile(
    join(work, 'integration.json'),
    JSON.stringify({ requests, previews: rows, missing, exportOggSha256: hash(Buffer.from(oggs[0][1])) }, null, 2) + '\n',
  );
  assert.equal(requests, 0);
  console.log('离线导入、重开、试听与导出通过 ' + rows.length + ' 个根音，联网请求 ' + requests);
} else {
  const { values } = parseArgs({ options: { out: { type: 'string' }, 'source-dir': { type: 'string' } } });
  if (!values.out) throw Error('用法：node scripts/audit-p1-extra.ts --out 新目录 [--source-dir 原档目录]');
  const output = resolve(values.out);
  await mkdir(output);
  const originals = join(output, 'originals');
  await mkdir(originals);
  const failures: string[] = [];
  const results = [];
  const audio = new Map<number, { sampleRate: number; data: Float32Array }>();
  const voice = voices.findIndex(({ id }) => id === 'harp');
  for (const sound of p1ExtraSounds) {
    for (const zone of sound.zones as RecordedPublicZone[]) {
      const file = recordedFilename(zone.source);
      try {
        assert.ok(validRecordingLayer(zone.layer));
        const raw = await fetchPinned(zone.source, file, values['source-dir']);
        assert.equal(raw.length, zone.bytes);
        assert.equal(sha(raw), zone.sha256);
        assert.equal(raw.toString('ascii', 0, 4), 'FORM');
        await writeFile(join(originals, file), raw);
        const decoded = await decode(raw);
        const ms = (decoded.data.length * 1000) / decoded.sampleRate;
        assert.ok(Math.abs(ms - zone.recordedDurationMs!) <= 1, '时长与目录不符');
        assert.ok(ms <= 15000, '原档超过 15 秒');
        let peak = 0;
        let energy = 0;
        for (const x of decoded.data) {
          peak = Math.max(peak, Math.abs(x));
          energy += x * x;
        }
        const cents = harmonicCents(decoded.data, decoded.sampleRate, zone.root);
        assert.ok(Math.abs(cents) <= 50, '谐波音高偏离标注 ' + cents + ' 音分');
        const entries = sound.zones.map((z) => ({ ...z, id: 'harp' }));
        const chosen = selectRecording(entries, voice, { pitch: zone.root, velocity: 0.9, articulation: zone.layer.articulation });
        assert.ok(chosen.kind === 'recording' && chosen.sample.sha256 === zone.sha256 && chosen.shift === 0, '未零移调选中');
        audio.set(zone.root, decoded);
        results.push({
          key: sound.key, file, root: zone.root, bytes: raw.length, sha256: zone.sha256,
          sampleRate: decoded.sampleRate, seconds: round(ms / 1000), peak: round(peak, 4),
          rms: round(Math.sqrt(energy / decoded.data.length), 5), harmonicCents: cents,
        });
      } catch (error) {
        failures.push(sound.key + ' ' + file + ' ' + String(error));
      }
    }
  }
  const origin = [];
  for (const run of runs) {
    try {
      const raw = await fetchPinned(run.source, run.file, values['source-dir']);
      await writeFile(join(originals, run.file), raw);
      const scale = await decode(raw);
      for (let root = run.notes[0]; root <= run.notes[1]; root++) {
        const single = audio.get(root);
        if (!single) throw Error('缺少 MIDI ' + root);
        const match = locate(single.data, scale.data, scale.sampleRate);
        if (match.waveformCorrelation < 0.99) failures.push('MIDI ' + root + ' 未在 1997 原录音中找到同一取次');
        origin.push({ root, run: run.file, runSha256: sha(raw), ...match });
      }
    } catch (error) {
      failures.push('原始音阶录音 ' + run.file + ' ' + String(error));
    }
  }
  // Full-length notes at the published level, 0.5 s apart, ascending through the old gap.
  const stems = gapRoots.map((root) => audio.get(root)).filter((x) => x !== undefined);
  if (stems.length === gapRoots.length) {
    const rate = stems[0].sampleRate;
    const gap = Math.round(rate * 0.5);
    const data = new Float32Array(stems.reduce((n, s) => n + s.data.length + gap, 0));
    const index = [];
    let offset = 0;
    for (const [i, stem] of stems.entries()) {
      data.set(stem.data, offset);
      index.push({ root: gapRoots[i], startSeconds: round(offset / rate), seconds: round(stem.data.length / rate) });
      offset += stem.data.length + gap;
    }
    await writeFile(join(output, 'p1-iowa-horn-60-74.wav'), pcm(data, rate, 1));
    await writeFile(join(output, 'p1-iowa-horn-60-74.json'), JSON.stringify(index, null, 2) + '\n');
  } else failures.push('缺口对照缺少录音');
  await writeFile(
    join(output, 'audit.json'),
    JSON.stringify({ sources: p1ExtraSounds.map(({ zones, ...rest }) => ({ ...rest, zones: zones.length })), results, origin, failures }, null, 2) + '\n',
  );
  // Fill a fresh profile cache from the verified bytes, then run offline.
  if (!failures.length) {
    const { cacheSample } = await import('../native/sample-cache.ts');
    const online = globalThis.fetch;
    let served = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      const zone = horn.zones.find((z) => z.source === url);
      if (!zone) return online(input);
      served++;
      return new Response(await readFile(join(originals, recordedFilename(zone.source))));
    }) as typeof fetch;
    const profile = join(output, 'profile');
    const status = await cacheSample(profile, { key: horn.key, roots: '60-74' });
    globalThis.fetch = online;
    assert.equal(served, gapRoots.length);
    assert.equal(status.state, 'partial');
    console.log(
      execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--offline', output], {
        encoding: 'utf8',
        windowsHide: true,
        env: { ...process.env, RSNOTE_PROFILE: profile },
      }).trim(),
    );
  }
  for (const failure of failures) console.error(failure);
  console.log('P1 续查原档 ' + results.length + ' 条，原录音比对 ' + origin.length + ' 条，问题 ' + failures.length + ' 项');
  if (failures.length) process.exitCode = 1;
}
