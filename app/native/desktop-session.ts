import { watch } from 'node:fs';
import { mkdir, readdir, readFile, unlink, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { atomic } from './storage.js';

type Request = { action: string; revision?: string; options: Record<string, unknown> };
type Reply = { error?: string; result?: any };
const root = (profile: string) => join(profile, 'desktop-cli-v1');
const ttl = 8000;
const drop = (path: string) => unlink(path).catch(() => {});
const pause = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

// One-shot local exchange. Only the calling CLI knows an output path.
// No background copies of open documents, no shell commands or network listeners.
export async function askDesktop(profile: string, request: Request): Promise<any> {
  const dir = root(profile),
    id = crypto.randomUUID();
  const input = join(dir, id + '.request'),
    output = join(dir, id + '.reply');
  const started = Date.now();
  const deadline = started + (request.action === 'status' ? 2000 : ttl);
  const body = JSON.stringify({ request, deadline });
  if (Buffer.byteLength(body) > 1048576) throw Error('桌面请求超过 1 MiB，请分批处理');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await atomic(input, body);
  try {
    while (Date.now() < deadline) {
      await pause(Date.now() - started < 200 ? 12 : 70);
      let raw: string;
      try {
        raw = await readFile(output, 'utf8');
      } catch (e) {
        if (e.code === 'ENOENT') continue;
        throw e;
      }
      const response: Reply = JSON.parse(raw);
      if (response.error) throw Error(response.error);
      return response.result;
    }
    if (request.action === 'status') return { connected: false };
    throw Error('桌面未响应，请确认已打开同一配置的 RSNote，重试前先核对当前版本。');
  } finally {
    await Promise.all([drop(input), drop(output)]);
  }
}

export function desktopInbox(profile: string, wake?: () => void) {
  const dir = root(profile);
  if (wake) {
    void mkdir(dir, { recursive: true, mode: 0o700 }).then(() => {
      const watcher = watch(dir, { persistent: false }, (_, name) => {
        if (!name || name.endsWith('.request')) wake();
      });
      watcher.on('error', () => watcher.close());
    }).catch(() => { /* Renderer polling remains available. */ });
  }
  let pending: { id: string; deadline: number } | undefined;
  return async function exchange(reply?: { id: string; response: Reply }) {
    const now = Date.now();
    if (reply) {
      if (!pending || reply.id !== pending.id) return;
      const { id, deadline } = pending;
      pending = undefined;
      if (now > deadline) return;
      const path = join(dir, id + '.reply');
      await atomic(path, JSON.stringify(reply.response));
      setTimeout(() => void drop(path), ttl).unref();
      return;
    }
    if (pending && pending.deadline > now) return;
    const files = await readdir(dir).catch(() => [] as string[]);
    for (const name of files) {
      if (!/^[0-9a-f-]{36}\.(request|reply)$/.test(name)) continue;
      const file = join(dir, name);
      try {
        const info = await lstat(file);
        if (!info.isFile()) continue;
        if (now - info.mtimeMs > ttl * 2) {
          await drop(file);
          continue;
        }
        if (!name.endsWith('.request') || info.size > 1048576) continue;
        const { request, deadline } = JSON.parse(await readFile(file, 'utf8'));
        if (!Number.isSafeInteger(deadline) || deadline <= now || deadline > now + ttl) continue;
        await unlink(file);
        pending = { id: name.slice(0, 36), deadline };
        return { ...pending, request };
      } catch {
        continue;
      }
    }
  };
}
