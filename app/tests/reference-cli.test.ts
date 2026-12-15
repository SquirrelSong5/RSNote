import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import { writeMidi } from '../domain/codecs.js';
import { pcm } from '../cli/audio.js';

test('CLI 入口接受原曲的 --lyrics，拒绝重复、缺值和不适用的选项', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'rsnote import-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const cli = join(cwd, 'main.cjs');
  buildSync({
    entryPoints: [join(import.meta.dirname, '../cli/main.js')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    loader: { '.md': 'text' },
    outfile: cli,
  });
  const call = (args: string[], fail = false) => {
    const result = spawnSync(process.execPath, [cli, ...args, '--json'], {
      windowsHide: true,
      cwd,
      env: { ...process.env, RSNOTE_PROFILE: join(cwd, 'profile') },
      encoding: 'utf8',
    });
    assert.equal(result.status, fail ? 1 : 0, result.stderr || result.stdout);
    return JSON.parse(fail ? result.stderr : result.stdout);
  };
  const audio = '歌 曲.wav',
    lyrics = '歌 词.lrc',
    pair = ['import', audio, '--lyrics', lyrics],
    game = ['--game', '26.1.2'];
  writeFileSync(join(cwd, audio), pcm(new Float32Array(8000), 8000));
  writeFileSync(join(cwd, lyrics), '[00:00.20]第一句');
  call([...pair, ...game, '--out', '新建.rsn']);
  const info = call(['inspect', '新建.rsn']);
  assert.equal(info.reference, audio);
  assert.deepEqual(info.lyrics, [[2, '第一句']]);
  for (const args of [
    [...pair, ...game, '--lyrics=' + lyrics],
    ['import', audio, ...game, '--lyrics'],
    ['import', audio, ...game, '--lyrics='],
    ['new', ...game, '--lyrics', lyrics],
  ])
    assert.match(call([...args, '--out', '失败.rsn'], true).error, /--lyrics/);
  assert.match(call([...pair, ...game, '--into=', '--out', '失败.rsn'], true).error, /--into/);
  const score = '合奏.mid',
    notes = [
      { i: 0, t: 2, k: 12, r: 0, a: 1 },
      { i: 2, t: 3, k: 18, r: 1, a: 0.5 },
    ];
  writeFileSync(
    join(cwd, score),
    writeMidi(notes, { tracks: [{ name: '主奏' }, { name: '伴奏' }] }),
  );
  const mixed = ['import', score, '--audio', audio, '--lyrics', lyrics, '--shift', '-2'];
  const fresh = call([
    ...mixed,
    '--parts',
    '1=harp,2=flute',
    '--fit',
    'note',
    ...game,
    '--out',
    '混合.rsn',
  ]);
  assert.equal(fresh.tracks, 2);
  const project = call(['inspect', '混合.rsn', '--full']).project;
  assert.equal(project.ref.name, audio);
  assert.equal(project.shift, -2);
  assert.deepEqual(project.lyrics, info.lyrics);
  assert.equal(project.bpm, 120);
  const lead = project.tracks[0].clips[0].ns[0];
  assert.deepEqual([lead.t, lead.k, lead.source.time, lead.source.midi], [2, 12, 2, 66]);
  assert.deepEqual(
    project.tracks.map((t) => t.i),
    [0, 2],
  );
  for (const options of [
    ['--parts', '1,1'],
    ['--parts', '1', '--track', '1'],
    ['--parts', '1', '--voice', 'harp'],
    ['--fit', 'bad'],
    ['--audio', audio],
  ])
    call([...mixed, ...options, ...game, '--out', '失败.rsn'], true);
  assert.match(
    call(['import', score, '--shift', '2', ...game, '--out', '失败.rsn'], true).error,
    /--shift/,
  );
  assert.match(
    call([...mixed, '--into', '混合.rsn', '--out', '失败.rsn'], true).error,
    /已有相同声部/,
  );
  const change = ['--into', '新建.rsn', '--in-place', '--revision', info.revision];
  const source = readFileSync(join(cwd, '新建.rsn'));
  writeFileSync(join(cwd, '坏.wav'), 'broken');
  call(['import', score, '--audio', '坏.wav', '--lyrics', lyrics, ...change], true);
  assert.deepEqual(readFileSync(join(cwd, '新建.rsn')), source);
  assert.ok(!existsSync(join(cwd, '新建.rsn.bak')));
  const appended = call([...mixed, '--track', '2', ...change]);
  assert.equal(appended.tracks, 2);
  const updated = call(['inspect', '新建.rsn', '--full']).project;
  assert.equal(info.bpm, 100);
  assert.equal(updated.bpm, info.bpm);
  assert.deepEqual(updated.tracks[0], JSON.parse(source.toString()).project.tracks[0]);
  assert.deepEqual(
    updated.tracks[1].clips[0].ns[0].source,
    project.tracks[1].clips[0].ns[0].source,
  );
  call(['undo', '新建.rsn', '--in-place', '--revision', appended.revision]);
  assert.deepEqual(
    call(['inspect', '新建.rsn', '--full']).project,
    JSON.parse(source.toString()).project,
  );
  assert.ok(!existsSync(join(cwd, '失败.rsn')));
});

