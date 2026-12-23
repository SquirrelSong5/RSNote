import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { atomic, hash } from '../native/storage.js';

const real = fs.rename;
async function setup(t: TestContext) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'rsnote-retry-'));
  const path = join(dir, '曲子.rsn');
  await fs.writeFile(path, 'old');
  t.after(async () => {
    fs.rename = real;
    syncBuiltinESMExports();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  // Fail the first `times` renames, optionally acting as another program meanwhile.
  const fail = (code: string, times: number, meanwhile?: () => Promise<void>) => {
    const calls = { count: 0 };
    fs.rename = async (from, to) => {
      if (calls.count++ >= times) return real(from, to);
      await meanwhile?.();
      throw Object.assign(Error(code + ': rename'), { code });
    };
    syncBuiltinESMExports();
    return calls;
  };
  return { dir, path, fail };
}

for (const code of ['EPERM', 'EACCES', 'EBUSY'])
  test(`a save survives a brief ${code}`, async (t) => {
    const { dir, path, fail } = await setup(t);
    const calls = fail(code, 3);
    await atomic(path, 'new', { expected: hash('old') });
    assert.equal(calls.count, 4);
    assert.equal(await fs.readFile(path, 'utf8'), 'new');
    assert.deepEqual(await fs.readdir(dir), ['曲子.rsn']);
  });

test('a file that stays busy reports the original error and keeps the old content', async (t) => {
  const { dir, path, fail } = await setup(t);
  fail('EPERM', Infinity);
  const start = performance.now();
  await assert.rejects(atomic(path, 'new', { expected: hash('old') }), { code: 'EPERM' });
  const spent = performance.now() - start;
  assert.ok(spent > 900 && spent < 5000, `${spent} ms`);
  assert.equal(await fs.readFile(path, 'utf8'), 'old');
  assert.deepEqual(await fs.readdir(dir), ['曲子.rsn']);
});

test('other errors are not retried', async (t) => {
  const { path, fail } = await setup(t);
  const calls = fail('ENOSPC', Infinity);
  await assert.rejects(atomic(path, 'new'), { code: 'ENOSPC' });
  assert.equal(calls.count, 1);
});

test('an external save during the retry is never overwritten', async (t) => {
  const { path, fail } = await setup(t);
  fail('EBUSY', 1, () => fs.writeFile(path, 'external'));
  await assert.rejects(atomic(path, 'new', { expected: hash('old') }), /外部修改/);
  assert.equal(await fs.readFile(path, 'utf8'), 'external');
});

test('a real Windows lock is waited out', { skip: process.platform !== 'win32' }, async (t) => {
  const { path } = await setup(t);
  const holder = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command',
      "$f=[IO.File]::Open($env:RSNOTE_LOCK,'Open','Read','None');[Console]::Out.WriteLine('held');Start-Sleep -Milliseconds 300;$f.Close()"],
    { windowsHide: true, env: { ...process.env, RSNOTE_LOCK: path }, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const exited = once(holder, 'exit');
  await once(holder.stdout, 'data');
  await atomic(path, 'new');
  assert.equal(await fs.readFile(path, 'utf8'), 'new');
  await exited;
});
