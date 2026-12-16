import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'rsnote-undo-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = (name: string) => join(root, name);
  function run(args: string[], error?: RegExp, input?: string) {
    const r = spawnSync(process.execPath, [resolve('cli/main.js'), ...args, '--json'], {
      cwd: root,
      windowsHide: true,
      timeout: 30000,
      encoding: 'utf8',
      input,
      env: { ...process.env, RSNOTE_PROFILE: file('profile'), RSNOTE_AUDIO_SINK: root },
    });
    assert.equal(r.status, error ? 1 : 0, args.join(' ') + ' ' + r.stderr);
    const data = JSON.parse(error ? r.stderr : r.stdout);
    if (error) assert.match(data.error, error);
    return data;
  }
  const initial = run(['new', '--game', '26.1.2', '--name', '0', '--out', 'a.rsn']);
  const place = (revision: string) => ['--in-place', '--revision', revision];
  const edit = (revision: string, name: string, err?: RegExp) =>
    run(
      ['edit', 'a.rsn', '--ops', '-', ...place(revision)],
      err,
      JSON.stringify([{ op: 'project', name }]),
    );
  const history = () => run(['history', 'a.rsn']);
  return { file, run, initial, place, edit, history };
}

test('32-step CLI undo and redo, restore, branch, save-as and dry-run', (t) => {
  const { file, run, initial, place, edit, history } = fixture(t);
  const revisions = [initial.revision];
  for (let i = 1; i <= 33; i++) revisions.push(edit(revisions.at(-1), String(i)).revision);
  const previous = history();
  assert.equal(previous.limit, 32);
  assert.deepEqual(
    previous.undo.map((e) => e.revision),
    revisions.slice(1, -1).reverse(),
  );
  assert.deepEqual(previous.redo, []);
  const save = file('a.rsn');
  const raw = readFileSync(save);
  run(['restore', 'a.rsn', '--to', revisions[0], '--dry-run'], /历史版本/);
  run(['undo', 'a.rsn', '--steps', '0', '--dry-run'], /steps/);
  run(['undo', 'a.rsn', '--steps', '33', '--dry-run'], /steps/);
  run(['redo', 'a.rsn', '--dry-run'], /重做/);
  run(['history', 'a.rsn', '--revision', revisions[1]], /版本/);
  run(['undo', 'a.rsn', ...place(revisions[1])], /版本/);
  const check = run(['undo', 'a.rsn', '--steps', '32', '--dry-run']);
  assert.equal(check.revision, revisions[1]);
  run(['restore', 'a.rsn', '--to', revisions[4], '--out', 'copy.rsn']);
  assert.equal(run(['inspect', 'copy.rsn']).project, '4');
  assert.deepEqual(run(['history', 'copy.rsn']).undo, []);
  assert.deepEqual(history(), previous);
  assert.deepEqual(readFileSync(save), raw);
  const moved = run(['undo', 'a.rsn', '--steps', '32', ...place(revisions[33])]);
  assert.equal(moved.revision, revisions[1]);
  assert.deepEqual(
    history().redo.map((e) => e.revision),
    revisions.slice(2),
  );
  run(['redo', 'a.rsn', '--steps', '3', ...place(revisions[1])]);
  run(['restore', 'a.rsn', '--to', revisions[9], ...place(revisions[4])]);
  const branch = edit(revisions[9], 'branch');
  assert.equal(history().revision, branch.revision);
  assert.equal(history().undo.length, 9);
  assert.deepEqual(history().redo, []);
  assert.equal(readdirSync(save + '.history').filter((s) => s.endsWith('.gz')).length, 9);
  run(['restore', 'a.rsn', '--to', revisions[10], '--dry-run'], /历史版本/);
  assert.equal(run(['inspect', 'a.rsn.bak']).project, '9');
});

test('legacy backup, stale file, interrupted writes, damaged and foreign snapshots', (t) => {
  const { file, run, initial, place, edit, history } = fixture(t);
  const path = file('a.rsn'),
    bak = path + '.bak',
    dir = path + '.history';
  const old = JSON.parse(readFileSync(path, 'utf8'));
  old.project.name = 'legacy';
  old.project.revision = 'abcd';
  writeFileSync(bak, JSON.stringify(old));
  assert.equal(history().undo[0].name, 'legacy');
  assert.equal(run(['undo', 'a.rsn', '--dry-run']).project, 'legacy');
  assert.ok(!existsSync(dir));
  run(['undo', 'a.rsn', ...place(initial.revision)]);
  assert.equal(run(['redo', 'a.rsn', ...place('abcd')]).revision, initial.revision);
  const raw = readFileSync(path),
    previous = history();
  writeFileSync(path + '.rsnote-lock', 'busy');
  edit(initial.revision, 'busy', /保存工程/);
  unlinkSync(path + '.rsnote-lock');
  assert.deepEqual(history(), previous);
  renameSync(bak, bak + '.temp');
  mkdirSync(bak);
  edit(initial.revision, 'fail', /EISDIR|EPERM|EACCES|ENOTDIR|EEXIST/);
  assert.deepEqual(readFileSync(path), raw);
  assert.deepEqual(history(), previous);
  rmSync(bak, { recursive: true });
  renameSync(bak + '.temp', bak);
  const next = edit(initial.revision, 'later');
  const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
  writeFileSync(join(dir, index.states[0].list[1].digest + '.gz'), 'broken');
  run(['undo', 'a.rsn', ...place(next.revision)], /历史损坏/);
  assert.equal(run(['inspect', 'a.rsn']).project, 'later');
  run(['new', '--game', '26.1.2', '--out', 'b.rsn']);
  copyFileSync(path, file('b.rsn.bak'));
  run(['undo', 'b.rsn', '--dry-run'], /不属于/);
  const changed = JSON.parse(readFileSync(path, 'utf8'));
  changed.project.name = 'external';
  writeFileSync(path, JSON.stringify(changed));
  assert.deepEqual(history().undo, []);
  run(['undo', 'a.rsn', ...place(next.revision)], /撤销历史/);
  assert.equal(run(['inspect', 'a.rsn']).project, 'external');
  edit(next.revision, 'new branch');
  assert.deepEqual(history().undo, [{ revision: next.revision, name: 'external' }]);
  assert.equal(readdirSync(dir).filter((name) => name.endsWith('.gz')).length, 1);
});
