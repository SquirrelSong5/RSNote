import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publicSounds } from '../domain/samples.ts';
import { normalizePublicSound } from '../domain/sample-catalog.ts';
import { voices } from '../domain/catalog.js';
import { makeSample, makePack, readPack } from '../native/samples.ts';
import { publicAudio } from '../native/sample-cache.ts';
import { decode, render } from '../cli/audio.js';

test('catalog has pinned, distinct recordings and carries credits for each library', () => {
  for (const field of ['key', 'title', 'source', 'sha256', 'file'] as const)
    assert.equal(new Set(publicSounds.map((x) => x[field])).size, publicSounds.length, field);
  assert.deepEqual(
    publicSounds.slice(0, 7).map((x) => x.key),
    ['piano', 'cello', 'organ', 'saxophone', 'guitar-acoustic', 'guitar-electric', 'guitar-nylon'],
  );
  const counts = new Map<string, number>();
  for (const x of publicSounds) {
    counts.set(x.provider, (counts.get(x.provider) ?? 0) + 1);
    assert.match(x.key, /^[a-z0-9-]{1,40}$/);
    assert.match(x.sha256, /^[a-f0-9]{64}$/);
    assert.match(x.pitch, /^(非定音|[A-G]♯?[0-9])$/);
    assert.ok(x.category && x.source.length <= 512 && x.license.length <= 512);
    const url = new URL(x.source);
    assert.ok(!url.hash && !url.search && !url.username && !url.password);
    const slug = x.homepage.replace('https://github.com/', '');
    assert.match(slug, /^[\w-]+\/[\w-]+\/tree\/[a-f0-9]{40}$/);
    const prefix =
      x.provider === 'VCSL'
        ? 'https://cdn.jsdelivr.net/gh/' + slug.replace('/tree/', '@')
        : 'https://raw.githubusercontent.com/' + slug.replace('/tree/', '/');
    if (x.provider === 'tonejs-instruments') {
      assert.equal(x.source, prefix + '/samples/' + x.key + '/Fs4.ogg');
      assert.equal(x.file, x.key + '-Fs4.ogg');
      assert.ok(x.license.includes('https://creativecommons.org/licenses/by/3.0/'));
    } else {
      assert.ok(x.source.startsWith(prefix + '/') && x.source.endsWith('.wav'));
      assert.equal(x.file, x.key + '.wav');
      assert.ok(x.license.includes('https://creativecommons.org/publicdomain/zero/1.0/'));
    }
  }
  assert.deepEqual(Object.fromEntries(counts), {
    'tonejs-instruments': 7,
    'VSCO 2 CE': 23,
    VCSL: 28,
  });
});

test('only the new CC0 mixes get peak normalization', () => {
  for (const x of publicSounds) {
    const mix = Float32Array.of(-0.01, 0, 0.005);
    normalizePublicSound(x.key, mix);
    assert.deepEqual(
      mix,
      x.file.endsWith('.wav') ? Float32Array.of(-0.7, 0, 0.35) : Float32Array.of(-0.01, 0, 0.005),
    );
  }
  assert.throws(() => normalizePublicSound('vsco-horn', new Float32Array(10)), /静音/);
});

test(
  'live catalog downloads, offline slot previews and pack round trip',
  { skip: process.env.RSNOTE_TEST_PUBLIC_SOUNDS !== '1' },
  async (t) => {
    const profile = await mkdtemp(join(tmpdir(), 'rsnote-catalog-'));
    const original = globalThis.fetch;
    t.after(async () => {
      globalThis.fetch = original;
      await rm(profile, { recursive: true, force: true });
    });
    for (let i = 0; i < publicSounds.length; i += 4)
      await Promise.all(publicSounds.slice(i, i + 4).map((x) => publicAudio(x, profile)));
    globalThis.fetch = async () => {
      throw Error('offline');
    };
    for (const [n, x] of publicSounds.entries()) {
      const i = n % 16,
        id = voices[i].id;
      const sample = await makeSample({ id, key: x.key }, profile);
      assert.equal(sample.sha256, x.sha256);
      assert.equal(sample.file, x.file);
      const project = { name: 'Test', gameVersion: '26.1.2', tracks: [], samples: [sample] };
      const [restored] = await readPack(makePack(project));
      assert.equal(restored.id, id);
      assert.equal(restored.source, x.source);
      assert.equal(restored.license, x.license);
      assert.equal(restored.ogg, sample.ogg);
      const wav = await render([{ i, k: 12, t: 0, a: 1 }], project, {}, 0, 150);
      const { data } = await decode(wav);
      assert.ok(
        data.some((value) => Math.abs(value) > 0.01),
        x.key,
      );
    }
  },
);
