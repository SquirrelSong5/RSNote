import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { publicSounds, sourceLimit, type Sample } from '../domain/samples.ts';
import { atomic, hash } from './storage.js';

type Sound = (typeof publicSounds)[number];
export type LegacySound = Pick<Sample, 'source' | 'sha256' | 'original'>;
export type DownloadStatus = {
  state: 'ready' | 'missing' | 'damaged' | 'outdated';
  sha256?: string;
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
        /^\/gh\/[^/]+\/[^/]+@[a-f0-9]{40}\//.test(url.pathname))
    ) ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  )
    throw Error('公共音色来源或校验信息无效');
  return key + '.' + hash(JSON.stringify([source, sha256])) + '.bin';
}

async function read(path: string, item: Sound) {
  try {
    const info = await lstat(path);
    if (info.isFile() && info.size && info.size <= sourceLimit) {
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
      sample?.source !== item.source ||
      sample.sha256 !== item.sha256 ||
      typeof sample.original !== 'string' ||
      sample.original.length > Math.ceil(sourceLimit / 3) * 4
    )
      continue;
    const data = Buffer.from(sample.original, 'base64');
    if (data.length && data.length <= sourceLimit && hash(data) === item.sha256) return data;
  }
}

export async function sampleStatus(profile: string, list: LegacySound[] = []) {
  const folder = directory(profile);
  const names = await readdir(folder).catch((e) => {
    if (e.code !== 'ENOENT') throw e;
    return [] as string[];
  });
  const result: Record<string, DownloadStatus> = {};
  for (const item of publicSounds) {
    const file = filename(item);
    const path = join(folder, file);
    let data = names.includes(file) ? await read(path, item) : undefined;
    if (!data) {
      const original = embedded(item, list);
      if (original) {
        await atomic(path, original);
        data = original;
      }
    }
    const older = names.some((n) => n.startsWith(item.key + '.') && /\.[a-f0-9]{64}\.bin$/.test(n));
    result[item.key] = data
      ? { state: 'ready', sha256: item.sha256 }
      : { state: data === null ? 'damaged' : older ? 'outdated' : 'missing' };
  }
  return result;
}

async function download(item: Sound) {
  const res = await fetch(item.source, { signal: AbortSignal.timeout(20000), redirect: 'error' });
  if (!res.ok || !res.body) throw Error('下载失败 HTTP ' + res.status);
  const parts = [];
  let total = 0;
  for await (const part of res.body) {
    if ((total += part.length) > sourceLimit) throw Error('音色过大');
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

// Download-only requests don't need a project slot, transcoding or audio IPC.
export async function cacheSample(profile: string, key: string): Promise<DownloadStatus> {
  const item = publicSounds.find((s) => s.key === key);
  if (!item) throw Error('公共音色不存在');
  await publicAudio(item, profile);
  return { state: 'ready', sha256: item.sha256 };
}
