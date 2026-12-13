import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { blank, uid, clip, note } from '../domain/score.js';
import {
  type Score,
  createWork,
  readWork,
  editable,
  licenses,
  excerpt,
} from '../domain/community.ts';
import { validate } from '../domain/validate.js';
import { community, endpoint } from '../native/community.ts';
import { communityServer } from '../../community/server.ts';
import { run } from '../cli/community.ts';

const opts = { title: '副本', author: '甲', license: licenses[1] };
function fixture() {
  const q: Score & { path?: string } = blank();
  q.revision = uid();
  q.ref = { name: 'secret', data: 'YWJj' };
  q.samples = [
    {
      id: 'harp',
      name: 'secret',
      file: 'secret.wav',
      source: 'secret',
      license: 'secret',
      original: 'YWJj',
      ogg: 'T2dnUw==',
      sha256: 'a'.repeat(64),
    },
  ];
  q.lyrics = [[0, 'secret']];
  q.stage = [{ kind: 'light', level: 7, t: 12 }];
  q.path = 'secret';
  q.tracks[0].clips = [
    clip(0, 400, [
      { ...note(10, 0, 6), tail: { kind: 'fade', ticks: 5, extra: 'secret' } },
      note(350, 1, 8),
    ]),
  ];
  return q;
}
test('分享仅复制乐谱字段，下载与改编保留来源并换编号', () => {
  const q = fixture(),
    original = structuredClone(q);
  const w = createWork(q, opts);
  assert.deepEqual(q, original);
  assert.ok(!JSON.stringify(w).includes('secret'));
  assert.notEqual(q.tracks[0].clips[0].id, w.project.tracks[0].clips[0].id);
  assert.deepEqual(readWork(w), w);
  assert.deepEqual(w.project.stage, q.stage);
  assert.deepEqual(createWork(q, { ...opts, lyrics: true }).project.lyrics, [[0, 'secret']]);
  const p = validate(editable(w)).project;
  assert.notEqual(p.id, editable(w).project.id);
  assert.equal(p.community.author, '甲');
  assert.throws(() => createWork(p, { ...opts, license: licenses[0] }), /BY-SA/);
  const next = createWork(p, { ...opts, author: '乙' });
  assert.equal(next.parents[0].id, w.id);
  assert.deepEqual(
    createWork(editable(next).project, opts).parents.map((c) => c.author),
    ['甲', '乙'],
  );
  for (const patch of [{ ref: q.ref }, { samples: q.samples }, { tracks: [] }, { meter: 20 }]) {
    assert.throws(() => readWork({ ...w, project: { ...w.project, ...patch } }));
  }
  assert.throws(() => readWork({ ...w, license: 'unknown' }));
  assert.throws(() => createWork(q, { ...opts, title: ' ' }));
});
test('试听从首音开始，限制时长及同刻触发', () => {
  const q = fixture();
  for (let i = 0; i < 24; i++) q.tracks[0].clips[0].ns.push(note(10, 0, i));
  const { ns, ticks } = excerpt(q);
  assert.equal(ns.filter((n) => !n.t).length, 12);
  assert.ok(ticks > 1 && ticks < 300);
  q.tracks[0].mute = true;
  assert.throws(() => excerpt(q), /试听/);
});
async function temp(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'rsnote-community-'));
  const old = process.env.RSNOTE_PROFILE;
  process.env.RSNOTE_PROFILE = join(dir, 'profile');
  t.after(async () => {
    if (old === undefined) delete process.env.RSNOTE_PROFILE;
    else process.env.RSNOTE_PROFILE = old;
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}
async function add(dir: string) {
  const path = join(dir, 'test.rsn');
  await writeFile(path, JSON.stringify({ format: 'RSNote-prototype-1', project: fixture() }));
  return run(['add', path, '--author', '甲', '--license', licenses[0], '--template']);
}
test('CLI 本机模板、收藏评论、试听、下载、草稿和移除', async (t) => {
  const dir = await temp(t);
  assert.match(await run(['--help']), /publish/);
  const { id, removed } = await add(dir);
  assert.deepEqual(removed, { reference: true, samples: 1, lyrics: 1 });
  assert.equal((await run(['list', '--template', '--search', '甲'])).items[0].id, id);
  await run(['favorite', id]);
  assert.equal((await run(['list', '--favorites'])).items.length, 1);
  await run(['favorite', id, '--off']);
  await run(['comment', id, '--author', '乙', '--text', '<test>']);
  assert.equal((await run(['show', id])).comments[0].text, '<test>');
  const path = join(dir, 'download.rsn');
  await run(['download', id, '--out', path]);
  const data = await readFile(path, 'utf8');
  assert.ok(!data.includes('secret'));
  assert.equal(validate(JSON.parse(data)).project.community.id, id);
  await assert.rejects(run(['download', id, '--out', path]), /EEXIST/);
  const wav = join(dir, 'preview.wav');
  await run(['preview', id, '--out', wav]);
  assert.equal((await readFile(wav)).toString('ascii', 0, 4), 'RIFF');
  const { draft } = await run(['open', id]);
  assert.equal(
    validate(JSON.parse(await readFile(join(dir, 'profile', 'drafts', draft + '.rsn'), 'utf8')))
      .project.id,
    draft,
  );
  for (const args of [
    ['remove', id],
    ['show', '../secret'],
    ['favorite', id, '--off', '--off'],
    ['list', '--other'],
    ['publish', id, '--confirm'],
  ])
    await assert.rejects(run(args));
  await run(['remove', id, '--confirm']);
  assert.deepEqual((await run(['list'])).items, []);
});
async function listen(t: TestContext, s: Server) {
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  t.after(() => new Promise<void>((resolve) => s.close(() => resolve())));
  const addr = s.address();
  assert.ok(addr && typeof addr === 'object');
  return 'http://127.0.0.1:' + addr.port;
}
test('回环社区需要密钥，发布、评论和收藏不会同步本机私有内容', async (t) => {
  const dir = await temp(t),
    token = uid();
  const server = await listen(t, communityServer(join(dir, 'db'), token));
  const file = join(dir, 'key');
  await writeFile(file, token);
  const conn = ['--server', server, '--token-file', file];
  const { id } = await add(dir);
  await run(['comment', id, '--author', '甲', '--text', 'secret']);
  await assert.rejects(community('remote.list', { server, token: uid() }), /401/);
  await assert.rejects(run(['publish', id, ...conn]), /confirm/);
  assert.equal((await run(['publish', id, ...conn, '--confirm'])).id, id);
  await assert.rejects(run(['publish', id, ...conn, '--confirm']), /409/);
  assert.equal((await run(['list', ...conn])).items.length, 1);
  assert.ok(
    !JSON.stringify(await community('remote.get', { id, server, token })).includes('secret'),
  );
  await run(['comment', id, ...conn, '--author', '乙', '--text', '赞']);
  assert.equal((await run(['show', id, ...conn])).comments[0].text, '赞');
  await run(['collect', id, ...conn]);
  assert.equal((await run(['show', id])).comments[0].text, 'secret');
  await run(['remove', id, '--confirm']);
  await run(['collect', id, ...conn]);
  assert.equal((await run(['show', id])).favorite, true);
  assert.equal((await run(['show', id])).comments.length, 0);
});
test('仅允许显式服务器，不跟随重定向，不信任响应', async (t) => {
  for (const url of [
    'http://example.org',
    'file:///test',
    'https://a@b',
    'https://a/..',
    'https://a#',
    'http://127.1',
    'https://a?q',
    'https://a:0',
    'https://a/works',
  ])
    assert.throws(() => endpoint(url));
  assert.equal(endpoint('https://example.org/'), 'https://example.org');
  let count = 0;
  const server = await listen(
    t,
    createServer((req, res) => {
      count++;
      if (count === 1) res.writeHead(302, { Location: server + '/other' }).end();
      else
        res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end('{"items":[{"id":"../file"}]}');
    }),
  );
  const auth = { server, token: uid() };
  await assert.rejects(community('remote.list', auth), /302/);
  assert.equal(count, 1);
  await assert.rejects(community('remote.list', auth));
  await assert.rejects(community('remote.comment', { ...auth, id: '../path' }));
  const work = createWork(fixture(), opts);
  Object.assign(work.project, { samples: fixture().samples });
  await assert.rejects(community('remote.publish', { ...auth, work }), /自定义音色/);
  await assert.rejects(
    community('remote.comment', {
      ...auth,
      id: work.id,
      entry: { author: 'A', text: 'x'.repeat(501) },
    }),
  );
  assert.equal(count, 2);
});
