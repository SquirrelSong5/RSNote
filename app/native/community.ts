import type {
  CommentEntry,
  CommunityAuth,
  Work,
  WorkList,
  WorkRow,
  WorkDetail,
} from '../domain/community.ts';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { mkdir, readdir, readFile, unlink, rmdir } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { atomic, hash } from './storage.js';
import {
  check,
  comment,
  readWork,
  workId,
  summary,
  readSummary,
  maxWork,
  maxEntries,
} from '../domain/community.ts';

interface Payload extends Partial<CommunityAuth> {
  id?: string;
  entry?: CommentEntry;
  favorite?: boolean;
  work?: Work;
}
type Ack = { id: string };
type Results = {
  list: WorkList;
  get: WorkDetail;
  add: WorkRow | (Ack & { favorite: boolean });
  favorite: Ack;
  remove: Ack;
  comment: Ack;
  'remote.list': WorkList;
  'remote.get': WorkDetail;
  'remote.publish': Ack;
  'remote.comment': Ack;
};
export async function communityProfile(): Promise<string> {
  if ('type' in process && process.type === 'browser' && process.versions.electron) {
    const moduleName = 'electron';
    return (await import(moduleName)).app.getPath('userData');
  }
  return (
    process.env.RSNOTE_PROFILE ||
    join(
      process.platform === 'darwin'
        ? join(homedir(), 'Library/Application Support')
        : (process.env.APPDATA ??
            join(homedir(), process.platform === 'win32' ? 'AppData/Roaming' : '.config')),
      'RSNote',
    )
  );
}
function comments(list: unknown): CommentEntry[] {
  check(Array.isArray(list) && list.length <= 100);
  return list.map(comment);
}
// The immutable score stays out of list queries and comment updates.
export class WorkLibrary {
  readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
  }
  async ids() {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    return (await readdir(this.dir, { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  }
  async list(): Promise<WorkList> {
    const items: WorkRow[] = [];
    let damaged = 0;
    for (const id of await this.ids()) {
      try {
        const {
          row,
          favorite,
          comments: entries,
        } = JSON.parse(await readFile(join(this.dir, workId(id), 'info.json'), 'utf8'));
        check(row.id === id);
        items.push({
          ...readSummary({ ...row, count: entries.length }),
          favorite: favorite === true,
        });
      } catch {
        damaged++;
      }
    }
    return { items: items.sort((a, b) => b.date - a.date), damaged };
  }
  async add(input: unknown, favorite = false) {
    const work = readWork(input);
    const dir = join(this.dir, work.id);
    check((await this.ids()).length < maxEntries, '作品库已满');
    try {
      await mkdir(dir, { mode: 0o700 });
    } catch (e) {
      if (e.code === 'EEXIST') {
        if (favorite === true) {
          const prior = await this.item('get', { id: work.id });
          check(
            JSON.stringify(prior.work) === JSON.stringify(work),
            '同编号作品内容不同，拒绝覆盖',
          );
          await this.item('favorite', { id: work.id, favorite: true });
          return { id: work.id, favorite: true };
        }
        throw Error('作品已存在，不能覆盖');
      }
      throw e;
    }
    const row = { ...summary(work), date: Date.now(), count: 0 };
    try {
      await atomic(join(dir, 'work.json'), JSON.stringify(work));
      await atomic(
        join(dir, 'info.json'),
        JSON.stringify({ row, comments: [], favorite: favorite === true }),
      );
    } catch (e) {
      await unlink(join(dir, 'work.json')).catch(() => {});
      await rmdir(dir).catch(() => {});
      throw e;
    }
    return row;
  }
  async item(action: 'get', payload: Payload): Promise<WorkDetail>;
  async item(action: 'favorite' | 'comment' | 'remove', payload: Payload): Promise<Ack>;
  async item(action: string, { id, entry, favorite }: Payload): Promise<WorkDetail | Ack> {
    const dir = join(this.dir, workId(id)),
      path = join(dir, 'info.json');
    const raw = await readFile(path).catch((e) => {
      if (e.code === 'ENOENT') throw Error('找不到作品');
      throw e;
    });
    const data = JSON.parse(raw.toString('utf8'));
    check(data.row.id === id);
    switch (action) {
      case 'get': {
        const work = readWork(JSON.parse(await readFile(join(dir, 'work.json'), 'utf8')));
        check(work.id === id);
        return { work, comments: comments(data.comments), favorite: data.favorite === true };
      }
      case 'comment':
        check(data.comments.length < 100, '评论已满');
        data.comments.push(comment(entry));
        break;
      case 'favorite':
        check(typeof favorite === 'boolean');
        data.favorite = favorite;
        break;
      case 'remove':
        await unlink(path);
        await unlink(join(dir, 'work.json'));
        await rmdir(dir);
        return { id };
      default:
        throw Error('未知操作');
    }
    await atomic(path, JSON.stringify(data), { expected: hash(raw) });
    return { id };
  }
}

export function endpoint(server: unknown) {
  check(
    typeof server === 'string' &&
      server.length <= 300 &&
      /^(?:https?:\/\/)[a-zA-Z0-9.-]+(?::[0-9]{1,5})?\/?$/.test(server),
    '请填写完整社区地址，不含路径或凭据',
  );
  const url = new URL(server);
  check(
    url.port !== '0' &&
      (url.protocol === 'https:' || /^http:\/\/127\.0\.0\.1(:\d+)?\/?$/.test(server)),
    '只允许 HTTPS 或本机 http://127.0.0.1',
  );
  check(
    server
      .toLowerCase()
      .replace(/\/$/, '')
      .replace(url.protocol === 'https:' ? /:443$/ : /:80$/, '') === url.origin,
    '请使用规范地址',
  );
  return url.origin;
}
export const validToken = (token: unknown): token is string =>
  typeof token === 'string' && /^[A-Za-z0-9_.~-]{16,128}$/.test(token);
export const responseLimit = maxWork + 512 * 1024;
async function request(
  server: string,
  token: string,
  path: string,
  data?: Work | CommentEntry,
): Promise<Record<string, unknown>> {
  const url = new URL(path, endpoint(server));
  check(validToken(token), '访问密钥应为 16–128 位字母、数字或 _ . ~ -');
  const body = data && Buffer.from(JSON.stringify(data));
  const client = url.protocol === 'https:' ? https : http;
  // No redirects, ambient cookies, proxy credentials or automatic retries.
  return new Promise((resolve, reject) => {
    const req = client.request(
      url,
      {
        agent: false,
        rejectUnauthorized: true,
        method: body ? 'POST' : 'GET',
        signal: AbortSignal.timeout(12000),
        headers: {
          Authorization: 'Bearer ' + token,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json', 'Content-Length': body.length } : {}),
        },
      },
      async (res) => {
        try {
          check(
            res.statusCode === 200,
            '社区请求失败 HTTP ' +
              res.statusCode +
              ({ 401: ' · 请检查密钥', 409: ' · 作品已存在或评论已满' }[res.statusCode] ?? ''),
          );
          check(
            /^application\/json(?:;|$)/i.test(res.headers['content-type'] ?? '') &&
              !res.headers['content-encoding'],
            '社区响应格式无效',
          );
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of res) {
            size += chunk.length;
            check(size <= responseLimit, '社区响应过大');
            chunks.push(chunk);
          }
          resolve(JSON.parse(Buffer.concat(chunks).toString()));
        } catch (e) {
          reject(e);
          res.destroy();
        }
      },
    );
    req.on('error', () => reject(Error('连接社区失败或超时，请检查地址和证书')));
    req.end(body);
  });
}
export async function community<K extends keyof Results>(
  action: K,
  payload?: Payload,
): Promise<Results[K]>;
export async function community(
  action: keyof Results,
  payload: Payload = {},
): Promise<Results[keyof Results]> {
  const { server, token, id, work, entry } = payload;
  const remote = (suffix = '', body?: Work | CommentEntry) =>
    request(server, token, '/v1/works' + suffix, body);
  switch (action) {
    case 'remote.list': {
      const { items } = await remote();
      check(Array.isArray(items) && items.length <= maxEntries);
      return { items: items.map(readSummary) };
    }
    case 'remote.get': {
      const result = await remote('/' + workId(id));
      const work = readWork(result.work);
      check(work.id === id);
      return { work, comments: comments(result.comments) };
    }
    case 'remote.publish':
      check((await remote('', readWork(work))).id === work.id);
      return { id: work.id };
    case 'remote.comment':
      check((await remote('/' + workId(id) + '/comments', comment(entry))).id === id);
      return { id };
  }
  const library = new WorkLibrary(join(await communityProfile(), 'community'));
  if (action === 'list') return library.list();
  if (action === 'add') return library.add(work, payload.favorite);
  if (action === 'get') return library.item('get', payload);
  return library.item(action, payload);
}
