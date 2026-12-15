import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publicSounds } from '../domain/samples.ts';
import { legacyPublicSounds, normalizePublicSound } from '../domain/sample-catalog.ts';
import { validRecordingLayer } from '../domain/recording-layers.ts';
import { iowaArchiveByteLimit, iowaArchiveEntry, iowaSounds } from '../domain/sample-recordings-iowa.ts';
import { publicZones } from '../domain/recorded-public-sound.ts';
import { cacheSample, publicAudio, sampleStatus } from '../native/sample-cache.ts';
import { compareInstrument, oldSax } from './public-comparison.ts';

test('every pitched instrument has distinct pinned roots, percussion has no invented root', () => {
  const hashes = new Set<string>();
  assert.equal(legacyPublicSounds.filter((x) => x.unpitched).length, 17);
  for (const item of legacyPublicSounds) {
    if (item.unpitched) {
      assert.equal(item.pitch, '非定音');
      assert.equal(item.zones, undefined);
    } else {
      assert.ok(item.zones?.length >= 5, item.key);
      assert.ok(item.zones.some((z) => z.source === item.source && z.sha256 === item.sha256));
      let last = -1;
      for (const z of item.zones) {
        assert.ok(Number.isInteger(z.root) && z.root > last && z.root <= 127);
        assert.ok(z.source.includes(item.homepage.split('/').at(-1)));
        last = z.root;
      }
    }
    for (const z of item.zones ?? [item]) {
      assert.match(z.sha256, /^[0-9a-f]{64}$/);
      assert.ok(!hashes.has(z.sha256));
      hashes.add(z.sha256);
    }
  }
  assert.equal(hashes.size, 424);
});

test('catalog has pinned, distinct recordings and carries credits for each library', () => {
  for (const field of ['key', 'title', 'source', 'sha256', 'file'] as const)
    assert.equal(
      new Set(legacyPublicSounds.map((x) => x[field])).size,
      legacyPublicSounds.length,
      field,
    );
  assert.deepEqual(
    publicSounds.slice(0, 7).map((x) => x.key),
    ['piano', 'cello', 'organ', 'saxophone', 'guitar-acoustic', 'guitar-electric', 'guitar-nylon'],
  );
  const counts = new Map<string, number>();
  for (const x of legacyPublicSounds) {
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
      x.provider === 'VCSL' && x.key !== 'saxophone'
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
    'tonejs-instruments': 6,
    'VSCO 2 CE': 23,
    VCSL: 29,
  });
});

test('only the new CC0 mixes get peak normalization', () => {
  for (const x of legacyPublicSounds) {
    const mix = Float32Array.of(-0.01, 0, 0.005);
    normalizePublicSound(x.key, mix);
    assert.deepEqual(
      mix,
      x.file.endsWith('.wav') ? Float32Array.of(-0.7, 0, 0.35) : Float32Array.of(-0.01, 0, 0.005),
    );
  }
  assert.throws(() => normalizePublicSound('vsco-horn', new Float32Array(10)), /静音/);
});

test('layered catalog records exact keys, checksums, source sizes and attribution', () => {
  assert.equal(new Set(publicSounds.map((item) => item.key)).size, publicSounds.length);
  const recorded = publicSounds.filter((item) => item.revision);
  assert.ok(recorded.length > 0);
  for (const item of recorded) {
    assert.ok(item.homepage.startsWith('https://') && item.licenseUrl.startsWith('https://'));
    const digests = new Set();
    for (const zone of item.zones) {
      assert.ok(Number.isInteger(zone.root) && zone.root >= 0 && zone.root <= 127);
      assert.match(zone.sha256, /^[0-9a-f]{64}$/);
      assert.ok(!digests.has(zone.sha256), zone.source);
      digests.add(zone.sha256);
      const limit = iowaArchiveEntry(zone.sha256, zone.source) ? iowaArchiveByteLimit : 4 * 1024 * 1024;
      assert.ok(zone.bytes > 0 && zone.bytes <= limit);
      assert.ok(validRecordingLayer(zone.layer), zone.source);
      assert.equal(zone.layer.source, zone.source);
    }
  }
});

test('Iowa exposes only the confirmed keys and distinguishes its three real dynamics', () => {
  const [iowa] = iowaSounds;
  assert.ok(iowa.requireRoots);
  const forte = iowa.zones.filter((zone) => zone.layer.velocity[1] === 1);
  assert.deepEqual(forte.map((zone) => zone.root).sort((a, b) => a - b),
    Array.from({ length: 87 }, (_, index) => index + 22).filter((root) => root !== 23));
  assert.equal(new Set(forte.map((zone) => zone.sha256)).size, 86);
  assert.equal(new Set(iowa.zones.map((zone) => zone.root)).size, 87);
  assert.equal(iowa.zones.length, 257);
  const missing = (velocity: number) => Array.from({ length: 88 }, (_, i) => i + 21)
    .filter((root) => !iowa.zones.some((zone) =>
      zone.root === root && zone.layer.velocity[0] <= velocity && zone.layer.velocity[1] >= velocity));
  assert.deepEqual(missing(0.2), [21, 24]);
  assert.deepEqual(missing(0.5), [21, 22, 108]);
  assert.deepEqual(missing(0.85), [21, 23]);
  assert.equal(iowa.zones.filter((zone) => zone.root === 60).length, 3);
  assert.equal(publicZones(iowa.zones, { roots: '60', velocity: 0.5 }).length, 1);
  assert.throws(() => publicZones(iowa.zones, { roots: '21', velocity: 0.85 }), /缺少实录/);
});

test(
  'live catalog downloads, offline slot previews and pack round trip',
  { skip: process.env.RSNOTE_TEST_PUBLIC_SOUNDS !== '1' },
  async (t) => {
    const profile = await mkdtemp(join(tmpdir(), 'rsnote-catalog-'));
    const original = globalThis.fetch;
    t.after(async () => {
      globalThis.fetch = original;
      if (process.env.RSNOTE_KEEP_COMPARISONS === '1') console.log(profile);
      else await rm(profile, { recursive: true, force: true });
    });
    for (let i = 0; i < legacyPublicSounds.length; i += 3)
      await Promise.all(legacyPublicSounds.slice(i, i + 3).map((x) => cacheSample(profile, x.key)));
    const statuses = await sampleStatus(profile);
    assert.ok(legacyPublicSounds.every((item) => statuses[item.key].state === 'ready'));
    await publicAudio({ ...publicSounds.find((x) => x.key === 'saxophone'), ...oldSax }, profile);
    globalThis.fetch = async () => {
      throw Error('offline');
    };
    for (const item of legacyPublicSounds)
      await writeFile(
        join(profile, item.key + '.json'),
        JSON.stringify(await compareInstrument(item, profile, profile)),
      );
  },
);
