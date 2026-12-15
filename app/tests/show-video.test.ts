import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { buildCircuit, type CircuitBlock } from '../domain/circuit.ts';
import {
  editShow,
  emptyShow,
  showEnd,
  showPreviewEnd,
  type Screen,
  type Seat,
} from '../domain/show.ts';
import { sceneFor } from '../domain/show-scene.ts';
import { frameWidth, renderShow } from '../domain/show-render.ts';
import { stagePack } from '../domain/stage.ts';
import { rehearsal } from './show-fixture.ts';

const { q } = rehearsal();
const plan = buildCircuit(q, { layout: 'straight' });
const front: Seat = {
  id: 'front',
  position: [{ t: 0, v: [0, 0, 10] }],
  look: [{ t: 0, v: [0, 0, 0] }],
  fov: 60,
};
const rgb = Buffer.from([
  255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 255, 255, 255, 0, 255, 0, 0, 0,
]);
const screen: Screen = {
  id: 'screen',
  at: [0, 0, 0],
  width: 4,
  height: 4,
  color: '#123456',
  video: { width: 2, height: 2, start: 3, step: 2, rgb: rgb.toString('base64') },
};
const makeShow = (value: Screen) =>
  editShow(emptyShow(), { version: 1, views: [front], screen: value });

test('RGB 视频按绝对游戏刻跳转，裁切、旋转和遮挡共用屏幕投影', () => {
  const render = (t: number, value = screen, blocks: CircuitBlock[] = []) =>
    renderShow(sceneFor({ ...plan, blocks }, makeShow(value)), front.id, t);
  const pixel = (frame: ReturnType<typeof render>, x: number, y: number) =>
    Array.from(frame.rgba.subarray((y * frameWidth + x) * 4, (y * frameWidth + x) * 4 + 3));
  assert.deepEqual(pixel(render(3), 220, 115), [255, 0, 0]);
  assert.deepEqual(pixel(render(3), 260, 115), [0, 255, 0]);
  assert.deepEqual(pixel(render(3), 220, 155), [0, 0, 255]);
  assert.deepEqual(pixel(render(3), 260, 155), [255, 255, 255]);
  assert.deepEqual(
    pixel(render(3, { ...screen, crop: [0.5, 0, 0.5, 0.5] }), 220, 115),
    [0, 255, 0],
  );
  assert.deepEqual(pixel(render(3, { ...screen, rotate: [0, 0, 90] }), 220, 115), [0, 255, 0]);
  assert.ok(
    render(3, { ...screen, at: [10, 0, 0], rotate: [0, 35, 0] }).stats.screen.clipFraction > 0,
  );
  assert.deepEqual(render(4).stats.screen.video, { frame: 0, tick: 3 });
  assert.deepEqual(pixel(render(5), 220, 115), [255, 255, 0]);
  assert.deepEqual(render(6).stats.screen.video, { frame: 1, tick: 5 });
  for (const t of [2, 7]) {
    assert.equal(render(t).stats.screen.video, null);
    assert.deepEqual(pixel(render(t), 220, 115), [18, 52, 86]);
  }
  const block: CircuitBlock = { ...plan.blocks[0], x: 0, y: 0, z: 2, id: 'note_block' };
  const blocked = render(3, screen, [block]);
  assert.ok(blocked.stats.screen.solidBlockedPx > 0);
  assert.ok(blocked.stats.screen.visibleFraction < 1);
  assert.equal(render(3, screen, [{ ...block, z: -2 }]).stats.screen.solidBlockedPx, 0);
});

test('拒绝无效视频数据并保持游戏导出时间轴独立', () => {
  for (const video of [
    { ...screen.video, rgb: rgb.toString('base64').slice(1) },
    { ...screen.video, rgb: 'A'.repeat(3_600_004) },
    { ...screen.video, step: 0 },
    { ...screen.video, start: 720000 },
    { ...screen.video, src: 'clip.mp4' },
  ])
    assert.throws(() => makeShow({ ...screen, video }), /视频/);
  assert.throws(() => makeShow({ ...screen, crop: [0.6, 0, 0.5, 1] }));
  assert.doesNotThrow(() => makeShow({ ...screen, crop: [0.8, 0, 0.2, 1] }));
  const show = makeShow({ ...screen, video: { ...screen.video, start: 400 } });
  assert.equal(showEnd(show), 0);
  assert.equal(showPreviewEnd(show), 202);
  const output = { version: 1 as const, calls: [{ t: 10, run: 'test:cue', stop: 'test:clear' }] };
  const game = stagePack({ ...q, show }, '26.1.2', { show: output });
  assert.equal(game.lastGameTick, stagePack(q, '26.1.2', { show: output }).lastGameTick);
  assert.match(game.show.warnings.join(' '), /屏幕视频仅供预览/);
});

test('CLI 从 RGB24 生成提案素材、另存、取帧并保护原文件', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-video-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = (args: string[], failed = false) => {
    const p = spawnSync(process.execPath, [resolve('cli/main.js'), 'show', ...args, '--json'], {
      cwd: dir,
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, RSNOTE_PROFILE: dir },
    });
    assert.equal(p.status, failed ? 1 : 0, p.stderr || p.stdout);
    return JSON.parse(failed ? p.stderr : p.stdout);
  };
  const path = (name: string) => join(dir, name);
  const source = JSON.stringify({ format: 'RSNote-prototype-1', project: q });
  writeFileSync(path('source.rsn'), source);
  writeFileSync(path('clip.rgb'), rgb);
  writeFileSync(path('broken.rgb'), rgb.subarray(1));
  writeFileSync(
    path('layout.json'),
    JSON.stringify({
      version: 1,
      views: [front],
      screen: { ...screen, video: undefined, crop: [0, 0, 0.5, 1] },
    }),
  );
  const opts = [
    '--patch',
    'layout.json',
    '--width',
    '2',
    '--height',
    '2',
    '--start',
    '3',
    '--step',
    '2',
    '--out',
    'video.json',
  ];
  assert.match(cli(['video', 'broken.rgb', ...opts], true).error, /不完整/);
  assert.equal(cli(['video', 'clip.rgb', ...opts]).end, 7);
  cli(['video', 'clip.rgb', ...opts], true);
  cli([
    'propose',
    'source.rsn',
    '--revision',
    q.revision,
    '--patch',
    'video.json',
    '--out',
    'proposal.json',
  ]);
  cli(['apply', 'source.rsn', '--proposal', 'proposal.json', '--out', 'video.rsn']);
  const result = cli(['frame', 'video.rsn', '--tick', '5', '--out', 'video.png']);
  assert.deepEqual(result.screen.video, { frame: 1, tick: 5 });
  assert.equal(readFileSync(path('video.png')).readUInt32BE(16), frameWidth);
  assert.equal(readFileSync(path('source.rsn'), 'utf8'), source);
});
