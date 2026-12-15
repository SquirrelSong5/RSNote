import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { skillTargets } from '../domain/skill-targets.ts';
import { skillIcons } from '../ui/skill-icons.ts';
import { manageSkill, readSkill } from '../native/skills.js';

if (!process.env.RSNOTE_SKILL_CHILD)
  test('every documented target resolves inside a disposable home and preserves conflicts', (t) => {
    const home = mkdtempSync(join(tmpdir(), 'rsnote-skills-'));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    // os.homedir() on Windows is resolved at process startup.
    const script = `
    import {homedir} from 'node:os';
    import assert from 'node:assert/strict';
    import {exercise} from './tests/skill-targets.test.ts';
    assert.equal(homedir(),process.env.USERPROFILE);
    exercise(homedir());
  `;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      windowsHide: true,
      env: {
        USERPROFILE: home,
        HOME: home,
        SystemRoot: process.env.SystemRoot,
        RSNOTE_SKILL_CHILD: '1',
      },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
  });

export function exercise(home: string) {
  const files = readSkill(resolve('.'));
  const docs = readFileSync('../docs/命令行.md', 'utf8');
  const paths = new Set<string>();
  for (const [id, { name, root, icon, env }] of Object.entries(skillTargets)) {
    const path = join(home, root, 'skills', 'rsnote');
    const line = docs.split('\n').find((s) => s.startsWith('| [' + name + ']('));
    assert.ok(line?.includes('| `' + id + '` | `~/' + root + '/skills`'), id);
    if (id !== 'agents') assert.match(skillIcons[icon], /^<svg /);
    assert.equal(manageSkill(files, id).path, path);
    assert.equal(manageSkill(files, id).status, paths.has(path) ? 'installed' : 'missing');
    paths.add(path);
    for (let i = 0; i < 2; i++) assert.equal(manageSkill(files, id, 'install').status, 'installed');
    const entry = join(path, 'SKILL.md');
    writeFileSync(entry, 'keep');
    assert.equal(manageSkill(files, id).status, 'conflict');
    assert.throws(() => manageSkill(files, id, 'install'), /保留/);
    assert.equal(readFileSync(entry, 'utf8'), 'keep');
    writeFileSync(entry, files['SKILL.md']);
    if (env) {
      process.env[env] = join(home, 'override', id);
      assert.equal(
        manageSkill(files, id, 'install').path,
        join(home, 'override', id, 'skills', 'rsnote'),
      );
      process.env[env] = 'relative';
      assert.throws(() => manageSkill(files, id), /绝对路径/);
      delete process.env[env];
    }
  }
  for (const bad of ['__proto__', 'constructor', '../escape', 'unknown'])
    assert.throws(() => manageSkill(files, bad, 'install'));
  assert.throws(() => manageSkill(files, 'agents', 'remove'));
}
