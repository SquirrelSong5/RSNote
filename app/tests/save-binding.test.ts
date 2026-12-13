import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { blank, uid } from '../domain/score.js';
import { Library } from '../native/library.js';
import { Preferences } from '../native/preferences.js';
import { Drafts, hash, serialize } from '../native/storage.js';

test('failed binding, restart and backup recovery cannot redirect an active save', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'rsnote-save-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const drafts = new Drafts(join(root, 'drafts'));
  const prefs = new Preferences(root, root);
  const library = new Library(root, drafts, prefs);
  const a = join(root, 'A.rsn'),
    b = join(root, 'B.rsn');
  const project = { ...blank(), revision: uid() };
  const text = serialize({ format: 'RSNote-prototype-1', project });
  await writeFile(a, text);
  await writeFile(b, text);
  const id = uid();
  const doc = await library.attach(id, a);
  await drafts.write(doc);
  const failure = t.mock.method(prefs, 'remember', async () => {
    throw Error('disk full');
  });
  await assert.rejects(library.bind(id, b, project, hash(text)), /disk full/);
  failure.mock.restore();
  assert.equal(library.links.get(id).path, a);
  assert.equal(prefs.binding(id).path, a);

  await library.bind(id, b, project, hash(text));
  doc.project.revision = uid();
  await drafts.write(doc);
  const restarted = new Library(root, drafts, new Preferences(root, root));
  assert.equal((await restarted.open(id)).dirty, true);
  assert.equal(restarted.links.get(id).writable, true);
  assert.equal(restarted.links.get(id).path, b);
  await writeFile(drafts.path(id), '{');
  const backup = await restarted.open(id);
  assert.equal(backup.backup, true);
  assert.equal(restarted.links.has(id), false);
  await drafts.write(backup);
  await restarted.open(id);
  assert.equal(restarted.links.has(id), false);
  assert.equal(await restarted.attach(uid(), a + '.bak'), undefined);
});
