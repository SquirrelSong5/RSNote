import { createServer, type IncomingMessage } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { WorkLibrary, validToken } from '../app/native/community.ts';
import { check, maxWork, workId } from '../app/domain/community.ts';

async function body(req: IncomingMessage, limit: number) {
  check(req.headers['content-type'] === 'application/json' && !req.headers['content-encoding']);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    check(size <= limit);
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}
export function communityServer(dir: string, token: string) {
  check(validToken(token), '请设置有效的 RSNOTE_COMMUNITY_TOKEN');
  const expected = Buffer.from('Bearer ' + token);
  const db = new WorkLibrary(dir);
  const server = createServer(
    { requestTimeout: 15000, headersTimeout: 10000 },
    async (req, res) => {
      function send(code: number, value: object = {}) {
        res.writeHead(code, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(JSON.stringify(value));
      }
      try {
        const auth = Buffer.from(req.headers.authorization ?? '');
        if (
          req.headers.origin ||
          auth.length !== expected.length ||
          !timingSafeEqual(auth, expected)
        )
          return send(401);
        const match = /^\/v1\/works(?:\/([0-9a-f-]+)(\/comments)?)?$/.exec(req.url);
        if (!match) return send(404);
        const [, id, discussion] = match;
        if (id) workId(id);
        if (req.method === 'GET' && !discussion) {
          if (!id)
            return send(200, { items: (await db.list()).items.map(({ favorite, ...row }) => row) });
          const { work, comments } = await db.item('get', { id });
          return send(200, { work, comments });
        }
        if (req.method === 'POST') {
          if (!id) return send(200, { id: (await db.add(await body(req, maxWork))).id });
          if (discussion)
            return send(200, await db.item('comment', { id, entry: await body(req, 8192) }));
        }
        send(405);
      } catch (e) {
        send(
          e.message === '找不到作品'
            ? 404
            : /已存在|已满|正在保存|外部修改/.test(e.message)
              ? 409
              : 400,
        );
      }
    },
  );
  server.maxConnections = 24;
  server.setTimeout(15000, (socket) => socket.destroy());
  return server;
}
