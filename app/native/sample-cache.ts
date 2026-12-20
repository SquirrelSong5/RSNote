import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { publicSounds, sourceLimit, type Sample } from '../domain/samples.ts';
import {
  publicZones,
  type PublicDownloadRequest,
  type PublicSelection,
} from '../domain/recorded-public-sound.ts';
import type { PublicZone } from '../domain/sample-catalog.ts';
import { atomic, hash } from './storage.js';
import { iowaArchiveEntry } from '../domain/sample-recordings-iowa.ts';

type Sound = (typeof publicSounds)[number];
export type LegacySound = Pick<Sample, 'source' | 'sha256' | 'original'>;
export type DownloadStatus = {
  state: 'ready' | 'missing' | 'damaged' | 'outdated' | 'partial';
  sha256?: string;
  cached?: string[];
};
const pending = new Map<string, Promise<Buffer>>();
const directory = (profile: string) => join(profile, 'public-sounds');

// The directory is the index. A pinned source URL contains its revision. Each
// revision has its own file, so failed updates never replace an older version.
function filename({ key, source, sha256 }: Sound) {
  const url = new URL(source);
  if (
    !/^[a-z0-9-]{1,40}$/.test(key) ||
    !/^[0-9a-f]{64}$/.test(sha256) ||
    !(
      (url.origin === 'https://raw.githubusercontent.com' &&
        /^\/[^/]+\/[^/]+\/[a-f0-9]{40}\//.test(url.pathname)) ||
      (url.origin === 'https://cdn.jsdelivr.net' &&
        /^\/gh\/[^/]+\/[^/]+@[a-f0-9]{40}\//.test(url.pathname)) ||
      (url.origin === 'https://bigsoundbank.com' &&
        /^\/UPLOAD\/bwf-en\/\d+\.wav$/.test(url.pathname)) ||
      (url.origin === 'https://cdn.freesound.org' &&
        /^\/previews\/\d+\/\d+_\d+-hq\.mp3$/.test(url.pathname)) ||
      iowaArchiveEntry(sha256, source)
    ) ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  )
    throw Error('公共音色来源或校验信息无效');
  return key + '.' + hash(JSON.stringify([source, sha256])) + '.bin';
}

const limit = (item: Sound) => iowaArchiveEntry(item.sha256, item.source)?.bytes ?? sourceLimit;

async function read(path: string, item: Sound) {
  try {
    const info = await lstat(path);
    if (info.isFile() && info.size && info.size <= limit(item)) {
      const data = await readFile(path);
      if (hash(data) === item.sha256) return data;
    }
    return null;
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    return undefined;
  }
}

// Older builds embedded downloads only in the project. Never import its
// converted audio or trust its digest without checking the original bytes.
function embedded(item: Sound, list: LegacySound[]) {
  for (const sample of list) {
    if (
      // 1.9.12 and earlier saved Iowa originals with a mirror URL. The bytes are the same.
      (sample?.source !== item.source && !iowaArchiveEntry(sample?.sha256, sample?.source)) ||
      sample.sha256 !== item.sha256 ||
      typeof sample.original !== 'string' ||
      sample.original.length > Math.ceil(limit(item) / 3) * 4
    )
      continue;
    const data = Buffer.from(sample.original, 'base64');
    if (data.length && data.length <= limit(item) && hash(data) === item.sha256) return data;
  }
}

export function selectedRecordings(
  item: Sound,
  selection?: PublicSelection,
): PublicZone[] | undefined {
  if (item.requireRoots && !selection?.roots?.trim())
    throw Error('请为 Iowa 原档指定 MIDI 单键或范围');
  if (item.revision) return publicZones(item.zones ?? [], selection);
  if (selection?.roots || selection?.articulation || selection?.velocity !== undefined)
    throw Error('该旧版音色按原音区组下载');
  return item.zones;
}

export async function sampleStatus(profile: string, list: LegacySound[] = []) {
  const folder = directory(profile);
  const names = await readdir(folder).catch((e) => {
    if (e.code !== 'ENOENT') throw e;
    return [] as string[];
  });
  const present = new Set(names);
  const result: Record<string, DownloadStatus> = {};
  for (const instrument of publicSounds) {
    let complete = true;
    let damaged = false;
    const cached: string[] = [];
    const files = instrument.zones?.map((zone) => ({ ...instrument, ...zone })) ?? [instrument];
    for (const item of files) {
      const file = filename(item);
      const path = join(folder, file);
      let data = present.has(file) ? await read(path, item) : undefined;
      if (!data) {
        const original = embedded(item, list);
        if (original) {
          await atomic(path, original);
          data = original;
        }
      }
      if (!data) complete = false;
      else if (instrument.revision) cached.push(item.sha256);
      if (data === null) damaged = true;
    }
    const older = names.some(
      (n) => n.startsWith(instrument.key + '.') && /\.[a-f0-9]{64}\.bin$/.test(n),
    );
    result[instrument.key] = complete
      ? { state: 'ready', sha256: instrument.sha256 }
      : { state: damaged ? 'damaged' : cached.length ? 'partial' : older ? 'outdated' : 'missing' };
    if (instrument.revision) result[instrument.key].cached = cached;
  }
  return result;
}

async function download(item: Sound) {
  const signedRedirect =
    iowaArchiveEntry(item.sha256, item.source) && new URL(item.source).origin === 'https://huggingface.co';
  // The college serves about 50 KB/s per file, and its largest piano notes are 13 MB.
  const college = new URL(item.source).origin === 'https://theremin.music.uiowa.edu';
  const signal = AbortSignal.timeout(college ? 900_000 : signedRedirect ? 60_000 : 20_000);
  let res = await fetch(item.source, { signal, redirect: signedRedirect ? 'manual' : 'error' });
  if (signedRedirect && [301, 302, 307, 308].includes(res.status)) {
    const location = res.headers.get('location');
    if (!location) throw Error('Iowa 音源缺少下载地址');
    const url = new URL(location);
    if (url.origin !== 'https://us.aws.cdn.hf.co' || !url.pathname.startsWith('/xet-bridge-us/') ||
      url.username || url.password || url.hash)
      throw Error('Iowa 音源下载地址无效');
    await res.body?.cancel();
    res = await fetch(url, { signal, redirect: 'error' });
  }
  if (!res.ok || !res.body) throw Error('下载失败 HTTP ' + res.status);
  const parts = [];
  let total = 0;
  const max = limit(item);
  for await (const part of res.body) {
    if ((total += part.length) > max) throw Error('音色过大');
    parts.push(part);
  }
  const raw = Buffer.concat(parts);
  if (!total || hash(raw) !== item.sha256) throw Error('公共音色 SHA-256 校验失败，请重试');
  return raw;
}

export async function publicAudio(item: Sound, profile?: string, list: LegacySound[] = []) {
  const file = filename(item);
  if (!profile) return download(item);
  const path = join(directory(profile), file);
  const active = pending.get(path);
  if (active) return active;
  const load = async () => {
    const cached = await read(path, item);
    if (cached) return cached;
    const raw = embedded(item, list) ?? (await download(item));
    await atomic(path, raw);
    return raw;
  };
  const task = load();
  pending.set(path, task);
  try {
    return await task;
  } finally {
    pending.delete(path);
  }
}

async function* instrumentBatches(
  item: Sound,
  zones: PublicZone[] | undefined,
  profile?: string,
  list?: LegacySound[],
) {
  const files = zones?.map((zone) => ({ ...item, ...zone })) ?? [item];
  for (let i = 0; i < files.length; i += 3) {
    yield await Promise.all(files.slice(i, i + 3).map((file) => publicAudio(file, profile, list)));
  }
}

export async function instrumentAudio(
  item: Sound,
  profile?: string,
  list?: LegacySound[],
  zones = item.zones,
) {
  const buffers: Buffer[] = [];
  for await (const batch of instrumentBatches(item, zones, profile, list)) buffers.push(...batch);
  return buffers;
}

// Download-only requests don't need a project slot, transcoding or audio IPC.
export async function cacheSample(
  profile: string,
  request: string | PublicDownloadRequest,
): Promise<DownloadStatus> {
  const { key, ...selection } = typeof request === 'string' ? { key: request } : request;
  const item = publicSounds.find((s) => s.key === key);
  if (!item) throw Error('公共音色不存在');
  const zones = selectedRecordings(item, selection);
  for await (const _ of instrumentBatches(item, zones, profile)) {
    // Each verified batch is already cached on disk.
  }
  if (item.revision) return (await sampleStatus(profile))[key];
  return { state: 'ready', sha256: item.sha256 };
}
