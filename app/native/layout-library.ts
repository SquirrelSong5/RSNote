import {
  closeSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, isAbsolute } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { readLayoutRule, type LayoutRule } from '../domain/layout-rule.ts';
import { readSpatialLayout, type SpatialLayout } from '../domain/spatial-layout.ts';
import { readFreeStructure, type FreeStructure } from '../domain/free-structure.ts';

type Layout = { rule: LayoutRule; spatial?: undefined; structure?: undefined } |
  { spatial: SpatialLayout; rule?: undefined; structure?: undefined } |
  { structure: FreeStructure; spatial?: undefined; rule?: undefined };
export type Entry = { name: string } & Layout;
export type Request =
  | { action: 'list' }
  | ({ action: 'save'; name: string } & Layout)
  | ({ action: 'replace'; name: string; revision: string } & Layout)
  | { action: 'delete'; name: string; revision: string }
  | { action: 'rename' | 'save-as'; name: string; target: string; revision: string };

function profile() {
  const env = process.env;
  const root =
    process.platform === 'darwin'
      ? join(homedir(), 'Library/Application Support')
      : process.platform === 'win32'
        ? env.APPDATA || join(homedir(), 'AppData/Roaming')
        : env.XDG_CONFIG_HOME || join(homedir(), '.config');
  const path = env.RSNOTE_PROFILE || join(root, 'RSNote');
  if (!isAbsolute(path)) throw Error('布局库需要绝对配置目录');
  return resolve(path);
}
export function layoutName(value: string) {
  if (typeof value !== 'string') throw Error('缺少布局名称');
  const name = value.normalize('NFKC').trim();
  if (!name || name === '-h' || name.length > 60 || /^--|[. ]$|[\\/:*?"<>|\p{C}]|\.\./u.test(name))
    throw Error('布局名限 1–60 字，不可包含路径或特殊符号');
  return name;
}
export const key = (name: string) => layoutName(name).toLowerCase();
const limit = 16 * 1024 * 1024;
export function readJSON(path: string, max = 8 * 1024 * 1024) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > max) throw Error('只可读取大小限制内的普通 JSON 文件');
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
}
// Publish a fully written sibling. Exports must never clobber an existing file.
export function publish(path: string, data: string | Uint8Array, replace = false) {
  const tmp = join(dirname(path), '.' + randomUUID() + '.tmp');
  const fd = openSync(tmp, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (replace) renameSync(tmp, path);
    else linkSync(tmp, path);
  } finally {
    try {
      unlinkSync(tmp);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
}
function read(path: string) {
  let raw: unknown;
  try {
    raw = readJSON(path, limit);
  } catch (e) {
    if (e.code === 'ENOENT') raw = [];
    else throw e;
  }
  if (!Array.isArray(raw)) throw Error('本地布局库损坏');
  const items = new Map<string, Entry>();
  for (const entry of raw) {
    const name = layoutName(entry.name);
    if (items.has(key(name))) throw Error('本地布局库存在重名');
    items.set(key(name), { name, ...readEntry(entry) });
  }
  return items;
}
function readEntry(entry: Layout): Layout {
  if ([entry.spatial, entry.rule, entry.structure].filter(value => value !== undefined).length !== 1)
    throw Error('每项只能保存一种布局。');
  if (entry.structure !== undefined) return { structure: readFreeStructure(entry.structure) };
  return entry.spatial !== undefined ? { spatial: readSpatialLayout(entry.spatial) } : { rule: readLayoutRule(entry.rule) };
}
function snapshot(items: Map<string, Entry>) {
  const entries = Array.from(items.values());
  const revision = createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  return { revision, entries };
}
export function layoutLibrary(req: Request) {
  const dir = profile(),
    path = join(dir, 'layouts-v1.json'),
    lock = path + '.lock';
  if (req.action === 'list') return snapshot(read(path));
  mkdirSync(dir, { recursive: true });
  let fd: number;
  try {
    fd = openSync(lock, 'wx', 0o600);
  } catch (e) {
    if (e.code === 'EEXIST') throw Error('布局库正被写入，请稍后重试');
    throw e;
  }
  try {
    const items = read(path);
    const name = layoutName(req.name),
      id = key(name),
      old = items.get(id);
    if (req.action !== 'save') {
      if (req.revision !== snapshot(items).revision) throw Error('布局库已变化，请刷新后重试');
      if (!old) throw Error('未找到布局');
    }
    function insert(name: string, layout: Layout) {
      if (items.has(key(name))) throw Error('布局同名，请换名或明确更新原布局');
      items.set(key(name), { name, ...layout });
    }
    switch (req.action) {
      case 'save':
        insert(name, readEntry(req));
        break;
      case 'replace':
        items.set(id, { name: old.name, ...readEntry(req) });
        break;
      case 'delete':
        items.delete(id);
        break;
      case 'rename':
      case 'save-as':
        if (req.action === 'rename') items.delete(id);
        insert(layoutName(req.target), readEntry(old));
        break;
      default:
        throw Error('未知布局库操作');
    }
    const result = snapshot(items),
      data = JSON.stringify(result.entries);
    if (Buffer.byteLength(data) > limit) throw Error('布局库已满（16 MiB）');
    publish(path, data, true);
    return result;
  } finally {
    closeSync(fd);
    unlinkSync(lock);
  }
}
