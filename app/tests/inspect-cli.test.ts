import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run as build } from '../cli/build.ts';
import { workflow } from '../cli/workflow.js';
import { blank, uid } from '../domain/score.js';

const defaults = {
  buildRouting: 'track',
  buildSupport: 'stone',
  buildLayout: 'snake',
  buildWidth: 48,
};

test('inspect 补齐旧工程的布线设置，--full 保留原字段', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-inspect-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, '旧工程.rsn');
  for (const fields of [
    {},
    { buildWidth: 32 },
    { buildSupport: 'bricks', buildRouting: 'compact' },
  ]) {
    const project = { ...blank(), revision: uid(), ...fields };
    const raw = JSON.stringify({ format: 'RSNote-prototype-1', project });
    writeFileSync(file, raw);
    assert.partialDeepStrictEqual(await workflow('inspect', [file], {}), {
      ...defaults,
      ...fields,
    });
    const full = await workflow('inspect', [file], { full: true });
    assert.ok('project' in full);
    assert.deepEqual(full.project, project);
    assert.equal(readFileSync(file, 'utf8'), raw);
  }
});

test('inspect 按轨读取 configure 另存的布线设置，保留未覆盖项', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-inspect-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, '原曲.rsn');
  const out = join(dir, '分组.rsn');
  const project = { ...blank(), revision: uid(), buildWidth: 36, buildRouting: 'instrument' };
  writeFileSync(file, JSON.stringify({ format: 'RSNote-prototype-1', project }));
  await build([
    'configure',
    file,
    '--routing',
    'group',
    '--support',
    'polished_andesite',
    '--layout',
    'straight',
    '--out',
    out,
  ]);
  assert.partialDeepStrictEqual(await workflow('inspect', [out], { track: '1' }), {
    buildRouting: 'group',
    buildSupport: 'polished_andesite',
    buildLayout: 'straight',
    buildWidth: 36,
    notes: [],
  });
});
