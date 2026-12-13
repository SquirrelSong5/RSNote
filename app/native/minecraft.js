import { unzipSync } from 'fflate';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readFile, readdir } from 'node:fs/promises';
import { voices } from '../domain/catalog.js';
import { atomic } from './storage.js';

const manifest = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const valid = (v) =>
  typeof v === 'string' && /^(1\.(1[4-9]|2[01])|2[6-9]\.\d{1,2})(\.\d{1,2})?$/.test(v);
async function fetchBytes(url, sha, size, limit = 8 * 1024 * 1024) {
  if (
    !/^https:\/\/(piston-meta\.mojang\.com|piston-data\.mojang\.com|resources\.download\.minecraft\.net)\//.test(
      url,
    ) ||
    size > limit ||
    (url !== manifest && !/^[a-f0-9]{40}$/.test(sha))
  )
    throw Error('资源地址或摘要无效');
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw Error('官方资源请求失败 ' + response.status);
  const chunks = [];
  let total = 0;
  for await (const part of response.body) {
    total += part.length;
    if (total > limit) throw Error('资源过大');
    chunks.push(part);
  }
  const data = Buffer.concat(chunks);
  if ((size && total !== size) || (sha && createHash('sha1').update(data).digest('hex') !== sha))
    throw Error('资源校验失败，请重试');
  return data;
}
async function versions() {
  const data = JSON.parse(await fetchBytes(manifest));
  return data.versions.filter((v) => v.type === 'release' && valid(v.id));
}
async function download(version) {
  const item = (await versions()).find((v) => v.id === version);
  if (!item) throw Error('请选择受支持的 Java 正式版');
  const meta = JSON.parse(await fetchBytes(item.url, item.sha1));
  const idx = meta.assetIndex,
    client = meta.downloads.client;
  const { objects } = JSON.parse(await fetchBytes(idx.url, idx.sha1, idx.size, 32 * 1024 * 1024));
  function object(name) {
    const { hash, size } = objects['minecraft/' + name] ?? {};
    if (!hash) throw Error('官方索引缺少 ' + name);
    return fetchBytes(
      'https://resources.download.minecraft.net/' + hash.slice(0, 2) + '/' + hash,
      hash,
      size,
    );
  }
  const events = JSON.parse(await object('sounds.json'));
  const bank = {},
    missing = [];
  for (let j = 0; j < voices.length; j += 4) {
    await Promise.all(
      voices.slice(j, j + 4).map(async ({ id }) => {
        const s = events['block.note_block.' + id]?.sounds[0];
        if (!s) {
          missing.push(id);
          return;
        }
        const data = await object('sounds/' + (s.name ?? s).replace(/^minecraft:/, '') + '.ogg');
        if (data.toString('ascii', 0, 4) !== 'OggS') throw Error('无效音频');
        bank[id] = data.toString('base64');
      }),
    );
  }
  if (!bank.harp) throw Error('该版本缺少基础音色');
  const paths = voices.map(({ block }) =>
    ['side', 'top'].map(
      (face) =>
        'assets/minecraft/textures/block/' +
        block +
        (['pumpkin', 'hay_block', 'bone_block'].includes(block) ? '_' + face : '') +
        '.png',
    ),
  );
  const names = new Set(paths.flat());
  const textures = unzipSync(
    await fetchBytes(client.url, client.sha1, client.size, 128 * 1024 * 1024),
    { filter: (f) => names.has(f.name) && f.originalSize < 131072 },
  );
  const blocks = paths.map((pair) =>
    pair.every((key) => textures[key])
      ? pair.map((key) => 'data:image/png;base64,' + Buffer.from(textures[key]).toString('base64'))
      : null,
  );
  return { version, bank, missing, blocks };
}
async function read(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return null;
  }
}
export async function mediaAt(dir, legacy = dir, game) {
  const local = await read(join(legacy, 'media.json'));
  if (game !== undefined && !valid(game)) throw Error('游戏版本无效');
  const id = game ?? (await read(join(dir, 'versions', 'selected.json')))?.id;
  const selected = valid(id) ? await read(join(dir, 'versions', id + '.json')) : null;
  const source = selected ?? ((!game || game === '26.1.2') && id !== 'builtin' ? local : null);
  const blocks = voices.map((_, i) => {
    const pair = source?.blocks?.[i];
    return Array.isArray(pair) &&
      pair.length === 2 &&
      pair.every((x) => typeof x === 'string' && /^data:image\/png;base64,[\w+/=]+$/.test(x))
      ? pair
      : null;
  });
  return {
    // Only older projects with ref.sample need the legacy reference audio.
    ref: local?.ref,
    peaks: local?.peaks,
    bank: source?.bank ?? null,
    blocks,
    version: selected?.version ?? (source?.bank ? 'local' : 'builtin'),
    missing: source?.missing ?? [],
  };
}
export async function assets(dir, action, id, legacy = dir) {
  const folder = join(dir, 'versions');
  if (action === 'list') return (await versions()).map((v) => v.id);
  if (action === 'use' || action === 'cache') {
    if (!valid(id) && !['local', 'builtin'].includes(id)) throw Error('版本号无效');
    if (valid(id)) {
      const path = join(folder, id + '.json');
      if (!(await read(path))?.bank) await atomic(path, JSON.stringify(await download(id)));
    }
    if (id === 'local' && !(await read(join(legacy, 'media.json')))?.bank)
      throw Error('尚无本地素材包');
    if (action === 'cache') return { version: id };
    await atomic(join(folder, 'selected.json'), JSON.stringify({ id }));
  } else if (action !== 'status') throw Error('请指定 list、status 或 use');
  const data = await mediaAt(dir, legacy);
  const cached = (await readdir(folder).catch(() => []))
    .filter((n) => n.endsWith('.json') && valid(n.slice(0, -5)))
    .map((n) => n.slice(0, -5));
  return {
    version: data.version,
    cached,
    local: !!(await read(join(legacy, 'media.json')))?.bank,
    missing: data.missing,
    count: Object.keys(data.bank ?? {}).length,
  };
}
