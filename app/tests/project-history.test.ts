// 一份工程一行、打开时带回未保存的修改、历史版本和最近删除。只用临时目录。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Library, keepRemoved, registerProject } from '../native/library.js';
import { Preferences } from '../native/preferences.js';
import { Drafts, serialize, hash } from '../native/storage.js';
import { listVersions, readVersion, recordVersion, versionKey } from '../native/project-history.ts';
import { saveWithHistory } from '../cli/history.ts';
import { blank, uid } from '../domain/score.js';

async function setup(t: test.TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'rsnote-history-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const drafts = new Drafts(join(dir, 'drafts'));
  const prefs = new Preferences(dir, dir);
  return { dir, drafts, prefs, library: new Library(dir, drafts, prefs) };
}
const doc = (name: string, extra = {}) => ({
  format: 'RSNote-prototype-1',
  project: { ...blank(), revision: uid(), name, ...extra },
});

test('unsaved changes come back on open; a changed file waits for the user', async (t) => {
  const { dir, drafts, library } = await setup(t);
  const file = join(dir, 'song.rsn');
  const original = doc('原样');
  await writeFile(file, serialize(original));
  await registerProject(dir, file, '原样');
  const [row] = await library.list();
  assert.equal(row.unsaved, undefined);
  const local = await library.open(row.id);
  local.project.name = '改了没存';
  local.project.revision = uid();
  await drafts.write(local);

  const [marked] = await library.list();
  assert.equal(marked.unsaved, true);
  assert.equal(marked.draft, undefined);
  const kept = await library.open(marked.id);
  assert.equal(kept.recovered, 'kept');
  assert.equal(kept.dirty, true);
  assert.equal(kept.project.name, '改了没存');
  assert.ok(!('project' in ((await library.changes(local.project.id)) ?? {})));

  // Someone else (an AI) rewrote the file meanwhile.
  const external = doc('别人改的', { id: original.project.id });
  await writeFile(file, serialize(external));
  await library.list();
  const changed = await library.open(marked.id);
  assert.equal(changed.recovered, 'changed');
  assert.equal(changed.digest, hash(serialize(external)));
  // No second sync prompt until the user picks one side.
  assert.equal(await library.changes(local.project.id), undefined);

  // 看文件里的：the dropped edits land in history.
  const back = await library.discard(local.project.id);
  assert.equal(back.project.name, '别人改的');
  assert.equal(back.project.id, local.project.id);
  const versions = await listVersions(library.versionScope(local.project.id));
  const auto = versions.find((v) => v.kind === 'autosave');
  assert.ok(auto);
  assert.equal(auto.name, '改了没存');
  const { doc: again } = await readVersion(library.versionScope(local.project.id), auto.id);
  assert.equal(again.project.name, '改了没存');
});

test('history lists saves, CLI steps, .bak and old backups once each, never the current file', async (t) => {
  const { dir, drafts, prefs } = await setup(t);
  const file = join(dir, 'song.rsn');
  const first = doc('第一版');
  const text1 = serialize(first);
  await writeFile(file, text1);
  const scope = { profile: dir, path: file };
  await recordVersion(scope, 'save', text1, 1000);
  await recordVersion(scope, 'save', text1, 2000);
  const second = { ...first, project: { ...first.project, name: '第二版', revision: uid() } };
  const text2 = serialize(second);
  await saveWithHistory(file, text2, hash(text1));
  await recordVersion(scope, 'save', text2);
  const store = join(dir, 'history', versionKey(scope));
  assert.equal((await readdir(store)).length, 2, 'same content is stored once');
  assert.ok(existsSync(file + '.history'), 'CLI keeps its own history');

  // A backup from an earlier session of the same file.
  const old = doc('上次没存', { id: uid() });
  await drafts.write(old);
  await prefs.remember(old.project.id, file, { path: file, digest: hash(text1), writable: true, revision: first.project.revision, fileId: first.project.id });

  const list = await listVersions(scope);
  const names = list.map((e) => e.name);
  assert.deepEqual([...names].sort(), ['上次没存', '第一版'].sort());
  assert.equal(list.find((e) => e.name === '第一版')!.kind, 'save');
  assert.ok(list.every((e) => e.tracks >= 1 && e.notes === 0));
  await assert.rejects(readVersion(scope, 'ffffffffffffffff'), /找不到/);
});

test('history keeps the newest 50 snapshots per project', async (t) => {
  const { dir } = await setup(t);
  const scope = { profile: dir, id: uid() };
  for (let i = 0; i < 53; i++) await recordVersion(scope, 'autosave', serialize(doc('第' + i + '份')), 1000 + i);
  const files = await readdir(join(dir, 'history', versionKey(scope)));
  assert.equal(files.length, 50);
  assert.ok(!files.some((f) => f.startsWith('1000-')));
});

test('removing: a file only leaves the list, an unsaved project waits 30 days in 最近删除', async (t) => {
  const { dir, drafts, library } = await setup(t);
  const file = join(dir, 'song.rsn');
  await writeFile(file, serialize(doc('文件工程')));
  await registerProject(dir, file, '文件工程');
  const fresh = doc('没保存过');
  await drafts.write(fresh);
  const rows = await library.list();
  assert.equal(rows.length, 2);
  const unsaved = rows.find((r) => r.draft)!;
  assert.equal(unsaved.unsaved, true);

  await library.forget(rows.find((r) => !r.draft)!.id);
  assert.ok(existsSync(file));
  await library.forget(unsaved.id);
  assert.equal((await library.list()).length, 0);
  const [gone] = await library.list(true);
  assert.equal(gone.id, fresh.project.id);
  assert.ok(Date.now() - gone.removedAt < 60000);

  await library.restoreDraft(gone.id);
  assert.equal((await library.list()).length, 1);
  await library.forget(gone.id);
  await recordVersion({ profile: dir, id: gone.id }, 'autosave', serialize(fresh));
  // Age the marker past 30 days: the next listing clears it for good.
  const marker = library.removedPath(gone.id);
  await writeFile(marker, JSON.stringify({ revision: fresh.project.revision, at: Date.now() - keepRemoved - 1000 }));
  const past = new Date(Date.now() - keepRemoved - 1000);
  await utimes(marker, past, past);
  assert.deepEqual(await library.list(true), []);
  assert.ok(!existsSync(drafts.path(gone.id)));
  assert.ok(!existsSync(join(dir, 'history', 'draft-' + gone.id)));
});
