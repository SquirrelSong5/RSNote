import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./minecraft-java/server-verify.ts', import.meta.url));

test('Minecraft server verification skips without explicit consent and runs without write or spawn access', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'rsnote-minecraft-consent-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const empty = join(root, 'empty');
  const declined = join(root, 'declined');
  const eula = join(declined, 'eula.txt');
  const declinedText = '# eula=true\r\neula=false\r\n';
  mkdirSync(empty);
  mkdirSync(declined);
  writeFileSync(eula, declinedText);
  const output = join(root, 'output');

  for (const args of [[], ['--server-dir', empty], ['--server-dir', declined]]) {
    const run = spawnSync(process.execPath, [
      '--permission', '--allow-fs-read=*', script, ...args,
      '--java', join(root, 'never-run.exe'), '--jar', join(root, 'never-read.jar'), '--out', output,
    ], { cwd: root, windowsHide: true, encoding: 'utf8' });
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^SKIP /);
    assert.equal(run.stderr, '');
  }

  assert.equal(existsSync(output), false);
  assert.deepEqual(readdirSync(root).sort(), ['declined', 'empty']);
  assert.deepEqual(readdirSync(empty), []);
  assert.deepEqual(readdirSync(declined), ['eula.txt']);
  assert.equal(readFileSync(eula, 'utf8'), declinedText);
});
