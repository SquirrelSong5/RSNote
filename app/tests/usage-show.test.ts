import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blank, clip, note, track, uid } from '../domain/score.js';
import { voices } from '../domain/catalog.js';
import { pcm } from '../cli/audio.js';
import { rehearsal } from './show-fixture.ts';

function setup(t: TestContext, project: unknown) {
  const cwd = mkdtempSync(join(tmpdir(), 'rsnote-usage-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const path = (file: string) => join(cwd, file);
  const source = JSON.stringify({ format: 'RSNote-prototype-1', project });
  writeFileSync(path('song.rsn'), source);
  const run = (args: string[], fail = false) => {
    const r = spawnSync(
      process.execPath,
      [join(import.meta.dirname, '../cli/main.js'), ...args, '--json'],
      {
        windowsHide: true,
        encoding: 'utf8',
        cwd,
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
    assert.equal(readFileSync(path('song.rsn'), 'utf8'), source);
    return JSON.parse(fail ? r.stderr : r.stdout);
  };
  return { path, run };
}
test('samples usage 按槽统计空轨、静音轨和两端隐藏音，读取替换音色元数据', (t) => {
  const p = { ...blank(), revision: uid(), gameVersion: '26.1.2' };
  const mixed = track('mixed', 2);
  mixed.mute = true;
  mixed.clips.push(clip(3, 7, [note(2, 0, 12), note(3, 0, 10), note(5, 2, 4), note(7, 0, 11)]));
  p.tracks.push(mixed, track('empty', 2));
  const { run, path } = setup(t, p);
  const all = run(['samples', 'usage', 'song.rsn']);
  assert.equal(all.revision, p.revision);
  assert.equal(all.slots.length, voices.length);
  const s = all.slots[0];
  assert.deepEqual(
    [s.id, s.affected, s.notes, s.hiddenNotes, s.customName],
    ['harp', 2, 3, 2, null],
  );
  assert.deepEqual(s.tracks, [
    { track: 1, name: p.tracks[0].name, defaultVoice: true, notes: 0, hiddenNotes: 0 },
    { track: 2, name: 'mixed', defaultVoice: false, notes: 3, hiddenNotes: 2 },
  ]);
  assert.equal(all.slots[2].notes, 1);
  assert.equal(all.slots[2].affected, 2);
  assert.equal(all.slots[1].affected, 0);
  assert.match(run(['samples', 'usage', 'song.rsn', '--voice', 'bad'], true).error, /voice/);
  const data = Float32Array.from({ length: 8000 }, (_, i) => Math.sin(i * 0.15) * 0.25);
  writeFileSync(path('tone.wav'), pcm(data, 16000, 1));
  run([
    'samples',
    'add',
    'song.rsn',
    '--voice',
    'harp',
    '--file',
    'tone.wav',
    '--name',
    'demo',
    '--root',
    '60',
    '--out',
    'new.rsn',
  ]);
  const { slots } = run(['samples', 'usage', 'new.rsn', '--voice', 'harp']);
  assert.equal(slots.length, 1);
  assert.equal(slots[0].customName, 'demo');
  assert.deepEqual(slots[0].tracks, s.tracks);
  assert.equal(slots[0].samples[0].root, 60);
  assert.equal(slots[0].samples[0].data, undefined);
});
test('show inspect 显示锁与双刻度，按谱音符定位观众帧，拒绝删除锁定对象', (t) => {
  const { q, show } = rehearsal();
  const { run, path } = setup(t, { ...q, show });
  const report = run(['show', 'inspect', 'song.rsn']);
  assert.deepEqual(report.locked, ['锚点']);
  assert.deepEqual(report.timebase, { scoreHz: 10, gameHz: 20, gameTicksPerScoreTick: 2 });
  assert.equal(report.start, report.scoreStart * 2);
  assert.equal(report.end, report.scoreEnd * 2);
  assert.deepEqual([report.stage[0].t, report.stage[0].gameTick], [2, 4]);
  const n = report.notes.find((n: { id: string }) => n.id === q.tracks[0].clips[0].ns[5].id);
  assert.deepEqual([n.scoreTick, n.t], [25, 50]);
  const review = run([
    'show',
    'review',
    'song.rsn',
    '--start',
    String(n.t),
    '--end',
    String(n.t + 1),
  ]);
  assert.ok(review.rows.length > 0);
  assert.ok(review.rows.every((r: { t: number }) => r.t === 50));
  writeFileSync(path('delete.json'), JSON.stringify({ version: 1, remove: report.locked }));
  const result = run(
    [
      'show',
      'propose',
      'song.rsn',
      '--patch',
      'delete.json',
      '--revision',
      report.revision,
      '--out',
      'bad.json',
    ],
    true,
  );
  assert.match(result.error, /对象已锁定/);
  assert.ok(!existsSync(path('bad.json')));
});
