import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { blockEvents, fullScore } from './full-score.ts';

test('CLI 完整生成线路，拒绝旧命令和删音参数且不写文件', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'rsnote-full-cli-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const { project, expected } = fullScore();
  const raw = JSON.stringify({ format: 'RSNote-prototype-1', project });
  const file = join(cwd, 'song.rsn'),
    out = join(cwd, 'result.rsn');
  writeFileSync(file, raw);
  function call(args: string[], fail = false) {
    const result = spawnSync(
      process.execPath,
      [join(import.meta.dirname, '../cli/main.js'), ...args, '--json'],
      {
        cwd,
        windowsHide: true,
        env: { ...process.env, RSNOTE_PROFILE: join(cwd, 'profile') },
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
      },
    );
    assert.equal(result.status, fail ? 1 : 0, result.stderr || result.error?.message);
    return JSON.parse(fail ? result.stderr : result.stdout);
  }
  const plan = call(['build', 'plan', file]);
  assert.deepEqual(
    blockEvents(plan.blocks),
    expected.map(({ id, t, r, i, k }) => [id, t, r, i, k]),
  );
  assert.equal(call(['build', 'materials', file]).materials.note_block, expected.length);
  for (const option of ['--apply', '--preview']) {
    const result = call(
      ['optimize', file, '--blocks', '512', '--protect', '1', option, 'auto', '--out', out],
      true,
    );
    assert.match(result.error, /build plan.*build materials/);
  }
  for (const option of ['--blocks', '--protect', '--apply', '--preview']) {
    assert.ok(call(['build', 'plan', file, option, '1'], true).error.includes(option));
  }
  assert.equal(existsSync(out), false);
  assert.equal(readFileSync(file, 'utf8'), raw);
});
