import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { open, readdir, realpath, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ActivityNote, CliActivity } from '../domain/cli-activity.ts';

export const activityCommands = new Set(
  (
    'inspect propose apply edit undo redo history restore import new recover export triggers play schema drafts projects assets doctor feedback voices skill help version ' +
    'cues stems optimize samples build adapt layout structure stage show community timing unknown'
  ).split(' '),
);
export const activityDir = (profile: string) => join(profile, 'cli-activity-v1');
export const digest = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32);
function key(path: string) {
  return digest(process.platform === 'win32' ? path.toLowerCase() : path);
}
export function projectKey(path: string) {
  try {
    return key(realpathSync.native(path));
  } catch {
    return key(resolve(path));
  }
}
export const filePattern = /^([0-9a-f]{32}|global)-(\d{13})-([0-9a-f]{16})\.(json|tmp)$/;
export const maxLifetime = 24 * 60 * 60 * 1000;
export function alive(pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
const integer = (v: number, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;
const track = (v: number) => integer(v, 1, 360000);
function notes(items: ActivityNote[]) {
  if (!Array.isArray(items) || items.length > 64) throw Error();
  return items.map(({ track: r, t, d, k, midi }) => {
    if (
      !track(r) ||
      !integer(t, 0, 360000) ||
      !integer(d, 1, 6000) ||
      !integer(k, -256, 256) ||
      !integer(midi, 0, 127)
    )
      throw Error();
    return { track: r, t, d, k, midi };
  });
}

// A killed process cannot publish its final status. Keep its first observed
// interruption time stable across polls without ever signalling a real stop.
const interrupted = new Map<string, number>();
const lastSeen = new Map<string, number>();
const linger = 6000;
async function readOne(dir: string, name: string, now: number): Promise<CliActivity | undefined> {
  try {
    const [, , stamp, id] = filePattern.exec(name)!;
    const file = await open(join(dir, name), 'r');
    let row;
    try {
      const buf = Buffer.alloc(16385);
      const { bytesRead } = await file.read(buf);
      if (bytesRead === buf.length) return;
      row = JSON.parse(buf.toString('utf8', 0, bytesRead));
    } finally {
      await file.close();
    }
    const { command, session, dryRun, inPlace, tracks, start, end, side, pid } = row;
    const startedAt = Number(stamp);
    let { updatedAt, status } = row;
    if (
      !activityCommands.has(command) ||
      !['running', 'done', 'failed'].includes(status) ||
      !integer(updatedAt, startedAt, now + 1000) ||
      now - updatedAt > maxLifetime ||
      !Array.isArray(tracks) ||
      tracks.length > 256 ||
      !tracks.every(track) ||
      (start !== undefined && !integer(start, 0, 360000)) ||
      (end !== undefined && !integer(end, (start ?? 0) + 1, 360000))
    )
      return;
    if (status === 'running' && alive(pid)) lastSeen.set(id, now);
    else if (status === 'running') {
      if (now - (lastSeen.get(id) ?? updatedAt) > 30000 && !interrupted.has(id)) return;
      status = 'timeout';
      updatedAt = interrupted.get(id) ?? now;
      interrupted.set(id, updatedAt);
    }
    if (status !== 'running' && now - updatedAt >= linger) {
      if (status !== 'timeout') await unlink(join(dir, name)).catch(() => {});
      return;
    }
    return {
      id,
      command,
      status,
      startedAt,
      updatedAt,
      tracks,
      start,
      end,
      dryRun: dryRun === true,
      inPlace: inPlace === true,
      writtenCopy: row.writtenCopy === true,
      session: typeof session === 'string' && /^[0-9a-f]{16}$/.test(session) ? session : undefined,
      side: side === 'before' || side === 'after' ? side : undefined,
      before: notes(row.before),
      after: notes(row.after),
    };
  } catch {
    return;
  }
}

export async function readCliActivity(
  profile: string,
  projectPath?: string | null,
): Promise<CliActivity[]> {
  if (!projectPath) return [];
  try {
    const dir = activityDir(profile);
    const prefix = key(await realpath(projectPath).catch(() => resolve(projectPath))) + '-';
    const now = Date.now();
    for (const cache of [lastSeen, interrupted])
      for (const [id, time] of cache) if (now - time > 30000) cache.delete(id);
    const files = (await readdir(dir)).filter(
      (n) => n.startsWith(prefix) && n.endsWith('.json') && filePattern.test(n),
    );
    const rows = await Promise.all(
      files
        .sort()
        .slice(-64)
        .map((name) => readOne(dir, name, now)),
    );
    return rows
      .filter((r): r is CliActivity => !!r)
      .sort((a, b) => b.updatedAt - a.updatedAt || b.startedAt - a.startedAt);
  } catch {
    return [];
  }
}
