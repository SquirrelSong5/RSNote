import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { decode, pcm } from '../cli/audio.js';
import { publicSounds, sourceLimit } from '../domain/samples.ts';
import type { PublicSound } from '../domain/sample-catalog.ts';
import { cacheSample, sampleStatus } from '../native/sample-cache.ts';
import { makePublicInstrument } from '../native/public-instrument.ts';
import { sampleProject } from '../domain/sample.js';
import { makeSample } from '../native/samples.ts';
import { hash, serialize } from '../native/storage.js';
import { selectRecording } from '../domain/recording-layers.ts';
import { voices } from '../domain/catalog.js';

const raw = pcm(
  Float32Array.from({ length: 4000 }, (_, i) => Math.sin(i / 12) * 0.1),
  32000,
);
const original = raw.toString('base64');
async function setup(t: TestContext) {
  const profile = await mkdtemp(join(tmpdir(), 'rsnote-public-'));
  const item: PublicSound = {
    ...publicSounds[0],
    zones: undefined,
    key: 'test-sound',
    file: 'note.wav',
    source: 'https://raw.githubusercontent.com/fixture/sounds/' + '1'.repeat(40) + '/note.wav',
    sha256: hash(raw),
  };
  publicSounds.push(item);
  const calls: string[] = [];
  const previous = globalThis.fetch;
  let response: Buffer | null = raw;
  globalThis.fetch = async (input, options) => {
    calls.push(String(input));
    assert.equal(options.redirect, 'error');
    if (!response) throw Error('offline');
    return new Response(new Uint8Array(response));
  };
  t.after(async () => {
    publicSounds.pop();
    globalThis.fetch = previous;
    await rm(profile, { recursive: true, force: true });
  });
  const load = (id = 'harp') => makeSample({ id, key: item.key }, profile);
  const state = async () => (await sampleStatus(profile))[item.key].state;
  return { profile, item, calls, load, state, serve: (data: Buffer | null) => (response = data) };
}

test('an interrupted instrument reuses complete roots and retries missing ones', async (t) => {
  const { item, profile, calls, state, load, serve } = await setup(t);
  const legacy = await load();
  const other = Buffer.from(raw);
  other[60] ^= 1;
  const source = item.source.replace('note.wav', 'other.wav');
  item.zones = [
    { root: 60, source: item.source, sha256: item.sha256 },
    { root: 64, source, sha256: hash(other) },
  ];
  serve(null);
  assert.equal(await state(), 'outdated');
  await assert.rejects(cacheSample(profile, item.key), /offline/);
  assert.equal((await load()).original, legacy.original);
  serve(other);
  await cacheSample(profile, item.key);
  serve(null);
  assert.equal(await state(), 'ready');
  const bank = await makePublicInstrument({ id: 'harp', key: item.key }, profile);
  assert.deepEqual(
    bank.map((s) => s.root),
    [60, 64],
  );
  assert.equal(bank[0].original, legacy.original);
  assert.equal(bank[1].source, source);
  assert.equal(bank[1].sha256, hash(Buffer.from(bank[1].ogg, 'base64')));
  assert.deepEqual(calls, [item.source, source, source]);
});

