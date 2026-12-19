import { fileKey as keyOf, priorVersion, versionFor, latestVersion } from './cli-versions.ts';
import { basename, dirname, join, isAbsolute } from 'node:path';
import { stat, readFile, readdir, mkdir, unlink } from 'node:fs/promises';
import { dropVersions, recordVersion } from './project-history.ts';
import { validate, validId } from '../domain/validate.js';
import { hash, atomic } from './storage.js';
import { noteCliProject, observeProjectIndex } from './project-observer.ts';

const entryPath = (profile, key) => join(profile, 'projects', key + '.json');
const validPath = (path) => typeof path === 'string' && isAbsolute(path) && /\.rsn$/i.test(path);
const signature = (info) => [info.ino, info.size, info.mtimeMs, info.ctimeMs].join('-');
// 「最近删除」只收从未保存过的工程，30 天后连同自动备份一起清除。
export const keepRemoved = 30 * 24 * 3600 * 1000;

// One small, atomically replaced record per file. Concurrent CLI processes never
// have to rewrite a shared list, and copies may legitimately share a score ID.
export async function registerProject(profile, path, name, options = {}) {
  if (!validPath(path)) throw Error('无效的工程路径');
  const id = keyOf(path);
  const entry = entryPath(profile, id);
  const { source, expected, digest, session, openInDesktop } = options;
  const version = source && digest && expected
    ? await versionFor(dirname(entry), source, expected, digest, session)
    : digest ? await priorVersion(dirname(entry), id, digest) : undefined;
  await atomic(entry, JSON.stringify({ path, name, date: Date.now(), version }));
  if (openInDesktop) await noteCliProject(dirname(entry), id).catch(() => {});
}

async function readScore(path, info) {
  if (!info.isFile() || info.size > 134217728) throw Error('工程文件无效或超过 128 MiB');
  const bytes = await readFile(path);
  return {
    ...validate(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))),
    digest: hash(bytes),
  };
}

