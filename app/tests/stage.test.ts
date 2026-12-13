import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { unzipSync } from 'fflate';
import { blank, uid, track, clip, note } from '../domain/score.js';
import { cueSound, type Cue } from '../domain/cues.ts';
import releases from '../domain/releases.json' with { type: 'json' };
import {
  readStage,
  editStage,
  stagePack,
  stageVersions,
  type StagePack,
  type StageKind,
  type StageEvent,
} from '../domain/stage.ts';
import { run } from '../cli/stage.ts';

async function timeline(args: string[]) {
  const result = await run(args);
  assert.ok(typeof result !== 'string' && !('play' in result));
  return result;
}
const event = (t: number, kind: StageKind = 'light', level = 8): StageEvent => ({ t, kind, level });
function project() {
  const q = { ...blank(), revision: uid(), gameVersion: '26.1.2', stage: [event(3)] };
  q.tracks[0].clips = [
    clip(0, 5, [
      note(0, 0, 0),
      { ...note(2, 2, 24), tail: { kind: 'repeat', ticks: 4, step: 2 } },
      note(5, 0, 1),
    ]),
  ];
  return q;
}
const decode = (file: Uint8Array) => new TextDecoder().decode(file);
const commands = (files: StagePack['files']) =>
  Object.entries(files)
    .filter(([k]) => k.endsWith('.mcfunction'))
    .map(([, b]) => decode(b))
    .join('\n');
test('stage snapshots stay unchanged after move, insert and delete', () => {
  const a = Object.freeze([Object.freeze(event(2))]);
  const b = editStage(a, null, event(0, 'pulse'));
  const c = editStage(b, 0, event(6, 'note'));
  assert.deepEqual(c, [event(2), event(6, 'note')]);
  assert.deepEqual(editStage(c, 0, null), [event(6, 'note')]);
  assert.deepEqual(b, [event(0, 'pulse'), event(2)]);
  assert.notEqual(a[0], b[1]);
  assert.deepEqual(a, [event(2)]);
  assert.deepEqual(readStage(), []);
});
test('rejects malformed, conflicting or injected events before rendering or generating commands', () => {
  for (const bad of [
    null,
    {},
    [null],
    Array(3),
    [event(0), event(0)],
    [event(-1)],
    [event(360000)],
    [{ ...event(0), t: '3' }],
    [event(0.5)],
    [{ ...event(0), kind: '__proto__' }],
    [{ ...event(0), kind: 'note\nsay oops' }],
    [event(0, 'pulse', 16)],
    [event(0, 'spark', 0)],
    [{ ...event(0), cmd: 'say' }],
    Array.from({ length: 4097 }, (_, i) => event(i)),
  ])
    assert.throws(() => stagePack({ ...project(), stage: bad }));
  assert.throws(() => editStage([], 0, null));
  assert.throws(() => stagePack(project(), '1.21.99'));
});
test('release-specific layouts, metadata, sound availability and version override', () => {
  assert.deepEqual(stageVersions, releases);
  const q = project();
  for (const game of releases) {
    const { files, id } = stagePack(q, game);
    const { pack } = JSON.parse(decode(files['pack.mcmeta']));
    const modern = game.startsWith('26.') || /^1\.21\.(9|10|11)$/.test(game);
    if (modern) {
      assert.deepEqual(pack.min_format, pack.max_format);
      assert.equal(pack.pack_format, undefined);
    } else assert.ok(Number.isInteger(pack.pack_format));
    const dir = modern || game.startsWith('1.21') ? 'function' : 'functions';
    assert.deepEqual(JSON.parse(decode(files['data/minecraft/tags/' + dir + '/tick.json'])), {
      replace: false,
      values: [id + ':tick'],
    });
    assert.ok(files['data/' + id + '/' + dir + '/play.mcfunction']);
  }
  for (const [game, format] of [
    ['1.14', 4],
    ['1.20.6', 41],
    ['1.21', 48],
    ['1.21.11', [94, 1]],
    ['26.1.2', [101, 1]],
    ['26.4', [129, 0]],
  ] as const) {
    const { pack } = JSON.parse(decode(stagePack(q, game).files['pack.mcmeta']));
    assert.deepEqual(pack.min_format ?? pack.pack_format, format);
  }
  q.tracks[0].clips[0].ns[0].i = 19;
  assert.throws(() => stagePack(q, '1.21.11'), /铜号/);
  assert.match(commands(stagePack(q).files), /trumpet_oxidized/);
});
test('trigger timing, clipping, solo, safety, pulse release and cleanup', () => {
  const q = project();
  q.name = '../hijack\nkill @a';
  q.tracks[0].solo = true;
  q.tracks.push({ ...track('silent', 1), clips: [clip(0, 3, [note(0, 1, 12)])] });
  q.stage = (['pulse', 'spark', 'note', 'light'] as const).map((k) => event(7, k, 15));
  const { files, id, notes, lastGameTick } = stagePack(q);
  const text = commands(files);
  assert.equal(notes, 3);
  assert.equal(lastGameTick, 16);
  assert.match(text, /matches 0 run .*harp record @s ~ ~ ~ 0.500000 0.500000/);
  assert.match(text, /matches 8 run .*flute record @s ~ ~ ~ 0.500000 2.000000/);
  assert.doesNotMatch(text, /pling|hijack|kill|fill|setblock|summon|gamerule|stopsound|schedule/);
  for (const name of ['end_rod', 'firework', 'note'])
    assert.ok(text.includes('particle minecraft:' + name + ' '));
  assert.ok(text.includes('matches 14 run scoreboard players set #pulse ' + id + ' 15'));
  assert.ok(text.includes('matches 16 run scoreboard players set #pulse ' + id + ' 0'));
  assert.ok(text.includes('scoreboard objectives remove ' + id));
  q.tracks[0].mute = true;
  assert.equal(stagePack(q).notes, 0);
  q.stage = [];
  assert.throws(() => stagePack(q), /没有/);
});
function cue(t: number, kind: Cue['kind'] = 'vocal'): Cue {
  return {
    t,
    kind,
    volume: 0.375,
    duration: 12.5,
    name: '录音 / 片段',
    ogg: 'T2dnUw==',
    sha256: (kind === 'vocal' ? 'a' : 'b').repeat(64),
  };
}
function source(pack: StagePack, fn: string) {
  const suffix = '/' + fn + '.mcfunction';
  const key = Object.keys(pack.files).find((path) => path.endsWith(suffix));
  assert.ok(key, fn);
  return decode(pack.files[key]).trim().split('\n');
}