test('one download for concurrent slots, offline CLI restart in a different project', async (t) => {
  const { profile, item, calls, load, state } = await setup(t);
  assert.equal(await state(), 'missing');
  const [first, second] = await Promise.all([load(), load('bass')]);
  assert.equal(second.id, 'bass');
  assert.equal(first.original, original);
  assert.equal(first.file, item.file);
  assert.equal(await state(), 'ready');
  assert.deepEqual(calls, [item.source]);
  const write = (name: string, samples = []) =>
    writeFile(
      join(profile, name),
      serialize({
        format: 'RSNote-prototype-1',
        project: { ...sampleProject(), name, samples, revision: crypto.randomUUID() },
      }),
    );
  await write('first.rsn', [first]);
  await write('second.rsn');
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import { join } from 'node:path';
    import assert from 'node:assert/strict';
    import { run } from './cli/samples.ts';
    import { publicSounds } from './domain/samples.ts';
    import { sampleStatus } from './native/sample-cache.ts';
    const profile = process.env.RSNOTE_PROFILE;
    const item = JSON.parse(process.env.FIXTURE);
    publicSounds.push(item);
    let requests = 0;
    globalThis.fetch = async () => { requests++; throw Error('offline') };
    assert.equal((await sampleStatus(profile))[item.key].state, 'ready');
    await run(['add', join(profile,'second.rsn'), '--voice','flute','--public',item.key,'--out',join(profile,'applied.rsn')]);
    assert.equal(requests, 0);
  `,
    ],
    {
      windowsHide: true,
      cwd: join(import.meta.dirname, '..'),
      env: { ...process.env, RSNOTE_PROFILE: profile, FIXTURE: JSON.stringify(item) },
    },
  );
  const saved = JSON.parse(await readFile(join(profile, 'applied.rsn'), 'utf8')).project;
  // Vorbis assigns a fresh stream serial number on each transcode.
  const [{ ogg, ...sample }] = saved.samples;
  const { ogg: before, ...metadata } = first;
  assert.deepEqual(sample, JSON.parse(JSON.stringify({ ...metadata, id: 'flute' })));
  assert.deepEqual(
    await decode(Buffer.from(ogg, 'base64')),
    await decode(Buffer.from(before, 'base64')),
  );
});

test('legacy project originals restore only verified catalog data, without network', async (t) => {
  const { profile, item, calls, load, serve } = await setup(t);
  serve(null);
  const sound = { source: item.source, sha256: item.sha256, original };
  const bad = [
    { ...sound, original: 'AAAA' },
    { ...sound, source: '私人文件' },
    { ...sound, sha256: '0'.repeat(64) },
  ];
  assert.equal((await sampleStatus(profile, bad))[item.key].state, 'missing');
  assert.equal((await sampleStatus(profile, [sound]))[item.key].state, 'ready');
  assert.equal((await load()).original, original);
  assert.deepEqual(calls, []);
});

test('detect corruption, reject failed, oversized and mismatched downloads, preserve other files', async (t) => {
  const { profile, load, state, serve } = await setup(t);
  await load();
  const dir = join(profile, 'public-sounds');
  const file = join(dir, (await readdir(dir))[0]);
  await writeFile(join(dir, 'private.wav'), raw);
  await writeFile(file, 'damaged');
  assert.equal(await state(), 'damaged');
  serve(null);
  await assert.rejects(load(), /offline/);
  serve(Buffer.alloc(sourceLimit + 1));
  await assert.rejects(load(), /过大/);
  serve(Buffer.from('bad'));
  await assert.rejects(load(), /校验/);
  assert.equal(await readFile(file, 'utf8'), 'damaged');
  serve(raw);
  assert.equal((await load()).original, original);
  assert.equal(await state(), 'ready');
  assert.deepEqual(await readFile(join(dir, 'private.wav')), raw);
  assert.equal((await readdir(dir)).length, 2);
});

test('source and digest revisions invalidate independently, rollback remains offline', async (t) => {
  const { profile, item, load, state, serve, calls } = await setup(t);
  const previous = { ...item };
  await load();
  item.source = item.source.replace('1'.repeat(40), '2'.repeat(40));
  assert.equal(await state(), 'outdated');
  serve(null);
  await assert.rejects(load(), /offline/);
  Object.assign(item, previous);
  assert.equal((await load()).original, original);
  const newer = Buffer.from(raw);
  newer[48] ^= 1;
  item.sha256 = hash(newer);
  assert.equal(await state(), 'outdated');
  serve(newer);
  assert.equal((await load()).sha256, item.sha256);
  assert.equal((await readdir(join(profile, 'public-sounds'))).length, 2);
  Object.assign(item, previous);
  serve(null);
  assert.equal((await load()).original, original);
  item.source = 'https://example.org/not-approved';
  await assert.rejects(load(), /来源/);
  assert.equal(calls.length, 3);
});

test('selected layers keep their original bytes and select by exact pitch offline', async (t) => {
  const { profile, item, calls, serve } = await setup(t);
  item.revision = '1'.repeat(40);
  const second = Buffer.from(raw);
  second[62] ^= 1;
  const secondSource = item.source.replace('note.wav', 'forte.wav');
  const otherSource = item.source.replace('note.wav', 'other.wav');
  item.zones = [
    {
      root: 60,
      source: item.source,
      sha256: hash(raw),
      bytes: raw.length,
      layer: { articulation: 'natural', source: item.source, velocity: [0, 0.5] },
    },
    {
      root: 60,
      source: secondSource,
      sha256: hash(second),
      bytes: second.length,
      layer: {
        articulation: 'staccato',
        source: secondSource,
        velocity: [0, 1],
        durationMs: [100, 300],
      },
    },
    {
      root: 62,
      source: otherSource,
      sha256: hash(second),
      bytes: second.length,
      layer: { articulation: 'natural', source: otherSource, velocity: [0, 1] },
    },
  ];
  const onlyNatural = { key: item.key, roots: '60', articulation: 'natural' };
  assert.equal((await cacheSample(profile, onlyNatural)).state, 'partial');
  assert.deepEqual((await sampleStatus(profile))[item.key].cached, [hash(raw)]);
  serve(second);
  await cacheSample(profile, { key: item.key, roots: '60', articulation: 'staccato' });
  serve(null);
  await assert.rejects(
    makePublicInstrument({ id: 'harp', ...onlyNatural, roots: '61' }, profile),
    /缺少实录/,
  );
  const bank = await makePublicInstrument({ id: 'harp', key: item.key, roots: '60' }, profile);
  assert.deepEqual(calls, [item.source, secondSource]);
  assert.deepEqual(
    bank.map((s) => s.original),
    [original, second.toString('base64')],
  );
  assert.equal(bank[0].recordedDurationMs, 125);
  const harp = voices.findIndex((voice) => voice.id === 'harp');
  assert.equal(
    selectRecording(bank, harp, { pitch: 60, velocity: 0.25 }).sample?.sha256,
    hash(raw),
  );
  assert.equal(
    selectRecording(bank, harp, {
      pitch: 60,
      velocity: 0.75,
      articulation: 'staccato',
      durationMs: 200,
    }).sample?.sha256,
    hash(second),
  );
  assert.equal(selectRecording(bank, harp, { pitch: 61, velocity: 0.25 }).kind, 'missing');
});
