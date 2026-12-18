import { writeDiagnostics } from '../domain/write-diagnostics.ts';
import { activityProject } from './activity.ts';
import type {
  CommunityAuth,
  WorkList,
  WorkSummary,
  WorkInfo,
  CommentEntry,
} from '../domain/community.ts';
import { parseArgs } from 'node:util';
import { readFile, stat, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve, extname } from 'node:path';
import { validate } from '../domain/validate.js';
import { serialize } from '../native/storage.js';
import { community, communityProfile, endpoint } from '../native/community.ts';
import {
  check,
  createWork,
  editable,
  excerpt,
  licenses,
  metadata,
  summary,
  workId,
} from '../domain/community.ts';
import { render, play } from './audio.js';

const help = `rsnote community
  add 工程.rsn --author 署名 --license "CC BY 4.0" [--title 标题] [--description 简介] [--template] [--lyrics]
  list [--search 关键词] [--template] [--favorites] [连接]
  show ID [连接]
  preview ID [--out 新.wav] [连接]
  download ID --out 新.rsn [连接]
  open ID [连接]                 写入新草稿，开始页可打开
  favorite ID [--off]            本机收藏或取消
  collect ID 连接                收藏社区作品到本机
  comment ID --author 署名 --text 内容 [连接]
  publish 本机ID 连接 --confirm  发布可编辑副本
  remove 本机ID --confirm        删除本机副本和评论
连接 = --server https://主机 --token-file 密钥文件，仅明确指定时联网。
授权可选 ${licenses.join(' / ')}。原曲、自定义音色始终剥离，歌词需显式保留。`;
const connection = ['server', 'token-file'];
const flags = {
  add: ['author', 'license', 'title', 'description', 'template', 'lyrics'],
  list: ['search', 'template', 'favorites', ...connection],
  show: connection,
  preview: ['out', ...connection],
  download: ['out', ...connection],
  open: connection,
  favorite: ['off'],
  collect: connection,
  comment: ['author', 'text', ...connection],
  publish: ['confirm', ...connection],
  remove: ['confirm'],
};
interface Options extends Partial<CommunityAuth> {
  title?: string;
  description?: string;
  author?: string;
  license?: string;
  out?: string;
  search?: string;
  text?: string;
  'token-file'?: string;
  confirm?: boolean;
  off?: boolean;
  template?: boolean;
  lyrics?: boolean;
  favorites?: boolean;
}
type Ack = { id: string };
interface CliResults {
  '--help': string;
  add: Ack & { removed: { reference: boolean; samples: number; lyrics: number }; notice: string };
  list: WorkList;
  show: WorkInfo & WorkSummary & { comments: CommentEntry[]; favorite?: boolean; lyrics: number };
  open: { draft: string; title: string } & ReturnType<typeof writeDiagnostics>;
  preview: { out: string } | { played: boolean; ticks: number };
  download: { out: string } & ReturnType<typeof writeDiagnostics>;
  publish: Ack;
  collect: Ack;
  favorite: Ack;
  comment: Ack;
  remove: Ack;
}
async function read(path: string, limit: number) {
  const info = await stat(path);
  check(info.isFile() && info.size <= limit, '文件无效或过大');
  return (await readFile(path, 'utf8')).replace(/^\uFEFF/, '');
}
function target(path: string, ext: string) {
  check(path && extname(path).toLowerCase() === ext, '请指定 --out 新文件' + ext);
  return resolve(path);
}
async function save(out: string, data: string | Uint8Array) {
  await writeFile(out, data, { flag: 'wx', mode: 0o600 });
  return { out };
}
export async function run<K extends keyof CliResults>(
  args: [K, ...string[]],
): Promise<CliResults[K]>;
export async function run(args: string[]): Promise<CliResults[keyof CliResults]>;
export async function run(args: string[]): Promise<CliResults[keyof CliResults]> {
  if (!args.length || args.includes('--help')) return help;
  const [cmd, ...rest] = args;
  check(Object.hasOwn(flags, cmd), '请运行 rsnote community --help');
  const options = Object.fromEntries(
    flags[cmd].map((k) => [
      k,
      {
        type: ['template', 'lyrics', 'favorites', 'confirm', 'off'].includes(k)
          ? 'boolean'
          : 'string',
      },
    ]),
  );
  const { values, positionals, tokens } = parseArgs({
    args: rest,
    allowPositionals: true,
    options,
    tokens: true,
  });
  const v: Options = values;
  const names = tokens.filter((t) => t.kind === 'option').map((t) => t.name);
  check(
    new Set(names).size === names.length && positionals.length === (cmd === 'list' ? 0 : 1),
    '参数数量错误或选项重复',
  );
  const [arg] = positionals;
  if (cmd === 'add') {
    check(extname(arg).toLowerCase() === '.rsn', '请使用 .rsn 工程');
    activityProject(arg);
    const { project: q } = validate(JSON.parse(await read(arg, 134217728)));
    const work = createWork(q, {
      author: v.author,
      license: v.license,
      lyrics: v.lyrics,
      description: v.description,
      title: v.title ?? q.name,
      kind: v.template ? 'template' : 'score',
    });
    return {
      ...(await community('add', { work })),
      removed: {
        reference: !!q.ref,
        samples: q.samples?.length ?? 0,
        lyrics: v.lyrics ? 0 : q.lyrics.length,
      },
      notice: '已剥离原曲和自定义音色，仅存本机',
    };
  }
  const id = cmd === 'list' ? undefined : workId(arg);
  if (['publish', 'remove'].includes(cmd)) check(v.confirm, '此操作需要 --confirm');
  if (['publish', 'collect'].includes(cmd)) check(v.server, '请指定社区');
  const remote = v.server !== undefined || v['token-file'] !== undefined;
  const auth: Partial<CommunityAuth> = {};
  if (remote) {
    auth.server = endpoint(v.server);
    check(v['token-file'] && !v.favorites, '连接需要 --token-file，收藏筛选仅限本机');
    auth.token = (await read(v['token-file'], 512)).trim();
  }
  const payload = { ...auth, id };
  if (cmd === 'list') {
    const result = await community(remote ? 'remote.list' : 'list', payload);
    const query = (v.search ?? '').trim().toLowerCase();
    return {
      ...result,
      items: result.items.filter(
        (r) =>
          (!v.template || r.kind === 'template') &&
          (!v.favorites || r.favorite) &&
          [r.title, r.author, r.id].some((s) => s.toLowerCase().includes(query)),
      ),
    };
  }
  if (cmd === 'favorite') return community('favorite', { id, favorite: !v.off });
  if (cmd === 'remove') return community('remove', { id });
  if (cmd === 'comment')
    return community(remote ? 'remote.comment' : 'comment', {
      ...payload,
      entry: { author: v.author, text: v.text },
    });
  if (cmd === 'publish')
    return community('remote.publish', { ...payload, work: (await community('get', { id })).work });
  const out =
    cmd === 'download'
      ? target(v.out, '.rsn')
      : cmd === 'preview' && v.out !== undefined
        ? target(v.out, '.wav')
        : null;
  const { work, comments, favorite } = await community(remote ? 'remote.get' : 'get', payload);
  if (cmd === 'show')
    return {
      ...metadata(work),
      ...summary(work),
      comments,
      favorite,
      lyrics: work.project.lyrics.length,
    };
  if (cmd === 'collect') return community('add', { work, favorite: true });
  if (cmd === 'preview') {
    const { ns, ticks } = excerpt(work.project);
    const data = await render(ns, work.project, {}, 0, ticks);
    if (out) return save(out, data);
    play(data, 1);
    return { played: true, ticks };
  }
  const doc = editable(work);
  if (cmd === 'download') return { ...await save(out, serialize(doc)), ...writeDiagnostics(doc.project) };
  check(cmd === 'open');
  const dir = join(await communityProfile(), 'drafts');
  await mkdir(dir, { recursive: true });
  await save(join(dir, doc.project.id + '.rsn'), serialize(doc));
  return { draft: doc.project.id, title: work.title, ...writeDiagnostics(doc.project) };
}