test('physical selection skips note blocks and aligns audio, particles and pulse release to circuit latency', () => {
  const q = { ...project(), cues: [cue(1), cue(2), cue(4, 'effect'), cue(5)] };
  q.tracks[0].clips[0].ns[1].i = 19;
  q.stage = [event(1), event(2, 'spark'), event(4, 'pulse', 12), event(5)];
  const pack = stagePack(q, '1.20.4', { physical: true, start: 2, end: 5, latency: 3 });
  assert.equal(pack.notes, 0);
  assert.equal(pack.events, 2);
  assert.equal(pack.cues, 2);
  assert.equal(pack.lastGameTick, 12);
  const text = commands(pack.files);
  assert.doesNotMatch(text, /block\.note_block|end_rod|录音/);
  assert.equal(text.match(/playsound /g)?.length, 2);
  assert.match(text, /matches 6 run .*particle minecraft:firework/);
  assert.match(text, /matches 10 run scoreboard players set #pulse \S+ 12/);
  assert.match(text, /matches 12 run scoreboard players set #pulse \S+ 0/);
  for (const [tick, c] of [
    [6, q.cues[1]],
    [10, q.cues[2]],
  ] as const)
    assert.ok(
      text.includes(
        'matches ' +
          tick +
          ' run execute as @a at @s run playsound ' +
          cueSound(c) +
          ' record @s ~ ~ ~ 0.375000 1',
      ),
    );
  assert.ok(decode(pack.files['README.txt']).includes('function ' + pack.id + ':play'));
});

test('normal playback rebases expanded notes, filters cue starts and stops only included sounds once', () => {
  const q = { ...project(), cues: [cue(2, 'effect'), cue(3), cue(4), cue(5, 'effect')] };
  const pack = stagePack(q, undefined, { start: 3, end: 5, latency: 1 });
  assert.equal(pack.notes, 1);
  assert.equal(pack.cues, 2);
  const text = commands(pack.files);
  assert.match(text, /matches 4 run .*playsound minecraft:block.note_block.flute/);
  assert.match(text, /matches 2 run .*particle minecraft:end_rod/);
  assert.match(text, /matches 2 run .*playsound rsnote:/);
  assert.match(text, /matches 4 run .*playsound rsnote:/);
  assert.ok(!text.includes(cueSound(q.cues[0])));
  for (const fn of ['play', 'stop']) {
    const lines = source(pack, fn);
    assert.deepEqual(
      lines.filter((l) => l.startsWith('stopsound')),
      ['stopsound @a record ' + cueSound(q.cues[1])],
    );
    assert.ok(lines[0].startsWith('stopsound '));
  }
});

test('a lone cue at the start plays immediately, survives clock cleanup and can still be stopped', () => {
  const q = { ...project(), stage: [], cues: [cue(8)] };
  const p = stagePack(q, undefined, { physical: true, start: 8, end: 9 });
  assert.equal(p.lastGameTick, 0);
  const play = source(p, 'play');
  assert.deepEqual(play.slice(-2), [
    'scoreboard players set #time ' + p.id + ' 0',
    'function ' + p.id + ':step',
  ]);
  assert.deepEqual(source(p, 'tick'), [
    'execute if score #time ' + p.id + ' matches 0.. run function ' + p.id + ':step',
  ]);
  const step = source(p, 'step');
  assert.equal(step[0], 'function ' + p.id + ':timeline');
  assert.match(step[1], /matches 0\.\. run scoreboard objectives remove /);
  assert.match(step[2], /matches 0\.\. run scoreboard players add #time \S+ 1/);
  assert.match(source(p, 'timeline')[0], /matches 0 run .*playsound rsnote:/);
  for (const fn of ['tick', 'step', 'timeline'])
    assert.doesNotMatch(source(p, fn).join('\n'), /stopsound|:stop/);
  assert.ok(source(p, 'stop').includes('stopsound @a record ' + cueSound(q.cues[0])));
});

test('invalid ranges, latency, cue data and empty physical selections fail before export', () => {
  for (const options of [
    { start: -1 },
    { end: 360001 },
    { start: 1, end: 1 },
    { start: 2, end: 1 },
    { end: 2.5 },
    { latency: -1 },
    { latency: 1.5 },
    { latency: NaN },
  ])
    assert.throws(() => stagePack(project(), undefined, options));
  assert.throws(
    () => stagePack({ ...project(), stage: [] }, undefined, { physical: true }),
    /没有/,
  );
  assert.throws(() => stagePack({ ...project(), cues: [{ ...cue(0), sha256: 'bad\nsay oops' }] }));
  assert.throws(() => stagePack({ ...project(), cues: [{ ...cue(0), volume: Infinity }] }));
});

test('dense branches have resolvable references and bounded per-tick work', () => {
  const q = project();
  q.stage = Array.from({ length: 1050 }, (_, i) => event(i * 300));
  const { files, id } = stagePack(q);
  const text = commands(files);
  for (const [, path] of text.matchAll(/function [a-z0-9_]+:([a-z0-9_/]+)/g))
    assert.ok(files['data/' + id + '/function/' + path + '.mcfunction'], path);
  assert.equal(text.match(/particle /g).length, 1050);
  q.tracks[0].clips[0].ns = Array.from({ length: 257 }, () => note(0, 0, 12));
  assert.throws(() => stagePack(q), /256/);
});
test('stage CLI lists, edits, replaces, exports a readable ZIP and refuses overwrite', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rsnote-stage-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const [src, a, b, c, json, zip] = [
    'source.rsn',
    'a.rsn',
    'b.rsn',
    'c.rsn',
    'events.json',
    'show.zip',
  ].map((f) => join(dir, f));
  const q = project();
  const original = JSON.stringify({ format: 'RSNote-prototype-1', project: q });
  await writeFile(src, original);
  const usage = await run(['--help']);
  assert.ok(typeof usage === 'string');
  assert.match(usage, /stage export/);
  assert.deepEqual((await timeline(['list', src])).events, q.stage);
  const add = ['edit', src, '--add', '--kind', 'spark', '--tick', '0', '--level', '9', '--out', a];
  const added = await timeline(add);
  assert.notEqual(added.revision, q.revision);
  assert.deepEqual(added.events, [event(0, 'spark', 9), event(3)]);
  await assert.rejects(run(add), /EEXIST/);
  await run(['edit', a, '--set', '1', '--tick', '9', '--out', b]);
  assert.deepEqual((await timeline(['edit', b, '--remove', '1', '--out', c])).events, [
    event(9, 'spark', 9),
  ]);
  await writeFile(json, JSON.stringify([event(20, 'pulse')]));
  assert.deepEqual((await timeline(['edit', src, '--events', json, '--dry-run'])).events, [
    event(20, 'pulse'),
  ]);
  for (const args of [
    ['list', src, '--out', a],
    ['edit', a, '--remove', '0', '--dry-run'],
    ['edit', a, '--set', '2', '--tick', '-1', '--dry-run'],
    ['export', src, '--game', '1.21', '--game', '1.20', '--dry-run'],
    ['export', src, '--revision', 'old', '--dry-run'],
    ['export', src, '--out', src],
  ])
    await assert.rejects(run(args));
  const exp = ['export', c, '--game', '1.20.4', '--out', zip];
  const result = await run(exp);
  assert.ok(typeof result !== 'string' && 'play' in result);
  const files = unzipSync(await readFile(zip));
  assert.ok(decode(files['README.txt']).includes(result.play));
  assert.equal(JSON.parse(decode(files['pack.mcmeta'])).pack.pack_format, 26);
  assert.match(commands(files), /minecraft:firework/);
  await assert.rejects(run(exp), /EEXIST/);
  assert.equal(await readFile(src, 'utf8'), original);
});
