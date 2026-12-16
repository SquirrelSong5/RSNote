import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { hash } from './storage.js';

export const fileKey = (path: string) =>
  hash(process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path));

type Version = {
  root: string;
  digest: string;
  at: number;
  session?: string;
};

async function readEntry(dir: string, id: string) {
  try {
    const entry = JSON.parse(await readFile(join(dir, id + '.json'), 'utf8'));
    if (typeof entry.path === 'string' && fileKey(entry.path) === id) return entry;
  } catch {
    /* Missing or damaged records cannot establish a relationship. */
  }
}

export async function priorVersion(
  dir: string,
  id: string,
  digest: string,
): Promise<Version | undefined> {
  const v = (await readEntry(dir, id))?.version;
  if (v?.digest === digest && /^[a-f0-9]{64}$/.test(v?.root)) return v;
}

// A copied file or a reused document UUID cannot join a family on its own.
export async function versionFor(
  dir: string,
  source: string,
  expected: string,
  digest: string,
  session?: string,
): Promise<Version> {
  const id = fileKey(source);
  const parent = await priorVersion(dir, id, expected);
  return { root: parent?.root ?? hash(id + expected), digest, session, at: Date.now() };
}

export async function latestVersion(
  dir: string,
  link: { path: string; digest: string },
  since: number,
  session?: string,
) {
  const id = fileKey(link.path);
  const current = await priorVersion(dir, id, link.digest);
  const root = current?.root ?? hash(id + link.digest);
  let latest: { id: string; path: string; version: Version } | undefined;
  for (const name of await readdir(dir)) {
    if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
    const target = name.slice(0, -5);
    if (id === target) continue;
    const entry = await readEntry(dir, target);
    const v: Version = entry?.version;
    if (
      v?.root !== root ||
      !Number.isSafeInteger(v.at) ||
      v.at <= since ||
      v.at > Date.now() ||
      (session && v.session !== session) ||
      (latest && latest.version.at >= v.at)
    )
      continue;
    latest = { id: target, path: entry.path, version: v };
  }
  return latest;
}
