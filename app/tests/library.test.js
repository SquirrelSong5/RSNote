import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Library, registerProject } from '../native/library.js';
import { Preferences } from '../native/preferences.js';
import { Drafts, hash, serialize, atomic } from '../native/storage.js';
import { blank, uid } from '../domain/score.js';

test('two writers with one initial digest cannot both commit', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rsnote-race-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'song.rsn'),
    source = serialize({ format: 'RSNote-prototype-1', project: { ...blank(), revision: uid() } });
  await writeFile(file, source);
  const results = await Promise.allSettled(
    ['a', 'b'].map((name) =>
      atomic(file, source.replace('"name":', '"take":"' + name + '","name":'), {
        backup: true,
        expected: hash(source),
      }),
    ),
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await readFile(file + '.bak', 'utf8'), source);
});

test('a clean draft follows its path, unsaved work stays distinct and missing files recover', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rsnote-index-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const drafts = new Drafts(join(dir, 'drafts')),
    prefs = new Preferences(dir, dir);
  const library = new Library(dir, drafts, prefs);
  const file = join(dir, 'song.rsn');
  const original = { ...blank(), revision: uid() };
  const doc = { format: 'RSNote-prototype-1', project: original };
  await writeFile(file, serialize(doc));
  await registerProject(dir, file, original.name);
  const [row] = await library.list();
  const local = await library.open(row.id);
  assert.notEqual(local.project.id, original.id);
  await drafts.write(local);
  assert.equal((await library.list()).length, 1);
  await writeFile(file, '{');
  await assert.rejects(library.changes(local.project.id));
  assert.equal((await library.open(row.id)).offline, true);
  local.project.revision = uid();
  await drafts.write(local);
  assert.equal((await library.list()).length, 2);
  const reopened = await library.open(local.project.id);
  assert.equal(reopened.dirty, true);
  await library.forget(row.id);
  assert.equal(await readFile(file, 'utf8'), '{');
  assert.equal((await library.list()).length, 1);
});
