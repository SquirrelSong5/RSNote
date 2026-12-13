import { unzipSync } from 'fflate';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readFile, readdir } from 'node:fs/promises';
import { supportCatalog, supportById, supportError, supportFaces } from '../domain/support.ts';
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
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(size > 16 * 1024 * 1024 ? 600000 : 120000),
  });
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
async function sounds(idx) {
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
  return { bank, missing };
}

// Vanilla texture stems in side, top, front order. Shared faces reference the same PNG.
const textureSchema = 1;
const faces = new Map();
function block(id, side = id, top = side, front = side) {
  faces.set(id, [side, top, front]);
}
for (const { block: id } of voices) block(id);
// Circuits use waxed trumpet bases to lock in the oxidation stage.
for (const id of ['copper_block', 'exposed_copper', 'weathered_copper', 'oxidized_copper'])
  block('waxed_' + id, id);
for (const id of ['pumpkin', 'hay_block', 'bone_block']) block(id, id + '_side', id + '_top');
for (const id of [
  'note_block',
  'redstone_block',
  'redstone_lamp',
  'redstone_torch',
  'lever',
  'slime_block',
  'tinted_glass',
  'smooth_stone',
  'cobblestone',
  'stone_bricks',
  'bricks',
  'deepslate_tiles',
  'polished_andesite',
  'andesite',
  'diorite',
  'granite',
  'polished_blackstone',
  'obsidian',
  'bedrock',
  'sea_lantern',
  'diamond_block',
  'lapis_block',
  'coal_block',
  'netherite_block',
  'terracotta',
  'ice',
  'blue_ice',
  'amethyst_block',
  'honeycomb_block',
  'prismarine_bricks',
  'calcite',
])
  block(id);
for (const color of [
  'white',
  'orange',
  'magenta',
  'light_blue',
  'yellow',
  'lime',
  'pink',
  'gray',
  'light_gray',
  'cyan',
  'purple',
  'blue',
  'brown',
  'green',
  'red',
  'black',
]) {
  for (const material of ['wool', 'concrete', 'terracotta', 'stained_glass'])
    block(color + '_' + material);
}
for (const wood of [
  'oak',
  'dark_oak',
  'spruce',
  'birch',
  'jungle',
  'acacia',
  'crimson',
  'warped',
  'mangrove',
  'cherry',
  'bamboo',
  'pale_oak',
]) {
  const planks = wood + '_planks';
  block(planks);
  block(wood + '_button', planks);
  block(wood + '_pressure_plate', planks);
  block(wood + '_slab', planks);
}
for (const id of ['stone', 'polished_blackstone']) {
  block(id + '_button', id);
  block(id + '_pressure_plate', id);
}
block('light_weighted_pressure_plate', 'gold_block');
block('heavy_weighted_pressure_plate', 'iron_block');
block('redstone_wall_torch', 'redstone_torch');
block('redstone_wire', 'redstone_dust_line0');
for (const id of ['repeater', 'comparator']) block(id, 'smooth_stone', id);
for (const id of ['observer', 'furnace']) block(id, id + '_side', id + '_top', id + '_front');
for (const id of ['dispenser', 'dropper']) block(id, 'furnace_side', 'furnace_top', id + '_front');
block('piston', 'piston_side', 'piston_top');
block('sticky_piston', 'piston_side', 'piston_top_sticky');
block('daylight_detector', 'daylight_detector_side', 'daylight_detector_top');
block('hopper', 'hopper_outside', 'hopper_top');
block('smooth_stone_slab', 'smooth_stone_slab_side', 'smooth_stone');
block('smooth_quartz', 'quartz_block_bottom');
block('snow_block', 'snow');
for (const id of ['target', 'honey_block', 'quartz_block']) block(id, id + '_side', id + '_top');
for (const id of ['sandstone', 'red_sandstone']) block(id, id, id + '_top');
for (const id of ['stone', 'cobblestone', 'smooth_quartz', 'sandstone', 'red_sandstone'])
  faces.set(id + '_slab', faces.get(id));
faces.set('stone_brick_slab', faces.get('stone_bricks'));
faces.set('quartz_slab', faces.get('quartz_block'));

for (const item of supportCatalog) faces.set(item.id, item.faces);

