import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeMidi, writeNbs } from '../domain/codecs.js';
import { pcm } from '../cli/audio.js';

for (const [ext, encode] of [
  ['mid', writeMidi],
  ['nbs', writeNbs],
] as const)
  test(ext + ' 逐行预览、重复声部、显式覆盖、附件与原位保护', (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'rsnote-preview-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const path = (s: string) => join(cwd, s);
    const music = 'score.' + ext;
    const run = (args: string[], fail = false) => {
      const r = spawnSync(
        process.execPath,
        [join(import.meta.dirname, '../cli/main.js'), 'import', music, ...args, '--json'],
        {
          windowsHide: true,
          cwd,
          encoding: 'utf8',
          env: {
            ...process.env,
            HOME: cwd,
            USERPROFILE: cwd,
            APPDATA: cwd,
            LOCALAPPDATA: cwd,
            RSNOTE_PROFILE: path('profile'),
            RSNOTE_AUDIO_SINK: cwd,
          },
        },
      );
      assert.equal(r.status, fail ? 1 : 0, r.stderr || r.stdout);
      return JSON.parse(fail ? r.stderr : r.stdout);
    };
    writeFileSync(
      path(music),
      encode(
        [
          { i: 0, t: 1, k: 12, r: 0, a: 1 },
          { i: 2, t: 2, k: 18, r: 1, a: 0.5 },
        ],
        { name: 'demo', tracks: [{ name: 'A' }, { name: 'B' }] },
      ),
    );
    const game = ['--game', '26.1.2'];
    const first = run([...game, '--parts', '2=harp', '--fit', 'note', '--out', 'one.rsn']);
    assert.deepEqual(first.parts[1], {
      index: 2,
      name: 'B',
      voice: 'harp',
      notes: 1,
      outOfRange: 1,
      overlaps: 0,
      maxOffsetMs: 0,
      existing: false,
      selected: true,
    });
    assert.equal(first.parts[0].selected, false);
    const into = ['--into', 'one.rsn'];
    const preview = run([...into, '--dry-run']);
    assert.deepEqual(
      preview.parts.map((p: any) => [p.existing, p.selected]),
      [
        [false, true],
        [true, false],
      ],
    );
    assert.equal(preview.addedTracks, 1);
    assert.equal(preview.out, null);
    const audio = ['--audio', 'song.wav', '--shift', '-2'];
    const lyrics = ['--lyrics', 'song.lrc'];
    writeFileSync(path('song.wav'), pcm(new Float32Array(8000), 8000));
    writeFileSync(path('song.lrc'), '[00:00.10]line');
    const full = run([...into, '--out', 'both.rsn']);
    assert.deepEqual(full.parts, preview.parts);
    assert.equal(full.tracks, 2);
    const attached = run([...into, ...audio, ...lyrics, '--out', 'mix.rsn']);
    assert.equal(attached.tracks, 2);
    assert.equal(attached.audioChanged, true);
    assert.equal(attached.lyricsChanged, true);
    const both = ['--into', 'both.rsn'];
    const unchanged = run([...both, '--dry-run']);
    assert.equal(unchanged.noChange, true);
    assert.equal(unchanged.addedTracks, 0);
    const original = readFileSync(path('both.rsn'));
    const inplace = [...both, '--in-place', '--revision', full.revision];
    assert.match(run(inplace, true).error, /已有相同声部/);
    writeFileSync(path('bad.lrc'), 'invalid');
    assert.match(run([...inplace, ...audio, '--lyrics', 'bad.lrc'], true).error, /LRC/);
    assert.deepEqual(readFileSync(path('both.rsn')), original);
    assert.ok(!existsSync(path('both.rsn.bak')));
    for (const opts of [
      ['--parts', '2=flute'],
      ['--track', '2'],
    ]) {
      const result = run([...both, ...opts, '--out', 'selected' + opts[0] + '.rsn']);
      assert.equal(result.tracks, 3);
      assert.equal(result.parts[1].existing, true);
      assert.equal(result.parts[1].selected, true);
    }
    const ref = run([...both, ...audio, '--out', 'audio.rsn']);
    assert.equal(ref.addedTracks, 0);
    const lines = run(['--into', 'audio.rsn', ...lyrics, '--out', 'lyrics.rsn']);
    assert.equal(lines.tracks, 2);
    assert.equal(lines.addedTracks, 0);
    const project = (f: string) => JSON.parse(readFileSync(path(f), 'utf8')).project;
    assert.deepEqual(project('lyrics.rsn').tracks, project('both.rsn').tracks);
    assert.equal(project('lyrics.rsn').shift, -2);
    assert.equal(project('lyrics.rsn').ref.name, 'song.wav');
    assert.deepEqual(project('lyrics.rsn').lyrics, [[1, 'line']]);
    assert.match(
      run(['--into', 'lyrics.rsn', ...audio, ...lyrics, '--out', 'empty.rsn'], true).error,
      /已有相同声部/,
    );
    assert.ok(!existsSync(path('empty.rsn')));
    if (ext === 'nbs') {
      const note = { i: 0, k: 12, r: 0, a: 1 };
      const dense = Buffer.from(
        writeNbs(
          [
            { ...note, t: 1 },
            { ...note, t: 2 },
          ],
          { name: '', meter: 4, tracks: [{ name: 'A' }] },
        ),
      );
      // NBS 6 header and four empty strings. At 100 ticks/s both notes round to tick 0.
      dense.writeUInt16LE(10000, 8 + 4 * 4);
      writeFileSync(path(music), dense);
      const [row] = run([...game, '--dry-run']).parts;
      assert.deepEqual([row.notes, row.overlaps, row.maxOffsetMs], [2, 1, 20]);
    } else {
      writeFileSync(path(music), writeMidi([], { tracks: [] }));
      assert.match(run(inplace, true).error, /没有找到音符/);
      assert.deepEqual(readFileSync(path('both.rsn')), original);
      assert.ok(!existsSync(path('both.rsn.bak')));
    }
  });