test('原曲和 LRC 同时导入或分别替换，沿用工程的安全保存规则', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote reference-'));
  const path = (name: string) => join(dir, name);
  const original = process.env.RSNOTE_PROFILE;
  process.env.RSNOTE_PROFILE = path('profile');
  t.after(() => {
    if (original === undefined) delete process.env.RSNOTE_PROFILE;
    else process.env.RSNOTE_PROFILE = original;
    rmSync(dir, { recursive: true, force: true });
  });
  const { workflow, readDoc } = await import('../cli/workflow.js');
  const audio = path('原 曲.WAV'),
    lyrics = path('歌 词.LRC'),
    into = path('工程.rsn'),
    out = path('新.rsn'),
    game = '26.1.2';
  const bytes = pcm(new Float32Array(8000).fill(0.25), 8000);
  writeFileSync(audio, bytes);
  writeFileSync(lyrics, '[00:00.50][00:00.10]合唱');
  const expected = [
    [1, '合唱'],
    [5, '合唱'],
  ];
  await workflow('import', [audio], { lyrics, game, out: into });
  const doc = readDoc(into).doc;
  assert.equal(doc.project.name, '原 曲');
  assert.equal(doc.project.gameVersion, game);
  assert.equal(doc.project.ref.name, '原 曲.WAV');
  assert.equal(doc.project.ref.data, bytes.toString('base64'));
  assert.deepEqual(doc.project.lyrics, expected);

  doc.project.name = '已有工程';
  doc.project.shift = 3;
  doc.project.ref.name = '旧.wav';
  doc.project.lyrics = [[0, '旧词']];
  const source = JSON.stringify(doc);
  writeFileSync(into, source);
  const revision = doc.project.revision;
  await workflow('import', [audio], { lyrics, into, out, revision, 'dry-run': true });
  assert.ok(!existsSync(out));
  await workflow('import', [audio], { lyrics, into, out, revision });
  const saved = readDoc(out).doc.project;
  assert.notEqual(saved.revision, revision);
  assert.equal(saved.ref.name, '原 曲.WAV');
  assert.deepEqual(saved.lyrics, expected);
  assert.equal(saved.shift, 0);
  assert.equal(saved.name, doc.project.name);
  assert.equal(saved.gameVersion, game);
  assert.deepEqual(saved.tracks, doc.project.tracks);
  const copy = readFileSync(out);
  await assert.rejects(workflow('import', [audio], { lyrics, into, out }), /EEXIST/);
  assert.deepEqual(readFileSync(out), copy);

  await workflow('import', [audio], { into, out: path('音频.rsn') });
  assert.deepEqual(readDoc(path('音频.rsn')).doc.project.lyrics, doc.project.lyrics);
  await workflow('import', [lyrics], { into, out: path('歌词.rsn') });
  const single = readDoc(path('歌词.rsn')).doc.project;
  assert.deepEqual(single.ref, doc.project.ref);
  assert.equal(single.shift, 3);
  assert.deepEqual(single.lyrics, expected);

  const bad = path('坏.lrc'),
    broken = path('坏.wav'),
    failed = path('失败.rsn');
  writeFileSync(bad, '没有时间戳');
  writeFileSync(broken, 'RIFF');
  await assert.rejects(workflow('import', [lyrics], { into, lyrics, out: failed }), /--lyrics/);
  for (const options of [
    { lyrics: '' },
    { lyrics: audio },
    { lyrics: bad },
    { lyrics: path('缺失.lrc') },
    { game },
    { track: '1' },
    { voice: 'harp' },
    { revision: 'old' },
  ])
    await assert.rejects(workflow('import', [audio], { into, lyrics, out: failed, ...options }));
  assert.ok(!existsSync(failed));
  const inplace = { into, revision, 'in-place': true };
  await assert.rejects(workflow('import', [audio], { ...inplace, lyrics: bad }), /LRC/);
  await assert.rejects(workflow('import', [broken], { ...inplace, lyrics }));
  assert.equal(readFileSync(into, 'utf8'), source);
  assert.ok(!existsSync(into + '.bak'));
  await workflow('import', [audio], { ...inplace, lyrics });
  assert.equal(readFileSync(into + '.bak', 'utf8'), source);
  assert.deepEqual(readDoc(into).doc.project.lyrics, expected);
});
