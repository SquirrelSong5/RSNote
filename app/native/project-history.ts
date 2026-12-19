// 「文件 → 历史版本」的数据来源。桌面保存和自动备份的快照存在应用目录，
// 不在工程文件旁新建文件夹。列表同时读取已有的 .rsn.history、.rsn.bak 和本机自动备份。
import { lstat, mkdir, readdir, readFile, rm, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { validate, validId } from '../domain/validate.js';
import { all } from '../domain/score.js';
import { fileKey } from './cli-versions.ts';
import { atomic, hash } from './storage.js';

export type VersionKind = 'save' | 'file' | 'cli' | 'bak' | 'autosave';
export type VersionEntry = {
  id: string;
  kind: VersionKind;
  at: number;
  name: string;
  tracks: number;
  notes: number;
};
export type VersionScope = {
  profile: string;
  // 已保存的工程给出文件路径，从未保存的工程只有本机编号。
  path?: string;
  id?: string;
};
type Candidate = { kind: VersionKind; at: number; file: string; gz: boolean; digest?: string };

const keep = 50;
const shown = 60;
const maxBytes = 128 * 1024 * 1024;
const named = /^(\d{1,15})-(save|file|autosave)-([a-f0-9]{64})\.gz$/;
// 同一内容出现在多处时，保留最能说明来历的那一条。
const rank: Record<VersionKind, number> = { save: 0, cli: 1, bak: 2, file: 3, autosave: 4 };

const store = (profile: string) => join(profile, 'history');
export const versionKey = (scope: { path?: string; id?: string }) => {
  if (scope.path) return fileKey(scope.path);
  if (!validId(scope.id)) throw Error('工程编号无效');
  return 'draft-' + scope.id;
};
const sameFile = (a: string, b: string) => fileKey(a) === fileKey(b);

async function info(path: string) {
  try {
    return await lstat(path);
  } catch {
    return undefined;
  }
}
async function names(dir: string) {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}
async function bytesOf(c: Candidate) {
  const s = await info(c.file);
  if (!s?.isFile() || s.size > maxBytes + 1048576) return;
  const raw = await readFile(c.file);
  return c.gz ? gunzipSync(raw, { maxOutputLength: maxBytes }) : raw;
}
const parse = (raw: Buffer) =>
  validate(JSON.parse(raw.toString('utf8').replace(/^﻿/, '')));

// 记录一份快照。相同内容只存一次，每个工程最多保留 50 份。
export async function recordVersion(
  scope: VersionScope,
  kind: 'save' | 'file' | 'autosave',
  bytes: Buffer | string,
  at = Date.now(),
) {
  const raw = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (raw.length > maxBytes) return;
  parse(raw);
  const dir = join(store(scope.profile), versionKey(scope));
  const digest = hash(raw);
  const list = (await names(dir)).filter((n) => named.test(n));
  if (list.some((n) => n.endsWith('-' + digest + '.gz'))) return;
  await mkdir(dir, { recursive: true });
  await atomic(join(dir, `${at}-${kind}-${digest}.gz`), gzipSync(raw, { level: 1 }));
  const old = [...list, `${at}-${kind}-${digest}.gz`]
    .sort((a, b) => +b.split('-')[0] - +a.split('-')[0])
    .slice(keep);
  for (const n of old) await unlink(join(dir, n)).catch(() => {});
}

// 永久删除从未保存的工程时，一并清掉它的快照。
export async function dropVersions(profile: string, id: string) {
  if (!validId(id)) return;
  await rm(join(store(profile), 'draft-' + id), { recursive: true, force: true });
}

async function candidates(scope: VersionScope): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const dir = join(store(scope.profile), versionKey(scope));
  for (const n of await names(dir)) {
    const m = named.exec(n);
    if (m) out.push({ kind: m[2] as VersionKind, at: +m[1], file: join(dir, n), gz: true, digest: m[3] });
  }
  if (scope.path) {
    const history = scope.path + '.history';
    try {
      const index = JSON.parse(await readFile(join(history, 'index.json'), 'utf8'));
      const seen = new Set<string>();
      for (const state of Array.isArray(index.states) ? index.states : [])
        for (const e of Array.isArray(state?.list) ? state.list : []) {
          if (typeof e?.digest !== 'string' || !/^[a-f0-9]{64}$/.test(e.digest) || seen.has(e.digest))
            continue;
          seen.add(e.digest);
          const file = join(history, e.digest + '.gz');
          const s = await info(file);
          if (s?.isFile()) out.push({ kind: 'cli', at: s.mtimeMs, file, gz: true, digest: e.digest });
        }
    } catch {
      /* 没有命令行历史，或历史损坏：其余来源照常列出。 */
    }
    const bak = await info(scope.path + '.bak');
    if (bak?.isFile()) out.push({ kind: 'bak', at: bak.mtimeMs, file: scope.path + '.bak', gz: false });
    // 同一文件以前打开时留下的自动备份（例如从列表移除后又从磁盘打开）。
    const drafts = join(scope.profile, 'drafts');
    for (const n of await names(drafts)) {
      const m = /^([-a-f0-9]+)\.rsn$/i.exec(n);
      if (!m || !validId(m[1]) || m[1] === scope.id) continue;
      try {
        const link = JSON.parse(await readFile(join(scope.profile, 'locations', m[1] + '.json'), 'utf8'));
        const path = typeof link === 'string' ? link : link?.path;
        if (typeof path !== 'string' || !sameFile(path, scope.path)) continue;
        const s = await info(join(drafts, n));
        if (s?.isFile()) out.push({ kind: 'autosave', at: s.mtimeMs, file: join(drafts, n), gz: false });
      } catch {
        /* 未关联文件的备份不属于这个工程。 */
      }
    }
  }
  return out.sort((a, b) => b.at - a.at || rank[a.kind] - rank[b.kind]);
}

