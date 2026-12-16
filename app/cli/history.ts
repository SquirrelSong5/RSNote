import { lstat, mkdir, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { validate, validId } from '../domain/validate.js';
import { atomic, hash } from '../native/storage.js';

const limit = 32;
const maxBytes = 128 * 1024 * 1024;
type Entry = { revision: string; name: string; digest: string };
type Timeline = { at: number; list: Entry[] };
type Project = { id: string; name: string; revision: string };
type Navigation = { from: Timeline; at: number };
type Index = { format: 'RSNote-history-1'; id: string; states: Timeline[] };
const directory = (path: string) => path + '.history';
const indexPath = (path: string) => join(directory(path), 'index.json');
const snapshot = (path: string, digest: string) => join(directory(path), digest + '.gz');
const entry = ({ revision, name }: Project, digest: string): Entry => ({ revision, name, digest });
const parse = (raw: Buffer) => JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, ''));
const invalid = () => Error('工程历史损坏或不匹配，请检查历史目录或另存为');

async function info(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
async function load(path: string, max: number) {
  const stat = await info(path);
  if (!stat) return;
  if (!stat.isFile() || stat.size > max) throw invalid();
  return readFile(path);
}
function validState({ list, at }: Timeline) {
  return (
    Array.isArray(list) &&
    list.length <= limit + 1 &&
    Number.isInteger(at) &&
    at >= 0 &&
    at < list.length &&
    list.every(
      (e) =>
        e &&
        validId(e.revision) &&
        typeof e.name === 'string' &&
        e.name.length <= 1024 &&
        typeof e.digest === 'string' &&
        /^[a-f0-9]{64}$/.test(e.digest),
    ) &&
    new Set(list.map((e) => e.revision)).size === list.length
  );
}

// A pending index may describe both sides of an interrupted replacement.
// Only the hash of the actual project file decides which state is current.
async function timeline(path: string, project: Project, expected: string) {
  const dir = await info(directory(path));
  if (dir && !dir.isDirectory()) throw invalid();
  const raw = dir && (await load(indexPath(path), 1024 * 1024));
  const head = entry(project, expected);
  const fresh = { at: 0, list: [head] };
  if (raw) {
    let index: Index;
    try {
      index = parse(raw);
      if (
        index.format !== 'RSNote-history-1' ||
        !validId(index.id) ||
        !Array.isArray(index.states) ||
        ![1, 2].includes(index.states.length) ||
        !index.states.every(validState)
      )
        throw invalid();
    } catch {
      throw invalid();
    }
    if (index.id !== project.id) throw invalid();
    const state = index.states.find((s) => s.list[s.at].digest === expected);
    if (state) {
      if (state.list[state.at].revision !== project.revision) throw invalid();
      return { state, known: index.states.flatMap((s) => s.list) };
    }
    // Never apply an old branch to externally replaced content.
    return { state: fresh, known: index.states.flatMap((s) => s.list) };
  }
  const legacy = await load(path + '.bak', maxBytes);
  if (legacy) {
    const backup = validate(parse(legacy)).project;
    if (backup.id !== project.id) throw Error('备份不属于该工程');
    if (backup.revision !== project.revision)
      return { state: { at: 1, list: [entry(backup, hash(legacy)), head] }, legacy };
  }
  return { state: fresh };
}

export async function history(path: string, project: Project, expected: string) {
  const {
    state: { list, at },
  } = await timeline(path, project, expected);
  const summary = ({ name, revision }: Entry) => ({ revision, name });
  return {
    revision: project.revision,
    limit,
    undo: list.slice(0, at).reverse().map(summary),
    redo: list.slice(at + 1).map(summary),
  };
}

export async function navigate(
  path: string,
  project: Project,
  expected: string,
  cmd: 'undo' | 'redo' | 'restore',
  steps = 1,
  to?: string,
) {
  if (!Number.isInteger(steps) || steps < 1 || steps > limit)
    throw Error('--steps 需要 1 至 32 的整数');
  if (cmd === 'restore' && !validId(to)) throw Error('请用 --to 指定历史版本');
  const { state, legacy } = await timeline(path, project, expected);
  const at =
    cmd === 'restore'
      ? state.list.findIndex((e) => e.revision === to)
      : state.at + (cmd === 'undo' ? -steps : steps);
  if (at === state.at || !state.list[at])
    throw Error(
      cmd === 'restore'
        ? '找不到可恢复的历史版本'
        : cmd === 'undo'
          ? '没有足够的撤销历史'
          : '没有足够的重做历史',
    );
  const target = state.list[at];
  let raw = legacy;
  if (!raw) {
    const bytes = await load(snapshot(path, target.digest), maxBytes + 1048576);
    if (!bytes) throw invalid();
    try {
      raw = gunzipSync(bytes, { maxOutputLength: maxBytes });
    } catch {
      throw invalid();
    }
  }
  if (hash(raw) !== target.digest) throw invalid();
  const doc = validate(parse(raw));
  if (doc.project.id !== project.id || doc.project.revision !== target.revision) throw invalid();
  return { doc, move: { from: state, at } };
}

export async function saveWithHistory(
  path: string,
  text: string,
  expected: string,
  move?: Navigation,
) {
  if (!expected || !/\.rsn$/i.test(path)) throw Error('原位修改需要已读取的 .rsn 工程');
  await atomic(path, text, {
    expected,
    backup: true,
    prepare: async (prior: Buffer) => {
      const current = validate(parse(prior)).project;
      const next = JSON.parse(text).project as Project;
      if (current.id !== next.id) throw invalid();
      const { state, legacy, known } = await timeline(path, current, expected);
      if (move && JSON.stringify(state) !== JSON.stringify(move.from))
        throw Error('工程历史已变化，请重新读取');
      const list = move ? [...state.list] : state.list.slice(0, state.at + 1).slice(-limit);
      const at = move ? move.at : list.length;
      if (move && list[at].revision !== next.revision) throw invalid();
      list[at] = entry(next, hash(text));
      const updated = { list, at };
      if (!validState(updated)) throw invalid();
      await mkdir(directory(path), { recursive: true, mode: 0o700 });
      const save = (raw: Buffer) => atomic(snapshot(path, hash(raw)), gzipSync(raw, { level: 1 }));
      await save(prior);
      if (legacy) await save(legacy);
      const writeIndex = (states: Timeline[]) =>
        atomic(
          indexPath(path),
          JSON.stringify({ format: 'RSNote-history-1', id: current.id, states }),
        );
      await writeIndex([state, updated]);
      // Once the project is committed, cleanup is best-effort. Both states
      // remain readable if cleanup itself is interrupted.
      return async () => {
        await writeIndex([updated]);
        const keep = new Set(list.filter((_, i) => i !== at).map((e) => e.digest));
        for (const { digest } of known ?? state.list)
          if (!keep.has(digest)) await unlink(snapshot(path, digest)).catch(() => {});
      };
    },
  });
}
