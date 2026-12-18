import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { installedState, manifestFile, skillManifest, textHash } from '../domain/skill-version.ts';
import { bundledSkills } from '../native/skill-files.ts';
import { manageSkill, skillNotice, updateSkills } from '../native/skills.js';

const bundled = bundledSkills(resolve('.'));

test('fingerprints ignore line endings and change with any listed file', () => {
  const files = bundled['rsnote-transcribe'];
  const crlf = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.replaceAll('\n', '\r\n')]));
  assert.equal(skillManifest('x', crlf).fingerprint, skillManifest('x', files).fingerprint);
  const changed = { ...files, 'references/cases.md': files['references/cases.md'] + ' ' };
  assert.notEqual(skillManifest('x', changed).fingerprint, skillManifest('x', files).fingerprint);
  assert.match(skillManifest('x', files).fingerprint, /^[0-9a-f]{12}$/);
});

test('only untouched older copies are outdated', () => {
  const files = bundled.rsnote;
  const read = (map: Record<string, string>) => (file: string) => map[file];
  assert.equal(installedState('rsnote', files, read(files)), 'installed');
  const old = { 'SKILL.md': 'old text' };
  // A manifest written by an earlier install vouches for its own files only.
  assert.equal(installedState('rsnote', files, read(old), skillManifest('rsnote', old)), 'outdated');
  assert.equal(installedState('rsnote', files, read({ 'SKILL.md': 'edited' }), skillManifest('rsnote', old)), 'conflict');
  assert.equal(installedState('rsnote', files, read(old), skillManifest('rsnote-transcribe', old)), 'conflict');
  assert.equal(installedState('rsnote', files, read(old), { name: 'rsnote', files: 'bad' }), 'conflict');
  assert.equal(installedState('rsnote', files, read(old)), 'conflict');
  assert.equal(installedState('rsnote', files, read({})), 'conflict');
});

// Installs made before manifests existed are recognised from committed history.
test('a copy installed by an earlier release without a manifest is outdated', (t) => {
  const git = spawnSync('git', ['show', 'c4aa4b8:app/skills/rsnote/SKILL.md'], { encoding: 'utf8', windowsHide: true });
  if (git.status !== 0) return t.skip('no git history in this checkout');
  const read = (file: string) => (file === 'SKILL.md' ? git.stdout : undefined);
  assert.equal(installedState('rsnote', bundled.rsnote, read), 'outdated');
  assert.equal(installedState('rsnote', bundled.rsnote, (f) => read(f)?.replace('rsnote', 'RSNote ')), 'conflict');
  assert.notEqual(textHash(git.stdout), textHash(bundled.rsnote['SKILL.md']));
});

if (!process.env.RSNOTE_SKILL_CHILD)
  test('update replaces untouched copies, keeps edits and extra files, in a disposable home', (t) => {
    const home = mkdtempSync(join(tmpdir(), 'rsnote-skill-version-'));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const script = `
    import {homedir} from 'node:os';
    import assert from 'node:assert/strict';
    import {exercise} from './tests/skill-version.test.ts';
    assert.equal(homedir(),process.env.USERPROFILE);
    exercise(homedir());
  `;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      windowsHide: true,
      env: { USERPROFILE: home, HOME: home, SystemRoot: process.env.SystemRoot, RSNOTE_SKILL_CHILD: '1' },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
  });

export function exercise(home: string) {
  assert.equal(homedir(), home);
  assert.equal(skillNotice(bundled), '');
  const claude = manageSkill(bundled.rsnote, 'claude', 'install', 'rsnote').path;
  const manifest = JSON.parse(readFileSync(join(claude, manifestFile), 'utf8'));
  assert.equal(manifest.fingerprint, skillManifest('rsnote', bundled.rsnote).fingerprint);
  assert.equal(skillNotice(bundled), '');
  // Simulate an earlier release: its own text and its own manifest.
  const old = { 'SKILL.md': 'earlier release' };
  writeFileSync(join(claude, 'SKILL.md'), old['SKILL.md']);
  writeFileSync(join(claude, manifestFile), JSON.stringify(skillManifest('rsnote', old)));
  writeFileSync(join(claude, 'notes.md'), 'mine');
  assert.equal(manageSkill(bundled.rsnote, 'claude', 'status', 'rsnote').status, 'outdated');
  // An edited copy of the transcription Skill must survive.
  const codex = manageSkill(bundled['rsnote-transcribe'], 'codex', 'install', 'rsnote-transcribe').path;
  writeFileSync(join(codex, 'SKILL.md'), 'my own rules');
  const notice = skillNotice(bundled);
  assert.match(notice, /Claude Code 的基础编曲 Skill 比软件内置旧.*rsnote skill update/);
  assert.match(notice, /Codex 的扒谱与改编 Skill 与内置不同，可能改过，已保留/);
  assert.ok(notice.length < 200, notice);
  assert.throws(() => manageSkill(bundled['rsnote-transcribe'], 'codex', 'install', 'rsnote-transcribe'), /已保留/);
  assert.deepEqual(updateSkills(bundled), { updated: [claude], kept: [codex] });
  assert.equal(readFileSync(join(claude, 'SKILL.md'), 'utf8'), bundled.rsnote['SKILL.md']);
  assert.equal(readFileSync(join(claude, 'notes.md'), 'utf8'), 'mine');
  assert.equal(readFileSync(join(codex, 'SKILL.md'), 'utf8'), 'my own rules');
  assert.equal(manageSkill(bundled.rsnote, 'claude', 'status', 'rsnote').status, 'installed');
  assert.deepEqual(updateSkills(bundled), { updated: [], kept: [codex] });
  // The single-target install also updates an untouched copy.
  writeFileSync(join(claude, 'SKILL.md'), old['SKILL.md']);
  writeFileSync(join(claude, manifestFile), JSON.stringify(skillManifest('rsnote', old)));
  assert.equal(manageSkill(bundled.rsnote, 'claude', 'install', 'rsnote').status, 'installed');
  assert.equal(readFileSync(join(claude, 'SKILL.md'), 'utf8'), bundled.rsnote['SKILL.md']);
  assert.ok(!existsSync(join(claude, 'SKILL.md.rsnote-new')));
  // A pre-existing file where a folder belongs stays a conflict and is never followed.
  const odd = join(home, '.kiro', 'skills', 'rsnote');
  mkdirSync(join(home, '.kiro', 'skills'), { recursive: true });
  writeFileSync(odd, 'not a folder');
  assert.equal(manageSkill(bundled.rsnote, 'kiro', 'status', 'rsnote').status, 'conflict');
  assert.throws(() => manageSkill(bundled.rsnote, 'kiro', 'install', 'rsnote'), /已保留/);
}
