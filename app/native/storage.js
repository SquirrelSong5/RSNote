import { open, rename, unlink, readFile, readdir, stat, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { validate, validId } from '../domain/validate.js';
import { createHash } from 'node:crypto';

export const hash = (data) => createHash('sha256').update(data).digest('hex');
async function existing(path) {
  try {
    return await readFile(path);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}
// Windows scanners, sync clients and readers can hold a file for a moment.
const busy = new Set(['EPERM', 'EACCES', 'EBUSY']);
const waits = [10, 20, 40, 80, 160, 300, 400];
export async function retryBusy(action, before) {
  for (let i = 0; ; i++) {
    try {
      return await action();
    } catch (e) {
      if (!busy.has(e.code) || i === waits.length) throw e;
      await new Promise((done) => setTimeout(done, waits[i]));
      await before?.();
    }
  }
}
async function replace(path, data, unchanged) {
  const tmp = path + '.' + crypto.randomUUID() + '.tmp';
  const file = await open(tmp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(data);
      await file.sync();
    } finally {
      await file.close();
    }
    await retryBusy(() => rename(tmp, path), unchanged);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}
// Serialize the read/compare/replace sequence across the editor and standalone CLIs.
// If a writer is interrupted, leave the original intact and allow Save As elsewhere.
export async function atomic(path, data, options = {}) {
  if (!options.expected) return commit(path, data, options);
  const lock = path + '.rsnote-lock';
  let handle;
  try {
    handle = await open(lock, 'wx', 0o600);
  } catch (e) {
    if (e.code === 'EEXIST') throw Error('另一个进程正在保存工程，请稍后重试或另存为');
    throw e;
  }
  try {
    return await commit(path, data, options);
  } finally {
    await handle.close();
    await retryBusy(() => unlink(lock));
  }
}
async function commit(path, data, { backup = false, expected, prepare } = {}) {
  await mkdir(dirname(path), { recursive: true });
  const prior = backup || expected ? await existing(path) : null;
  if (expected && (!prior || hash(prior) !== expected))
    throw Error('文件已在外部修改或移动，请另存为');
  if (prior && prior.equals(Buffer.from(data))) return;
  // Prepare the CLI history under the same lock as the expected-hash check.
  const afterCommit = await prepare?.(prior);
  if (prior && backup) {
    let valid = true;
    try {
      validate(JSON.parse(prior.toString('utf8').replace(/^\uFEFF/, '')));
    } catch {
      valid = false;
    }
    if (valid) await replace(path + '.bak', prior);
  }
  // A non-cooperating editor may have saved during snapshot compression.
  if (prepare && expected && !(await existing(path))?.equals(prior))
    throw Error('文件已在外部修改或移动，请另存为');
  // Someone else may save while a busy file is being retried. Never overwrite that.
  const unchanged = async () => {
    let now;
    try {
      now = await existing(path);
    } catch (e) {
      if (busy.has(e.code)) return;
      throw e;
    }
    if (!now?.equals(prior)) throw Error('文件已在外部修改或移动，请另存为');
  };
  await replace(path, data, expected ? unchanged : undefined);
  if (afterCommit) await afterCommit().catch(() => {});
}
export function serialize(data) {
  const text = JSON.stringify(validate(data));
  if (Buffer.byteLength(text) > 134217728) throw Error('工程超过 128 MiB');
  return text;
}
export class Drafts {
  constructor(dir) {
    this.dir = dir;
  }
  path(id) {
    if (!validId(id)) throw Error('工程编号无效');
    return join(this.dir, id + '.rsn');
  }
  async write(data) {
    const text = serialize(data),
      path = this.path(data.project.id);
    await atomic(path, text, { backup: true });
  }
  async read(id) {
    const path = this.path(id);
    for (const suffix of ['', '.bak']) {
      try {
        const result = validate(JSON.parse(await readFile(path + suffix, 'utf8')));
        if (result.project.id === id) return { ...result, backup: !!suffix };
      } catch {}
    }
    throw Error('无法恢复该草稿');
  }
  async recent() {
    await mkdir(this.dir, { recursive: true });
    const list = [];
    for (const file of await readdir(this.dir)) {
      const id = file.split('.')[0];
      if (!validId(id) || !/^[-a-f0-9]+\.rsn(\.bak)?$/i.test(file) || list.some((r) => r.id === id))
        continue;
      try {
        const { project, backup } = await this.read(id);
        list.push({
          id,
          revision: project.revision,
          backup,
          name: project.name,
          date: (await stat(this.path(id) + (backup ? '.bak' : ''))).mtimeMs,
        });
      } catch {}
    }
    return list.sort((a, b) => b.date - a.date);
  }
}