const pngPrefix = 'data:image/png;base64,';
function texturePaths(version) {
  const names = new Set();
  for (const [id, defaults] of faces) {
    const item = supportById.get(id);
    if (item && supportError(id, version)) continue;
    for (const name of item ? supportFaces(item, version) : defaults) names.add(name);
  }
  return new Map(
    [...names].map((name) => ['assets/minecraft/textures/block/' + name + '.png', name]),
  );
}
function isPng(url) {
  return (
    typeof url === 'string' &&
    url.length < 175000 &&
    /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(url) &&
    (url.length - pngPrefix.length) % 4 === 0
  );
}
function pack(value) {
  if (Number.isSafeInteger(value) && value > 0) return value;
  if (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((n) => Number.isSafeInteger(n) && n >= 0) &&
    value[0] > 0
  )
    return value;
  return null;
}
function resourceFormat(format) {
  if (typeof format === 'number') return pack(format);
  if (format?.resource_major !== undefined)
    return pack([format.resource_major, format.resource_minor]);
  const resource = format?.resource;
  return pack(resource?.major !== undefined ? [resource.major, resource.minor] : resource);
}
async function download(version, cached) {
  const item = (await versions()).find((v) => v.id === version);
  if (!item) throw Error('请选择受支持的 Java 正式版');
  const meta = JSON.parse(await fetchBytes(item.url, item.sha1));
  if (meta.id !== version) throw Error('资源版本不匹配');
  const audio = cached?.bank
    ? { bank: cached.bank, missing: cached.missing ?? [] }
    : await sounds(meta.assetIndex);
  const client = meta.downloads.client;
  const pngPaths = texturePaths(version);
  const files = unzipSync(
    await fetchBytes(client.url, client.sha1, client.size, 128 * 1024 * 1024),
    {
      filter: (f) => (f.name === 'version.json' || pngPaths.has(f.name)) && f.originalSize < 131072,
    },
  );
  const info = files['version.json'] ? JSON.parse(Buffer.from(files['version.json'])) : {};
  // Early Java releases append a build hash to the version inside the JAR.
  if (info.id !== undefined && String(info.id).replace(/\s*\/\s*[a-f0-9]{32}$/i, '') !== version)
    throw Error('客户端版本不匹配');
  const images = {};
  for (const [path, name] of pngPaths) {
    if (!files[path]) continue;
    const url = pngPrefix + Buffer.from(files[path]).toString('base64');
    if (isPng(url)) images[name] = url;
  }
  const blocks = voices.map(({ block }) => {
    const pair = faces
      .get(block)
      .slice(0, 2)
      .map((name) => images[name]);
    return pair.every(Boolean) ? pair : null;
  });
  return {
    version,
    ...audio,
    blocks,
    textureSchema,
    supportSchema: 1,
    images,
    packVersion: resourceFormat(info.pack_version),
  };
}

async function read(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return null;
  }
}
// Queries are strictly local. In particular, neither selected.json nor media.json
// identifies the project version reliably enough to supply preview assets.
async function versionCache(root, id) {
  if (!valid(id)) return null;
  const data = await read(join(root, 'versions', id + '.json'));
  return data?.version === id ? data : null;
}
/**
 * @param {string} root
 * @param {string | undefined} gameVersion
 * @param {string[]} ids
 * @returns {Promise<Record<string, [string, string, string]>>}
 */
export async function textures(root, gameVersion, ids) {
  const result = {};
  if (!Array.isArray(ids) || !ids.length) return result;
  const data = await versionCache(root, gameVersion);
  if (!data) return result;
  const images = data.textureSchema === textureSchema ? (data.images ?? {}) : {};
  if (!data.textureSchema && Array.isArray(data.blocks)) {
    // Legacy voice slots have two faces. Their front is identical to the side.
    voices.forEach(({ block }, i) => {
      const pair = data.blocks[i];
      if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(isPng)) return;
      const [side, top] = faces.get(block);
      images[side] = pair[0];
      images[top] = pair[1];
    });
  }
  for (const id of new Set(ids)) {
    const item = supportById.get(id);
    if (item && supportError(id, gameVersion)) continue;
    const names = item ? supportFaces(item, gameVersion) : faces.get(id);
    if (!names) continue;
    const urls = names.map((name) => images[name]);
    if (urls.every(isPng)) result[id] = urls;
  }
  return result;
}
/**
 * @param {string} root
 * @param {string | undefined} gameVersion
 * @returns {Promise<number | [number, number] | null>}
 */
export async function packVersion(root, gameVersion) {
  return pack((await versionCache(root, gameVersion))?.packVersion);
}
export async function mediaAt(dir, legacy = dir, game) {
  const local = await read(join(legacy, 'media.json'));
  if (game !== undefined && !valid(game)) throw Error('游戏版本无效');
  const id = game ?? (await read(join(dir, 'versions', 'selected.json')))?.id;
  const selected = await versionCache(dir, id);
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
  if (action === 'use' || action === 'cache' || action === 'refresh') {
    if (!valid(id) && !['local', 'builtin'].includes(id)) throw Error('版本号无效');
    if (valid(id)) {
      const path = join(folder, id + '.json');
      const cached = await versionCache(dir, id);
      if (
        action === 'refresh' ||
        !cached?.bank ||
        cached.textureSchema !== textureSchema ||
        cached.supportSchema !== 1 ||
        !cached.images ||
        !Object.hasOwn(cached, 'packVersion')
      )
        await atomic(path, JSON.stringify(await download(id, cached)));
    }
    if (id === 'local' && !(await read(join(legacy, 'media.json')))?.bank)
      throw Error('尚无本地素材包');
    if (action !== 'use') return { version: id };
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
