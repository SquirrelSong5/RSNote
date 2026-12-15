import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'rsnote 校验 '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dist = join(root, 'dist');
  const unpacked = join(root, 'payload');
  const manifest = join(root, 'files.json');
  mkdirSync(join(dist, 'bin'), { recursive: true });
  writeFileSync(join(dist, 'RSNote.exe'), 'abc');
  writeFileSync(join(dist, 'bin', '乐 谱'), Buffer.from([0, 255]));
  cpSync(dist, unpacked, { recursive: true });
  function run(status: number, ...args: string[]) {
    const result = spawnSync(process.execPath, ['scripts/verify-installer.ts', ...args], {
      encoding: 'utf8',
      env: { ...process.env, TMPDIR: root, TEMP: root, TMP: root, RSNOTE_7ZIP: join(root, 'fake 7z') },
    });
    const log = result.stdout + result.stderr;
    assert.equal(result.status, status, log);
    return log;
  }
  run(0, 'snapshot', manifest, dist);
  return { root, dist, unpacked, manifest, run };
}

test('stable external snapshot and strict distribution check', t => {
  const { root, dist, manifest, run } = fixture(t);
  const files = JSON.parse(readFileSync(manifest, 'utf8'));
  assert.deepEqual(files.map(f => [f.path, f.size]), [['RSNote.exe', 3], ['bin/乐 谱', 2]]);
  assert.equal(files[0].sha256, createHash('sha256').update('abc').digest('hex'));
  run(2, 'snapshot', join(dist, 'bad.json'), dist);
  run(2, 'snapshot', manifest, dist);
  run(0, 'dist', manifest, dist);
  writeFileSync(join(dist, 'Uninstall.exe'), '');
  run(1, 'dist', manifest, dist);
  const bad = join(root, 'bad.json');
  for (const value of ['[]', '{', JSON.stringify([...files, files[0]])]) {
    writeFileSync(bad, value);
    run(2, 'payload', bad, dist);
  }
});

test('ignore only installer artifacts at root and report all differences', t => {
  const { unpacked, manifest, run } = fixture(t);
  mkdirSync(join(unpacked, '$PLUGINSDIR'));
  writeFileSync(join(unpacked, '$PLUGINSDIR', 'Wizard.exe'), '');
  writeFileSync(join(unpacked, 'Uninstall.exe'), '');
  run(0, 'payload', manifest, unpacked);
  writeFileSync(join(unpacked, 'RSNote.exe'), 'xyz');
  rmSync(join(unpacked, 'bin', '乐 谱'));
  writeFileSync(join(unpacked, 'bin', 'Uninstall.exe'), '');
  mkdirSync(join(unpacked, 'bin', '$PLUGINSDIR'));
  writeFileSync(join(unpacked, 'bin', '$PLUGINSDIR', 'x'), '');
  const log = run(1, 'payload', manifest, unpacked);
  assert.match(log, /CHANGED RSNote.exe/);
  assert.ok(log.includes('MISSING bin/乐 谱'));
  assert.ok(log.includes('EXTRA bin/Uninstall.exe'));
  assert.ok(log.includes('EXTRA bin/$PLUGINSDIR/x'));
});

test('simulated 7-Zip checks both installers and cleans up on failure',
  { skip: process.platform === 'win32' }, t => {
    const { root, manifest, unpacked, run } = fixture(t);
    const a = join(root, 'first package.exe');
    const b = join(root, 'second.exe');
    writeFileSync(a, 'one');
    writeFileSync(b, 'two');
    writeFileSync(join(root, 'fake 7z'), `#!/bin/sh
set -eu
[ "$1" = x ] && [ "$5" = -- ] || exit 7
out=${'$'}{4#-o}
[ -d "$out" ] && [ -z "$(ls -A "$out")" ] || exit 8
cp -R "$(dirname "$6")/payload/." "$out/"
case "$6" in *second.exe) echo extra > "$out/extra";; esac
`, { mode: 0o755 });
    run(0, 'installer', manifest, a);
    const log = run(1, 'installer', manifest, b, a);
    for (const data of ['one', 'two'])
      assert.ok(log.includes(createHash('sha256').update(data).digest('hex')));
    assert.ok(log.includes('EXTRA extra'));
    rmSync(unpacked, { recursive: true });
    run(2, 'installer', manifest, a);
    assert.ok(!readdirSync(root).some(name => name.startsWith('rsnote-verify-')));
  });
