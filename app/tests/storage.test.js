import { sketch } from './legacy.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Drafts, hash, atomic, serialize } from '../native/storage.js';
import { uid } from '../domain/score.js';
test('atomic backup, external conflict, damaged draft and traversal', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rsnote-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const drafts = new Drafts(dir),
    project = { ...sketch(), revision: uid() },
    data = { format: 'RSNote-prototype-1', project };
  const path = drafts.path(project.id);
  await drafts.write(data);
  const prior = serialize(data);
  project.name = '第二版';
  await drafts.write(data);
  await drafts.write(data);
  assert.equal(await readFile(path + '.bak', 'utf8'), prior);
  await assert.rejects(atomic(path, prior, { expected: hash(prior) }));
  assert.equal((await drafts.read(project.id)).project.name, '第二版');
  await writeFile(path, '{');
  assert.equal((await drafts.recent())[0].id, project.id);
  assert.equal((await drafts.read(project.id)).backup, true);
  await drafts.write(data);
  await drafts.write(data);
  assert.equal(await readFile(path + '.bak', 'utf8'), prior);
  assert.throws(() => drafts.path('../bad'));
  assert.ok(!(await readdir(dir)).some((f) => f.endsWith('.tmp')));
});
