import { sketch } from './legacy.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { buildCli } from '../scripts/build-cli.js';
import { uid } from '../domain/score.js';
import { checkProposal } from '../domain/proposal.js';
import { skillTargets } from '../domain/skill-targets.ts';
import { probeStructureCli } from './structure-cli-probes.ts';
import { probePlaybackCli } from './playback-cli-probes.ts';

test('independent CLI without PATH, GUI, Python or media', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'rsnote-cli-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  if (!process.env.RSNOTE_TEST_CLI) buildCli(home);
  const cli =
    process.env.RSNOTE_TEST_CLI ||
    join(home, process.platform === 'win32' ? 'rsnote.exe' : 'rsnote');
  const env = {
    HOME: home,
    USERPROFILE: home,
    CODEX_HOME: join(home, '.codex'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    RSNOTE_PROFILE: join(home, 'profile'),
    RSNOTE_AUDIO_SINK: join(home, 'sink'),
    APPDATA: join(home, 'AppData'),
    LOCALAPPDATA: join(home, 'Local'),
    TEMP: home,
    TMP: home,
    PATH: '',
  };
  mkdirSync(env.RSNOTE_AUDIO_SINK);
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  function call(args, fail = false, input) {
    const r = spawnSync(cli, [...args, '--json'], { windowsHide: true, cwd: home, env, encoding: 'utf8', input });
    assert.equal(r.status, fail ? 1 : 0, r.error?.message || r.stderr || r.stdout);
    const result = JSON.parse(fail ? r.stderr : r.stdout);
    if (fail instanceof RegExp) assert.match(result.error, fail);
    return result;
  }
  assert.equal(call(['voices']).length, 20);
  const help = spawnSync(cli, ['--help'], { windowsHide: true, cwd: home, env, encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /structure --help/);
  probeStructureCli(call, home);
  probePlaybackCli(call, home);
  const { skills } = call(['doctor']);
  assert.deepEqual(
    skills.map((s) => s.target),
    Object.keys(skillTargets),
  );
  for (const { target, status, path } of skills) {
    assert.equal(status, 'missing');
    assert.equal(path, join(home, skillTargets[target].root, 'skills', 'rsnote'));
    const args = ['skill', 'install', '--target', target];
    const file = join(path, 'SKILL.md');
    if (target !== 'agents' && skillTargets[target].root === '.agents') {
      assert.equal(call(['skill', 'status', '--target', target]).status, 'conflict');
      assert.ok(call(args, true).error);
      assert.equal(readFileSync(file, 'utf8'), 'my changes');
      continue;
    }
    assert.equal(call(args).status, 'installed');
    assert.equal(call(args).status, 'installed');
    assert.equal(
      readFileSync(file, 'utf8'),
      readFileSync(resolve('skills/rsnote/SKILL.md'), 'utf8'),
    );
    writeFileSync(file, 'my changes');
    assert.equal(call(['skill', 'status', '--target', target]).status, 'conflict');
    assert.ok(call(args, true).error);
    assert.equal(readFileSync(file, 'utf8'), 'my changes');
  }
  assert.ok(call(['skill', 'install', '--target', '../outside'], true).error);
  const project = { ...sketch(), revision: uid() },
    file = '小 样.rsn',
    out = '试改.rsnp';
  const raw = '\uFEFF' + JSON.stringify({ format: 'RSNote-prototype-1', project });
  writeFileSync(join(home, file), raw);
  assert.equal(call([file]).tracks.length, 4);
  const args = [file, '--track', '1', '--start', '0', '--end', '2'];
  const info = call(['inspect', ...args]);
  assert.ok(info.notes.length > 0);
  const edit = [...args, '--shift', '1', '--voice', 'flute', '--out', out];
  assert.equal(call(['propose', ...edit, '--dry-run']).notes, info.notes.length);
  assert.ok(!existsSync(join(home, out)));
  for (const bad of [
    [...edit, '--revision', 'old'],
    [...args, '--voice', 'unknown', '--dry-run'],
    [...args, '--shift', '-1', '--dry-run'],
    [...args, '--track', '2'],
    [file, '--track', '0'],
    [file, '--voice', 'flute'],
  ])
    assert.ok(call(bad, true).error);
  assert.equal(call([...edit, '--revision', info.revision]).dryRun, false);
  const patch = readFileSync(join(home, out), 'utf8');
  checkProposal(JSON.parse(patch), project);
  assert.ok(call(edit, true).error);
  assert.equal(readFileSync(join(home, out), 'utf8'), patch);
  assert.equal(readFileSync(join(home, file), 'utf8'), raw);
  assert.equal(call(['apply', file, '--proposal', out, '--out', 'after.rsn']).tracks, 4);
  assert.ok(call(['apply', 'after.rsn', '--proposal', out, '--dry-run'], true).error);
  assert.ok(call(['new', '--dry-run'], true).error);
  call(['new', '--game', '26.1.2', '--template', 'sample', '--out', 'original.rsn']);
  const sample = JSON.parse(readFileSync(join(home, 'original.rsn'), 'utf8')).project;
  assert.equal(sample.name, '山谷来信');
  assert.equal(sample.tracks.length, 8);
  assert.equal(sample.ref, null);
  assert.deepEqual(sample.lyrics, []);
  const initial = call(['new', '--game', '26.1.2', '--name', 'test', '--out', 'a.rsn']);
  writeFileSync(
    join(home, 'score.json'),
    JSON.stringify([
      { op: 'project', bpm: 120 },
      { op: 'track.add', voice: 'guitar' },
      { op: 'clip.add', track: 1, start: 0, end: 20 },
      { op: 'note.add', track: 1, t: 0, k: 8, tail: { kind: 'repeat', ticks: 6, step: 2 } },
      { op: 'note.add', track: 1, t: 8, k: 12 },
      { op: 'note.set', track: 1, start: 8, end: 10, transpose: 2, voice: 'flute' },
      { op: 'note.copy', track: 1, start: 8, end: 10, to: 2, shift: 4 },
      { op: 'clip.split', track: 1, clip: 1, at: 7 },
      { op: 'mark.add', t: 7, name: 'B' },
      { op: 'view', focus: 1, guide: 2, loop: [0, 20] },
    ]),
  );
  const op = ['edit', 'a.rsn', '--ops', 'score.json', '--revision', initial.revision, '--in-place'];
  const updated = call(op);
  assert.ok(call(op, true).error);
  assert.equal(call(['triggers', 'a.rsn']).length, 5);
  assert.equal(call(['inspect', 'a.rsn', '--track', '1']).notes[1].k, 2);
  assert.equal(
    call(['undo', 'a.rsn', '--in-place', '--revision', updated.revision]).revision,
    initial.revision,
  );
  assert.equal(
    call(['redo', 'a.rsn', '--in-place', '--revision', initial.revision]).revision,
    updated.revision,
  );
  for (const ext of ['mid', 'nbs', 'wav']) {
    const path = 'song.' + ext;
    assert.equal(call(['export', 'a.rsn', '--out', path]).hits, 5);
    call(['import', path, '--game', '26.1.2', '--out', ext + '.rsn']);
    if (ext !== 'wav') assert.equal(call(['triggers', ext + '.rsn']).length, 5);
    else assert.equal(call(['inspect', 'wav.rsn']).reference, path);
  }
  writeFileSync(join(home, 'a.lrc'), '[00:00.10]歌词');
  call(['import', 'a.lrc', '--into', 'a.rsn', '--out', 'lrc.rsn']);
  assert.deepEqual(call(['lrc.rsn']).lyrics, [[1, '歌词']]);
  assert.equal(call(['assets', 'status']).version, 'builtin');
  assert.ok(call(['assets', 'use', '../bad'], true).error);
  assert.equal(call(['assets', 'use', 'builtin']).count, 0);
  assert.equal(call(['schema']).example[1].op, 'note.add');
});