export class Library {
  constructor(profile, drafts, prefs) {
    this.profile = profile;
    this.drafts = drafts;
    this.prefs = prefs;
    this.dir = join(profile, 'projects');
    this.files = new Map();
    this.links = new Map();
  }
  observe(changed) {
    return observeProjectIndex(this.dir, changed);
  }
  async list(removed = false) {
    await mkdir(this.dir, { recursive: true });
    this.files.clear();
    const entries = [];
    for (const name of await readdir(this.dir)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      try {
        const r = JSON.parse(await readFile(join(this.dir, name), 'utf8'));
        if (
          !validPath(r.path) ||
          typeof r.name !== 'string' ||
          r.name.length > 1024 ||
          !Number.isFinite(r.date)
        )
          continue;
        const id = keyOf(r.path);
        if (id + '.json' !== name) continue;
        // Opening a file refreshes the recent index, not the file's modification time.
        const file = removed ? undefined : await stat(r.path).catch(() => undefined);
        this.files.set(id, {
          id,
          name: r.name,
          path: r.path,
          date: r.date,
          modifiedAt: file?.isFile() ? file.mtime.getTime() : null,
          folder: dirname(r.path),
        });
      } catch {
        /* A damaged index entry must not hide other projects. */
      }
    }
    const now = Date.now();
    // 一份工程只占一行。自动备份并到它的文件行上，只在有未保存的修改时加标记。
    for (const draft of await this.drafts.recent()) {
      const link = this.prefs.binding(draft.id);
      const row = link && this.files.get(keyOf(link.path));
      if (row) {
        if (removed || row.draftId) continue;
        row.draftId = draft.id;
        row.date = Math.max(row.date, draft.date);
        if (!link.digest || draft.revision !== link.revision) row.unsaved = true;
        continue;
      }
      // 文件已从列表移除。它的自动备份留在历史版本里，不再单列一行。
      if (link?.digest) continue;
      const marker = await this.removedMarker(draft.id, draft.revision);
      if (marker && now - marker.at > keepRemoved) {
        await this.purge(draft.id);
        continue;
      }
      if (removed !== !!marker) continue;
      entries.push({
        ...draft,
        draft: true,
        unsaved: true,
        folder: link ? dirname(link.path) : '',
        path: link?.path,
        ...(marker ? { removedAt: marker.at } : {}),
      });
    }
    return [...entries, ...(removed ? [] : this.files.values())].sort((a, b) => b.date - a.date);
  }
  // Only called after reading an actual project file or committing a user-selected target.
  async bind(id, path, project, digest) {
    const link = { path, digest, writable: true, revision: project.revision, fileId: project.id };
    await registerProject(this.profile, path, project.name, { digest });
    await this.prefs.remember(id, path, link);
    this.links.set(id, link);
  }
  async attach(id, path) {
    if (!validId(id) || !validPath(path)) return;
    const data = await readScore(path, await stat(path));
    await this.bind(id, path, data.project, data.digest);
    data.project.id = id;
    return data;
  }
  async open(id) {
    const row = this.files.get(id);
    if (!row) {
      const draft = await this.drafts.read(id);
      const link = this.prefs.binding(id);
      // A backup can predate Save As. Don't reattach it after autosave repairs the draft.
      if (draft.backup && link?.digest) await this.prefs.remember(id, link.path);
      this.links.delete(id);
      if (link?.digest && validPath(link.path) && !draft.backup) this.links.set(id, link);
      return { ...draft, dirty: !!link?.digest && draft.project.revision !== link.revision };
    }
    const { path, draftId, unsaved } = row;
    let data;
    try {
      data = await readScore(path, await stat(path));
    } catch {
      if (!draftId) throw Error('工程文件已移动、损坏或不可访问。可从原位置重新打开。');
      const draft = await this.drafts.read(draftId);
      this.links.delete(draftId);
      return { ...draft, offline: true };
    }
    if (draftId && unsaved) {
      const draft = await this.drafts.read(draftId);
      const link = this.prefs.binding(draftId);
      if (link?.digest && draft.project.revision !== link.revision) {
        // 直接带回上次没保存的修改。文件在此期间被改过时，先不提示同步，由打开提示让用户选。
        const base = { ...link };
        if (data.digest !== link.digest) {
          base.pending = { digest: data.digest, revision: data.project.revision, fileId: data.project.id };
          base.stamp = signature(await stat(path));
        }
        this.links.set(draftId, base);
        return {
          ...draft,
          dirty: true,
          recovered: data.digest === link.digest ? 'kept' : 'changed',
          digest: data.digest,
        };
      }
    }
    const localId = draftId || crypto.randomUUID();
    if (draftId) data.view = (await this.drafts.read(draftId)).view;
    await this.bind(localId, path, data.project, data.digest);
    data.project.id = localId;
    return data;
  }
  // 丢弃未保存的修改，回到文件里的样子。丢掉的内容先存进历史版本。
  async discard(id) {
    const link = this.links.get(id) ?? this.prefs.binding(id);
    if (!validId(id) || !link?.digest || !validPath(link.path)) throw Error('这个工程还没有保存成文件');
    const draft = await readFile(this.drafts.path(id)).catch(() => undefined);
    if (draft) await recordVersion({ profile: this.profile, path: link.path }, 'autosave', draft).catch(() => {});
    const data = await readScore(link.path, await stat(link.path));
    await this.bind(id, link.path, data.project, data.digest);
    data.project.id = id;
    return data;
  }
  // 历史版本的范围：已保存的工程按文件，从未保存的按本机编号。
  versionScope(id) {
    if (!validId(id)) throw Error('工程编号无效');
    const link = this.links.get(id) ?? this.prefs.binding(id);
    return { profile: this.profile, id, path: link?.digest && validPath(link.path) ? link.path : undefined };
  }
  async reveal(id) {
    const path = this.files.get(id)?.path || (await this.prefs.locate(id));
    if (!path || !(await stat(path)).isFile()) throw Error('找不到工程文件');
    return path;
  }
  removedPath(id) {
    if (!validId(id)) throw Error('草稿 ID 无效');
    return join(this.profile, 'removed-drafts', id + '.json');
  }
  async removedMarker(id, revision) {
    try {
      const path = this.removedPath(id);
      const marker = JSON.parse(await readFile(path, 'utf8'));
      if (marker.revision !== revision) return;
      return { at: Number.isFinite(marker.at) ? marker.at : (await stat(path)).mtimeMs };
    } catch {
      return undefined;
    }
  }
  async isRemoved(id, revision) {
    return !!(await this.removedMarker(id, revision));
  }
  async purge(id) {
    const path = this.drafts.path(id);
    for (const file of [path, path + '.bak', this.removedPath(id), join(this.profile, 'locations', id + '.json')])
      await unlink(file).catch(() => {});
    await dropVersions(this.profile, id).catch(() => {});
  }
  async restoreDraft(id) {
    await this.drafts.read(id);
    await unlink(this.removedPath(id));
  }
  // 文件行：只从列表拿掉，文件和自动备份都不动。从未保存的工程：进「最近删除」。
  async forget(id) {
    const file = this.files.get(id);
    if (file) {
      await unlink(entryPath(this.profile, id));
      this.files.delete(id);
      return;
    }
    const { project } = await this.drafts.read(id);
    await atomic(this.removedPath(id), JSON.stringify({ revision: project.revision, at: Date.now() }));
  }
  async followVersion(id, since, session) {
    const link = this.links.get(id);
    if (!link || !Number.isSafeInteger(since) || since <= 0) return;
    const target = await latestVersion(this.dir, link, since, session);
    if (!target || !validPath(target.path)) return;
    const data = await readScore(target.path, await stat(target.path));
    if (data.digest !== target.version.digest || this.links.get(id) !== link) return;
    // Each file has its own draft and save destination, even if the score IDs match.
    const localId = crypto.randomUUID();
    await this.bind(localId, target.path, data.project, data.digest);
    data.project.id = localId;
    return {project:data.project, file:basename(target.path), at:target.version.at, session:target.version.session};
  }
  async changes(id) {
    const link = this.links.get(id);
    if (!link) return;
    let info;
    try {
      info = await stat(link.path);
    } catch (error) {
      link.stamp = null;
      throw error;
    }
    const stamp = signature(info);
    if (stamp === link.stamp) return;
    link.stamp = stamp;
    const data = await readScore(link.path, info);
    link.pending = null;
    if (data.digest === link.digest) return { unchanged: true };
    link.pending = {
      digest: data.digest,
      revision: data.project.revision,
      fileId: data.project.id,
    };
    data.project.id = id;
    return data;
  }
  async accept(id, digest) {
    const link = this.links.get(id);
    if (!link?.pending || link.pending.digest !== digest) throw Error('文件再次发生变化');
    const next = { path: link.path, writable: link.writable, ...link.pending };
    await this.prefs.remember(id, link.path, next);
    this.links.set(id, next);
  }
}
