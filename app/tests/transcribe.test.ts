// Run under app/. Set RSNOTE_TEST_CLI to test an already packed binary.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
  mkdirSync,
  readdirSync,
} from 'node:fs';
import { delimiter, dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { buildCli } from '../scripts/build-cli.js';
import { readSkill, manageSkill } from '../native/skills.js';
import { blank, track } from '../domain/score.js';
import { writeNbs } from '../domain/codecs.js';
import { wave } from '../domain/adapt-audio.ts';
import { unzipSync } from 'fflate';

// 100 ticks per quarter. The first piano note spans the change to 60 BPM at tick 50.
function midi(tempoTick = 50) {
  const row = (...bytes: number[]) => [
    77,
    84,
    114,
    107,
    0,
    0,
    0,
    bytes.length + 4,
    ...bytes,
    0,
    255,
    47,
    0,
  ];
  return Uint8Array.from([
    77,
    84,
    104,
    100,
    0,
    0,
    0,
    6,
    0,
    1,
    0,
    3,
    0,
    100,
    ...row(tempoTick, 255, 81, 3, 15, 66, 64),
    ...row(
      0,
      192,
      0,
      0,
      144,
      45,
      96,
      0,
      153,
      36,
      95,
      75,
      128,
      45,
      0,
      0,
      192,
      73,
      0,
      144,
      72,
      80,
      25,
      128,
      72,
      0,
    ),
    ...row(0, 193, 32, 25, 145, 40, 72, 50, 129, 40, 0),
  ]);
}
test('independent Skill installs, source timing, staged arrangement and build budget', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote skill-'));
  if (!process.env.RSNOTE_KEEP_SKILL_TEST)
    t.after(() => rmSync(dir, { recursive: true, force: true }));
  console.log(dir);
  const path = (name: string) => join(dir, name);
  const cli =
    process.env.RSNOTE_TEST_CLI || path(process.platform === 'win32' ? 'rsnote.exe' : 'rsnote');
  if (!process.env.RSNOTE_TEST_CLI) buildCli(dir);
  const env = {
    HOME: dir,
    USERPROFILE: dir,
    CODEX_HOME: path('codex'),
    RSNOTE_PROFILE: path('profile'),
    SystemRoot: process.env.SystemRoot,
    PATH: dirname(cli) + delimiter + dirname(process.execPath),
  };
  function call(args: string[], fail = false, exe = cli) {
    const r = spawnSync(exe, exe === cli ? [...args, '--json'] : args, {
      env,
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(
      r.status,
      fail ? 1 : 0,
      args.join(' ') + ' ' + (r.error?.message || r.stderr || r.stdout),
    );
    return fail ? r.stderr : JSON.parse(r.stdout);
  }
  const name = 'rsnote-transcribe',
    args = ['--name', name, '--target', 'codex'];
  const install = ['skill', 'install', ...args];
  const folder = call(install).path;
  assert.equal(folder, path('codex/skills/' + name));
  assert.equal(call(install).status, 'installed');
  assert.equal(call(['skill', 'status', '--target', 'codex']).status, 'missing');
  const source = readSkill('.', name);
  const expected = readdirSync('skills/' + name, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => relative('skills/' + name, join(f.parentPath, f.name)).replaceAll('\\', '/'))
    .sort();
  assert.deepEqual(Object.keys(source).sort(), expected);
  const zip = unzipSync(readFileSync(join(dirname(cli), 'licenses/sources/application.zip')));
  for (const [file, text] of Object.entries(source)) {
    assert.equal(readFileSync(join(folder, file), 'utf8'), text);
    assert.equal(Buffer.from(zip['app/skills/' + name + '/' + file]).toString(), text);
  }
  const nested = join(folder, 'references/cases.md');
  writeFileSync(nested, 'private');
  assert.equal(call(['skill', 'status', ...args]).status, 'conflict');
  call(install, true);
  assert.equal(readFileSync(nested, 'utf8'), 'private');
  call(['skill', 'install', '--name', '../bad'], true);
  const base = call(['skill', 'install', '--target', 'codex']).path;
  assert.equal(readFileSync(join(base, 'SKILL.md'), 'utf8'), readSkill('.')['SKILL.md']);
  const prev = process.env.CODEX_HOME;
  try {
    process.env.CODEX_HOME = path('desktop');
    const app = join(dirname(cli), process.platform === 'darwin' ? '../app' : '../resources/app');
    const desktop = existsSync(join(app, 'native/skills.js'))
      ? await import(pathToFileURL(join(app, 'native/skills.js')).href)
      : null;
    const contents = desktop ? desktop.readSkill(app, name) : source;
    assert.deepEqual(contents, source);
    const native = (desktop?.manageSkill ?? manageSkill)(contents, 'codex', 'install', name);
    assert.equal(native.path, path('desktop/skills/' + name));
    assert.equal(manageSkill(source, 'codex', 'status', name).status, 'installed');
    writeFileSync(join(native.path, 'scripts/check_score.ts'), 'local');
    assert.throws(() => manageSkill(source, 'codex', 'install', name), /保留/);
    assert.equal(readFileSync(join(native.path, 'scripts/check_score.ts'), 'utf8'), 'local');
    process.env.CODEX_HOME = path('partial');
    mkdirSync(path('partial/skills/' + name), { recursive: true });
    assert.throws(() => manageSkill(source, 'codex', 'install', name), /保留/);
    assert.throws(() => readSkill('.', '../bad'));
  } finally {
    if (prev === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = prev;
  }
  const game = ['--game', '26.1.2'];
  const inspect = (file: string, r = 1) => call(['inspect', file, '--track', String(r)]);
  const score = readSkill('.')['SKILL.md'].split('```json')[1].split('```')[0];
  writeFileSync(path('score.json'), score);
  call(['new', ...game, '--out', 'blank.rsn']);
  assert.equal(inspect('blank.rsn').bpm, 100);
  const original = [
    'edit',
    'blank.rsn',
    '--ops',
    'score.json',
    '--revision',
    inspect('blank.rsn').revision,
  ];
  call([...original, '--dry-run']);
  call([...original, '--out', 'song.rsn']);
  assert.equal(inspect('song.rsn').notes.length, 6);
  call([
    'export',
    'song.rsn',
    '--start',
    '0',
    '--end',
    '24',
    '--mix',
    'score',
    '--audible',
    '--out',
    'song.wav',
  ]);
  writeFileSync(
    path('answer.json'),
    JSON.stringify([{ op: 'note.set', track: 1, start: 18, end: 19, transpose: 2 }]),
  );
  call([
    'edit',
    'song.rsn',
    '--ops',
    'answer.json',
    '--revision',
    inspect('song.rsn').revision,
    '--out',
    'answer.rsn',
  ]);
  assert.equal(inspect('answer.rsn').notes.at(-1).k, 8);
  const diag = (file: string, ...extra: string[]) =>
    call(
      [join(folder, 'scripts/check_score.ts'), file, '--lead', '1', ...extra],
      false,
      process.execPath,
    );
  writeFileSync(path('song.mid'), midi());
  const p = blank();
  p.tracks.push(track('低音', 4));
  writeFileSync(
    path('song.nbs'),
    writeNbs(
      [
        { t: 0, i: 0, k: 12, a: 0.8, r: 0 },
        { t: 2, i: 4, k: 11, a: 0.6, r: 1 },
        { t: 5, i: 2, k: 7, a: 0.7, r: 0 },
      ],
      p,
    ),
  );
  call(['import', 'song.mid', ...game, '--out', 'map.rsn']);
  const map = inspect('map.rsn');
  assert.equal(map.tracks.length, 3);
  // Until the first tempo event MIDI uses 500000 microseconds per quarter.
  assert.equal(map.notes[0].source.micros, 500000);
  assert.equal(map.bpm, 60000000 / map.notes[0].source.micros);
  assert.deepEqual(
    map.notes.map(({ t, source: s }) => [s.tick, s.micros, s.key, s.midi, s.time, t]),
    [
      [0, 500000, 45, 45, 0, 0],
      [75, 1000000, 72, 72, 5, 5],
    ],
  );
  assert.equal(map.notes[0].source.duration, 5);
  assert.equal(map.notes[0].tail, undefined);
  assert.equal(map.notes[1].source.program, 73);
  assert.equal(inspect('map.rsn', 2).notes[0].source.ch, 9);
  assert.equal(inspect('map.rsn', 3).notes[0].source.time, 1.25);
  // Move the same tempo event to tick zero. A constant 120 BPM would now be wrong.
  writeFileSync(path('slow.mid'), midi(0));
  call(['import', 'slow.mid', ...game, '--track', '1', '--out', 'slow.rsn']);
  const slow = inspect('slow.rsn');
  assert.equal(slow.bpm, 60);
  assert.equal(slow.notes[0].source.duration, 7.5);
  assert.equal(slow.notes[1].source.midi, 72);
  assert.equal(slow.notes[1].source.time, 7.5);
  assert.equal(slow.notes[1].t, 8);
  assert.equal(slow.notes[1].residual, -0.5);
  // Append the variable-tempo lead without retiming either part or changing the grid.
  call([
    'import',
    'song.mid',
    '--track',
    '1',
    '--into',
    'slow.rsn',
    '--revision',
    slow.revision,
    '--out',
    'duet.rsn',
  ]);
  assert.equal(inspect('duet.rsn').bpm, slow.bpm);
  assert.deepEqual(inspect('duet.rsn').notes, slow.notes);
  assert.deepEqual(
    inspect('duet.rsn', 2).notes.map(({ id, ...note }) => note),
    map.notes.map(({ id, ...note }) => note),
  );
  assert.deepEqual(inspect('slow.rsn'), slow);
  const d = diag('map.rsn', '--build');
  assert.equal(d.lead.outsideCurrentVoice, 1);
  assert.equal(d.build.matches, true);
  assert.equal(d.build.materials.note_block, 4);
  writeFileSync(path('map-report.json'), JSON.stringify(d, null, 2));
  call(['import', 'song.nbs', ...game, '--out', 'layers.rsn']);
  assert.equal(inspect('layers.rsn').bpm, 100);
  assert.deepEqual(
    inspect('layers.rsn').notes.map((n) => n.i),
    [0, 2],
  );
  assert.equal(inspect('layers.rsn', 2).notes[0].source.layer, 1);
  call(['import', 'song.mid', ...game, '--track', '1', '--out', 'lead.rsn']);
  const rev = inspect('lead.rsn').revision;
  call([
    'propose',
    'lead.rsn',
    '--track',
    '1',
    '--start',
    '0',
    '--end',
    '1',
    '--voice',
    'guitar',
    '--revision',
    rev,
    '--out',
    'color.rsnp',
  ]);
  call([
    'export',
    'lead.rsn',
    '--proposal',
    'color.rsnp',
    '--track',
    '1',
    '--start',
    '0',
    '--end',
    '24',
    '--mix',
    'score',
    '--audible',
    '--out',
    'color.wav',
  ]);
  call(['apply', 'lead.rsn', '--proposal', 'color.rsnp', '--revision', rev, '--out', 'chosen.rsn']);
  assert.equal(inspect('chosen.rsn').notes[0].i, 3);
  const add = [
    'adapt',
    'import',
    'lead.rsn',
    '--file',
    'song.nbs',
    '--track',
    '2',
    '--voice',
    'bass',
    '--revision',
    rev,
  ];
  call([...add, '--dry-run']);
  call([...add, '--out', 'pair.rsn']);
  call([...add, '--fold', '--out', 'fold.rsn']);
  assert.equal(inspect('pair.rsn', 2).notes[0].i, 4);
  call(['import', 'song.nbs', '--track', '2', '--into', 'lead.rsn', '--out', 'append.rsn']);
  assert.equal(inspect('append.rsn').tracks.length, 2);
  call(['adapt', 'fit', 'pair.rsn', '--original', '--speed', '1', '--dry-run']);
  const audio = Float32Array.from(
    { length: 32000 },
    (_, j) => 0.4 * Math.sin((2 * Math.PI * (j < 16000 ? 440 : 330) * j) / 8000),
  );
  writeFileSync(path('ref.wav'), wave({ data: audio, sampleRate: 8000 }));
  call(['import', 'ref.wav', ...game, '--out', 'audio.rsn']);
  assert.equal(inspect('audio.rsn').notes.length, 0);
  call(['import', 'ref.wav', '--into', 'pair.rsn', '--out', 'mix.rsn']);
  const bounds = ['--start', '10', '--end', '30'];
  call(['stems', 'audio.rsn', '--stem', 'melody', ...bounds, '--analyze', '--out', 'band.wav']);
  call([
    'adapt',
    'preview',
    'audio.rsn',
    ...bounds,
    '--speed',
    '0.8',
    '--loops',
    '2',
    '--out',
    'slow.wav',
  ]);
  const cand = call(['adapt', 'analyze', 'audio.rsn', ...bounds, '--out', 'raw.json']);
  assert.ok(cand.notes.length >= 2 && cand.notes[0].t >= 10);
  writeFileSync(
    path('checked.json'),
    JSON.stringify({ revision: cand.revision, notes: [cand.notes[0]] }),
  );
  const write = [
    'adapt',
    'write',
    'audio.rsn',
    '--file',
    'checked.json',
    '--mode',
    'melody',
    '--voice',
    'harp',
    '--revision',
    cand.revision,
  ];
  call([...write, '--dry-run']);
  call([...write, '--out', 'take.rsn']);
  assert.equal(inspect('take.rsn', 2).notes.length, 1);
  call(['adapt', 'write', 'mix.rsn', '--file', 'checked.json', '--dry-run'], true);
  for (const mix of ['ref', 'mix', 'score'])
    call([
      'export',
      'mix.rsn',
      '--audible',
      '--mix',
      mix,
      '--start',
      '0',
      '--end',
      '24',
      '--out',
      mix + '-preview.wav',
    ]);
  const ops = [
    { op: 'note.set', track: 1, start: 0, end: 1, tail: { kind: 'repeat', ticks: 4, step: 2 } },
  ];
  writeFileSync(path('ops.json'), JSON.stringify(ops));
  const edit = ['edit', 'lead.rsn', '--ops', 'ops.json', '--revision', rev];
  call([...edit, '--dry-run']);
  call([...edit, '--out', 'trial.rsn']);
  call([...edit, '--out', 'trial.rsn'], true);
  assert.equal(inspect('lead.rsn').revision, rev);
  const trial = diag('trial.rsn', '--build', '--start', '0', '--end', '24');
  assert.ok(trial.audibleHits > trial.lead.visibleNotes);
  assert.equal(trial.build.matches, true);
  assert.equal(call(['build', 'materials', 'trial.rsn', '--mode', 'natural']).hits, 2);
  assert.ok(existsSync(path('slow.wav')));
  console.log({
    rows: map.tracks.length,
    duration: map.notes[0].source.duration,
    detected: cand.notes.map((n) => [n.t, n.midi]),
    hits: d.audibleHits,
    blocks: d.build.blockCount,
    trial: trial.audibleHits,
  });
});
