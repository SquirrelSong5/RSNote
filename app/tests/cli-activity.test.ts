import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  copyFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { activityDir, readCliActivity } from '../native/cli-activity.ts';

test('CLI activities follow actual project, scope and selected changes without altering stdout', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'rsnote-cli-events-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const profile = join(root, 'profile'),
    path = join(root, 'private.rsn');
  const exe = process.env.RSNOTE_ACTIVITY_TEST_EXE ?? process.execPath;
  const main = process.env.RSNOTE_ACTIVITY_TEST_EXE ? [] : [resolve('cli/main.js')];
  const options = {
    cwd: root,
    windowsHide: true,
    env: {
      ...process.env,
      RSNOTE_PROFILE: profile,
      RSNOTE_AUDIO_SINK: root,
      RSNOTE_SESSION: 'secret-session',
    },
  };
  const read = () => readCliActivity(profile, path);
  function run(args: string[], input?: string, status = 0) {
    const r = spawnSync(exe, [...main, ...args, '--json'], {
      ...options,
      input,
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.equal(r.status, status, r.stderr);
    assert.equal(status ? r.stdout : r.stderr, '');
    return JSON.parse(status ? r.stderr : r.stdout);
  }
  run(['--version']);
  assert.equal(existsSync(activityDir(profile)), false);
  run(['new', '--game', '26.1.2', '--out', 'base.rsn']);
  run(
    ['edit', 'base.rsn', '--ops', '-', '--out', path],
    JSON.stringify([{ op: 'note.add', track: 1, t: 7, midi: 64 }]),
  );
  const alias = join(root, 'other.rsn');
  copyFileSync(path, alias);
  const inspection = run([path, '--track', '1', '--start', '6', '--end', '9']);
  assert.equal(inspection.notes.length, 1);
  assert.deepEqual(await readCliActivity(profile, alias), []);
  assert.deepEqual(await readCliActivity(profile, null), []);
  const inspected = (await read())[0];
  assert.equal(inspected.command, 'inspect');
  assert.equal(inspected.start, 6);
  assert.equal(inspected.end, 9);
  assert.equal(inspected.before[0].midi, 64);
  assert.match(inspected.session!, /^[a-f0-9]{16}$/);
  run(['propose', path, '--track', '1', '--shift', '2', '--out', 'change.rsnp']);
  const proposal = (await read())[0];
  assert.equal(proposal.before[0].t, 7);
  assert.equal(proposal.after[0].t, 9);
  assert.equal(proposal.session, inspected.session);
  run(['propose', path, '--tracks', '1', '--transpose', '2', '--dry-run']);
  assert.equal((await read())[0].after[0].midi, 66);
  run(['apply', path, '--proposal', 'change.rsnp', '--dry-run']);
  assert.equal((await read())[0].after[0].t, 9);
  run(['play', path, '--proposal', 'change.rsnp', '--side', 'before']);
  assert.equal((await read())[0].side, 'before');
  run(['export', path, '--track', '1', '--out', 'out.mid']);
  assert.deepEqual((await read())[0].tracks, [1]);
  run(
    ['edit', path, '--ops', '-', '--dry-run'],
    JSON.stringify([{ op: 'note.delete', track: 1, start: 7, end: 8 }]),
  );
  const edit = (await read())[0];
  assert.equal(edit.before[0].t, 7);
  assert.deepEqual(edit.after, []);
  assert.ok(run(['inspect', path, '--track', '999'], undefined, 1).error);
  assert.equal((await read())[0].status, 'failed');

  // Two real processes wait on isolated stdin. One exits, one is interrupted.
  const children = [1, 2].map(() =>
    spawn(exe, [...main, 'edit', path, '--ops', '-', '--dry-run'], {
      ...options,
      env: { ...options.env, RSNOTE_SESSION: '' },
    }),
  );
  const exits = children.map((child) => once(child, 'exit'));
  try {
    let running;
    for (let i = 0; i < 100; i++) {
      running = (await read()).filter((r) => r.status === 'running');
      if (running.length === 2) break;
      await delay(50);
    }
    assert.equal(running.length, 2);
    assert.notEqual(running[0].id, running[1].id);
    assert.ok(running.every((r) => !r.session));
    children[0].stdin.end('[{"op":"note.add","track":1,"t":20,"midi":68}]');
    children[1].kill();
    await Promise.all(exits);
    const results = (await read()).filter((row) => running.some((r) => r.id === row.id));
    assert.deepEqual(results.map((r) => r.status).sort(), ['done', 'timeout']);
  } finally {
    for (const child of children) if (child.exitCode === null && !child.killed) child.kill();
    await Promise.all(exits);
  }
  const dir = activityDir(profile);
  for (const file of readdirSync(dir)) {
    const data = readFileSync(join(dir, file), 'utf8');
    assert.doesNotMatch(file + data, /private|secret-session|change\.rsnp|note\.add/);
    assert.ok(data.length < 16384);
  }
  // Simulate an expired terminal record without slowing every test down by six seconds.
  const file = readdirSync(dir).find(name => name.endsWith('-' + edit.id + '.json'));
  assert.ok(file);
  const old = Date.now() - 10000;
  const expired = join(dir, file.replace(String(edit.startedAt), String(old)));
  writeFileSync(expired, JSON.stringify({ ...edit, startedAt: old, updatedAt: old }));
  await read();
  assert.equal(existsSync(expired), false);
  const plain = () =>
    spawnSync(exe, [...main, 'inspect', path], {
      ...options,
      encoding: 'utf8',
      timeout: 30000,
    });
  const normal = plain();
  rmSync(dir, { recursive: true });
  writeFileSync(dir, 'unavailable');
  const blocked = plain();
  assert.equal(blocked.status, 0);
  assert.equal(blocked.stdout, normal.stdout);
  assert.equal(blocked.stderr, '');
});
