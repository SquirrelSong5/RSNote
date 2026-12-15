import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { voices } from '../domain/catalog.js';
import { assets, mediaAt, textures, packVersion } from '../native/minecraft.js';
import { fetchBytes, manifest, transfer, type AssetProgress } from '../native/asset-transfer.ts';

type Files = Map<string, Uint8Array>;
type Jar = Record<string, Uint8Array>;
type PackFormat =
  | number
  | {
      resource?: number | { major: number; minor: number };
      data?: number;
      resource_major?: number;
      resource_minor?: number;
      data_major?: number;
      data_minor?: number;
    };
type Faces = Record<string, [string, string, string]>;

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const top = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64',
);
const url = (bytes: Buffer) => 'data:image/png;base64,' + bytes.toString('base64');
const json = (data: unknown) => Buffer.from(JSON.stringify(data));

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'rsnote-textures-'));
  mkdirSync(join(root, 'versions'));
  const original = globalThis.fetch;
  const requests: string[] = [];
  const files: Files = new Map();
  globalThis.fetch = async (input) => {
    const key = String(input);
    requests.push(key);
    const bytes = files.get(key);
    if (!bytes) throw Error('offline');
    return new Response(new Uint8Array(bytes));
  };
  t.after(() => {
    globalThis.fetch = original;
    rmSync(root, { recursive: true, force: true });
  });
  return { root, requests, files };
}

// Exercise the real manifest, hash verification, filtered ZIP and atomic cache paths.
function serve(files: Files, id: string, format: PackFormat, images: Jar, jarId = id) {
  function file(name: string | null, bytes: Uint8Array) {
    const sha1 = createHash('sha1').update(bytes).digest('hex');
    const url = name
      ? 'https://piston-meta.mojang.com/' + name
      : 'https://resources.download.minecraft.net/' + sha1.slice(0, 2) + '/' + sha1;
    files.set(url, bytes);
    return { url, sha1, hash: sha1, size: bytes.length };
  }
  const jar: Jar = { 'version.json': json({ id: jarId, pack_version: format }) };
  for (const [name, bytes] of Object.entries(images))
    jar['assets/minecraft/textures/block/' + name + '.png'] = bytes;
  const client = file('client.jar', zipSync(jar));
  const assetIndex = file(
    'index',
    json({
      objects: {
        'minecraft/sounds.json': file(
          null,
          json({ 'block.note_block.harp': { sounds: ['note/harp'] } }),
        ),
        'minecraft/sounds/note/harp.ogg': file(null, Buffer.from('OggS')),
      },
    }),
  );
  const meta = file('metadata', json({ id, downloads: { client }, assetIndex }));
  files.set(
    'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
    json({ versions: [{ ...meta, id, type: 'release' }] }),
  );
}

test('材质进度使用实际分块和可比长度，压缩响应不误用传输长度', async (t) => {
  setup(t);
  for (const encoded of [false, true]) {
    const log: AssetProgress[] = [];
    globalThis.fetch = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(30));
            controller.enqueue(new Uint8Array(70));
            controller.close();
          },
        }),
        {
          headers: encoded
            ? { 'content-encoding': 'gzip', 'content-length': '25' }
            : { 'content-length': '100' },
        },
      );
    await fetchBytes(
      manifest,
      undefined,
      undefined,
      undefined,
      transfer((p) => log.push(p), '列表'),
    );
    assert.ok(log.some((p) => p.received === 30));
    assert.equal(log.at(-1).received, 100);
    assert.equal(log.at(-1).total, encoded ? undefined : 100);
  }
});

test('version-specific original faces, instrument bases and offline reuse', async (t) => {
  const { root, files, requests } = setup(t);
  const id = '26.1.2';
  const images: Jar = {
    note_block: png,
    smooth_stone: png,
    repeater: top,
    comparator: top,
    redstone_dust_line0: top,
    redstone_torch: png,
    observer_side: png,
    observer_top: top,
    observer_front: top,
    white_concrete: top,
    redstone_lamp: Buffer.from('broken'),
    quartz_block_side: png,
  };
  for (const { block } of voices) {
    if (['hay_block', 'bone_block', 'pumpkin'].includes(block)) {
      images[block + '_side'] = png;
      images[block + '_top'] = top;
    } else images[block] = png;
  }
  serve(
    files,
    id,
    { data_major: 90, data_minor: 1, resource_major: 84, resource_minor: 0 },
    images,
  );
  const log: AssetProgress[] = [];
  await assets(root, 'cache', id, root, (progress: AssetProgress) => log.push(progress));
  const size = files.get('https://piston-meta.mojang.com/client.jar').length;
  assert.ok(log.some((p) => p.stage === '下载音色' && p.received === 4 && p.total === 4));
  assert.ok(
    log.some((p) => p.stage === '下载客户端 JAR' && p.received === size && p.total === size),
  );
  assert.deepEqual(log.at(-1), { stage: '正在解压材质' });
  files.clear();
  requests.length = 0;
  const status = await assets(root, 'status', undefined);
  assert.ok('version' in status);
  assert.equal(status.version, 'builtin');
  await assets(root, 'use', id);
  assert.deepEqual(await packVersion(root, id), [84, 0]);
  const p = url(png),
    q = url(top);
  const expected: Faces = {
    note_block: [p, p, p],
    repeater: [p, q, p],
    comparator: [p, q, p],
    redstone_wire: [q, q, q],
    redstone_torch: [p, p, p],
    stone_button: [p, p, p],
    observer: [p, q, q],
    white_concrete: [q, q, q],
  };
  assert.deepEqual(
    await textures(root, id, [
      ...Object.keys(expected),
      'quartz_block',
      'redstone_lamp',
      'air',
      '__proto__',
      'constructor',
      'minecraft:stone',
      '../stone',
      'repeater',
    ]),
    expected,
  );
  const all: Faces = await textures(
    root,
    id,
    voices.map((v) => v.block),
  );
  assert.equal(Object.keys(all).length, voices.length);
  assert.deepEqual(all.pumpkin, [p, q, p]);
  for (const { block } of voices.slice(16)) {
    const waxed = 'waxed_' + block;
    assert.deepEqual((await textures(root, id, [waxed]))[waxed], all[block]);
  }
  assert.deepEqual(
    (await mediaAt(root, root, id)).blocks,
    voices.map((v) => all[v.block].slice(0, 2)),
  );
  for (const other of ['1.14', 'builtin', '../26.1.2', undefined]) {
    assert.deepEqual(await textures(root, other, ['note_block']), {});
    assert.equal(await packVersion(root, other), null);
  }
  assert.deepEqual(requests, []);
});

