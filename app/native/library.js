import { fileKey as keyOf, priorVersion, versionFor, latestVersion } from './cli-versions.ts';
import { basename, dirname, join, isAbsolute } from 'node:path';
import { stat, readFile, readdir, mkdir, unlink } from 'node:fs/promises';
import { validate, validId } from '../domain/validate.js';
import { hash, atomic } from './storage.js';
import { noteCliProject, observeProjectIndex } from './project-observer.ts';

const entryPath = (profile, key) => join(profile, 'projects', key + '.json');
const validPath = (path) => typeof path === 'string' && isAbsolute(path) && /\.rsn$/i.test(path);
const signature = (info) => [info.ino, info.size, info.mtimeMs, info.ctimeMs].join('-');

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
    for (const draft of await this.drafts.recent()) {
      const hidden = await this.isRemoved(draft.id, draft.revision);
      if (removed !== hidden) continue;
      const link = this.prefs.binding(draft.id);
      const row = link && this.files.get(keyOf(link.path));
      if (!removed && row && link.revision === draft.revision && !draft.backup) {
        row.draftId ??= draft.id;
        row.date = Math.max(row.date, draft.date);
        continue;
      }
      entries.push({
        ...draft,
        draft: true,
        folder: link ? dirname(link.path) : '',
        path: link?.path,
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
    const { path, draftId } = row;
    let data;
    try {
      data = await readScore(path, await stat(path));
    } catch {
      if (!draftId) throw Error('工程文件已移动、损坏或不可访问。可从原位置重新打开。');
      const draft = await this.drafts.read(draftId);
      this.links.delete(draftId);
      return { ...draft, offline: true };
    }
    const localId = draftId || crypto.randomUUID();
    if (draftId) data.view = (await this.drafts.read(draftId)).view;
    await this.bind(localId, path, data.project, data.digest);
    data.project.id = localId;
    return data;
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
  async isRemoved(id, revision) {
    try {
      const marker = JSON.parse(await readFile(this.removedPath(id), 'utf8'));
      return marker.revision === revision;
    } catch {
      return false;
    }
  }
  async restoreDraft(id) {
    await this.drafts.read(id);
    await unlink(this.removedPath(id));
  }
  async forget(id) {
    const file = this.files.get(id);
    // Mark only the displayed revision. A later edit must be visible again.
    const draftId = file ? file.draftId : id;
    if (draftId) {
      const { project } = await this.drafts.read(draftId);
      if (!file || this.prefs.binding(draftId)?.revision === project.revision)
        await atomic(this.removedPath(draftId), JSON.stringify({ revision: project.revision }));
    }
    if (!file) return;
    await unlink(entryPath(this.profile, id));
    this.files.delete(id);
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