async function resolveAll(scope: VersionScope) {
  let current: string | undefined;
  if (scope.path) {
    const s = await info(scope.path);
    if (s?.isFile() && s.size <= maxBytes) current = hash(await readFile(scope.path));
  }
  const best = new Map<string, { c: Candidate; raw: Buffer; doc: any }>();
  for (const c of await candidates(scope)) {
    if (best.size >= shown) break;
    if (c.digest && (c.digest === current || best.has(c.digest))) {
      const prior = best.get(c.digest);
      if (prior && rank[c.kind] < rank[prior.c.kind]) prior.c = { ...c, at: prior.c.at };
      continue;
    }
    try {
      const raw = await bytesOf(c);
      if (!raw) continue;
      const digest = hash(raw);
      if (digest === current) continue;
      const prior = best.get(digest);
      if (prior) {
        if (rank[c.kind] < rank[prior.c.kind]) prior.c = { ...c, at: prior.c.at };
        continue;
      }
      best.set(digest, { c, raw, doc: parse(raw) });
    } catch {
      /* 损坏的快照不进列表。 */
    }
  }
  return best;
}

export async function listVersions(scope: VersionScope): Promise<VersionEntry[]> {
  const list: VersionEntry[] = [];
  for (const [digest, { c, doc }] of await resolveAll(scope))
    list.push({
      id: digest.slice(0, 16),
      kind: c.kind,
      at: Math.round(c.at),
      name: doc.project.name,
      tracks: doc.project.tracks.length,
      notes: all(doc.project).length,
    });
  return list.sort((a, b) => b.at - a.at);
}

export async function readVersion(scope: VersionScope, id: string) {
  if (typeof id !== 'string' || !/^[a-f0-9]{16}$/.test(id)) throw Error('找不到这个历史版本');
  for (const [digest, { raw, doc }] of await resolveAll(scope))
    if (digest.startsWith(id)) return { raw, doc };
  throw Error('找不到这个历史版本');
}