test('old cache is readable offline and upgraded only on explicit request, preserving audio', async (t) => {
  const { root, files, requests } = setup(t);
  const id = '1.14';
  const path = join(root, 'versions', id + '.json');
  const old = json({ version: id, bank: { harp: 'legacy' }, blocks: [[url(png), url(png)]] });
  writeFileSync(path, old);
  assert.deepEqual(await textures(root, id, ['dirt', 'note_block']), {
    dirt: Array(3).fill(url(png)),
  });
  assert.equal(await packVersion(root, id), null);
  assert.deepEqual(requests, []);
  await assert.rejects(assets(root, 'cache', id), /offline/);
  assert.deepEqual(readFileSync(path), old);
  serve(files, id, 4, { note_block: png }, '1.15');
  await assert.rejects(assets(root, 'use', id), /版本不匹配/);
  assert.deepEqual(readFileSync(path), old);
  serve(files, id, 4, { note_block: png, dirt: top }, '1.14 / 5dac5567e13e46bdb0c1d90aa8d8b3f7');
  requests.length = 0;
  const used = await assets(root, 'use', id);
  assert.ok('count' in used);
  assert.equal(used.count, 1);
  assert.equal(requests.length, 3);
  assert.deepEqual((await mediaAt(root, root, id)).bank, { harp: 'legacy' });
  assert.equal(await packVersion(root, id), 4);
  assert.deepEqual(await textures(root, id, ['note_block', 'copper_block']), {
    note_block: Array(3).fill(url(png)),
  });
  writeFileSync(join(root, 'versions', '1.15.json'), readFileSync(path));
  assert.deepEqual(await textures(root, '1.15', ['note_block']), {});
  assert.equal(await packVersion(root, '1.15'), null);
});

test('resource pack format is independent of data pack format and absent values stay null', async (t) => {
  const { root, files, requests } = setup(t);
  const cases: [string, PackFormat, number | [number, number] | null][] = [
    ['1.20', { resource: 15, data: 20 }, 15],
    ['1.21.9', { resource: { major: 69, minor: 1 } }, [69, 1]],
    ['1.21', { data: 48 }, null],
    ['1.21.10', { resource: { major: 69, minor: -1 } }, null],
  ];
  for (const [id, format, expected] of cases) {
    serve(files, id, format, { note_block: png });
    await assets(root, 'cache', id);
    files.clear();
    requests.length = 0;
    await assets(root, 'cache', id);
    assert.deepEqual(await packVersion(root, id), expected);
    assert.deepEqual(requests, []);
  }
});

test('Java 26.2 changes pillar stems and adds sulfur; never read a different version or stem', async (t) => {
  const { root, files } = setup(t);
  for (const id of ['26.1.2', '26.2']) {
    serve(files, id, 12, {
      quartz_pillar: png,
      quartz_pillar_side: top,
      quartz_pillar_top: png,
      sulfur: top,
      exposed_copper: png,
    });
    await assets(root, 'cache', id);
  }
  const ids = ['quartz_pillar', 'sulfur', 'waxed_exposed_copper'];
  const old = await textures(root, '26.1.2', ids);
  const next = await textures(root, '26.2', ids);
  assert.deepEqual(old.quartz_pillar, Array(3).fill(url(png)));
  assert.deepEqual(next.quartz_pillar, [url(top), url(png), url(top)]);
  assert.equal(old.sulfur, undefined);
  assert.deepEqual(next.sulfur, Array(3).fill(url(top)));
  assert.deepEqual(next.waxed_exposed_copper, Array(3).fill(url(png)));
  const path = join(root, 'versions', '26.2.json');
  const data = JSON.parse(readFileSync(path, 'utf8'));
  delete data.images.quartz_pillar_side;
  writeFileSync(path, json(data));
  assert.deepEqual(await textures(root, '26.2', ['quartz_pillar']), {});
  await assets(root, 'refresh', '26.2');
  assert.deepEqual(await textures(root, '26.2', ['quartz_pillar']), {
    quartz_pillar: next.quartz_pillar,
  });
});

test('unversioned local media, broken JSON and incomplete faces do not supply substitutes', async (t) => {
  const { root, requests } = setup(t);
  const id = '26.1.2';
  const path = join(root, 'versions', id + '.json');
  writeFileSync(join(root, 'media.json'), json({ blocks: [[url(png), url(png)]], packVersion: 7 }));
  writeFileSync(path, '{');
  assert.deepEqual(await textures(root, id, ['dirt']), {});
  assert.equal(await packVersion(root, id), null);
  writeFileSync(
    path,
    json({
      version: id,
      blocks: [[url(png), 'data:image/png;base64,AAAA']],
      packVersion: [1, 2, 3],
    }),
  );
  assert.deepEqual(await textures(root, id, ['dirt']), {});
  assert.equal(await packVersion(root, id), null);
  assert.deepEqual(requests, []);
});
