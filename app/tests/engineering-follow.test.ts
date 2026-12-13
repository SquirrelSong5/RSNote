import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, clip, note, track } from '../domain/score.js';
import { buildCircuit } from '../domain/circuit.ts';
import { noteIndex } from '../ui/engineering-data.ts';
import { projection } from '../ui/engineering-view.ts';
import { player } from '../ui/engineering-player.ts';
import { followPath, followStep, followTarget } from '../ui/engineering-follow.ts';

test('旋转后取同拍投影范围中心，不受音符排列和局部密度影响', () => {
  const notes = [
    { x: 0, y: 1, z: 2 },
    { x: 1, y: 1, z: 2 },
    { x: 35, y: 6, z: 100 },
    { x: 50, y: 3, z: 20 },
  ];
  for (const yaw of [0, 0.55, 2.1, -1.2]) {
    const { project } = projection(yaw, 0.52);
    const projected = notes.map((b) => project(b.x, b.y, b.z));
    const mid = (values: number[]) => (Math.min(...values) + Math.max(...values)) / 2;
    const expected = {
      t: 1,
      x: mid(projected.map((p) => p[0])),
      y: mid(projected.map((p) => p[1])),
    };
    assert.deepEqual(followPath(new Map([[1, notes.reverse()]]), project), [expected]);
  }
});

test('长空拍停留、远处平滑入场、曲终稳定，连续播放掉帧有速度上限', () => {
  const path = [
    { t: 0, x: 0, y: 0 },
    { t: 100, x: 40, y: 30 },
  ];
  assert.equal(followTarget(path, 50, 0).x, 0);
  assert.ok(followTarget(path, 82, 0).x > 0);
  assert.deepEqual(followTarget(path, 105, 0), { x: 40, y: 30 });
  const step = followStep(3000, 4000, 1, 960, 32);
  assert.ok(Math.hypot(step.x, step.y) <= 60);
  assert.equal(followStep(1, 1, 0.02, 960, 32), undefined);
  const alternating = Array.from({ length: 20 }, (_, t) => ({ t, x: t, y: t % 2 ? 15 : -15 }));
  for (let i = 4; i < 15; i += 0.1) assert.ok(Math.abs(followTarget(alternating, i, 0).y) < 1e-8);
});

test('跟随读取音频小数刻，暂停和重新起播不复用旧时钟', async () => {
  const ctx = { currentTime: 1, resume: async () => {} };
  const audio = player(
    ctx as AudioContext,
    async () => [],
    () => ({ gain: 1, pan: 0 }),
    () => {},
    () => {},
    assert.fail,
  );
  try {
    await audio.start([], 5, 20);
    ctx.currentTime = 1.15;
    assert.ok(Math.abs(audio.position() - 6.25) < 1e-8);
    audio.stop();
    assert.equal(audio.position(), undefined);
    await audio.start([], 10, 20);
    assert.equal(audio.position(), 10);
  } finally {
    audio.stop();
  }
});

for (const [name, tracks, width, interval] of [
  ['独奏密集', 1, 0, 1],
  ['三轨和弦', 3, 0, 1],
  ['蛇形转弯', 1, 16, 1],
  ['稀疏', 1, 0, 12],
] as const)
  test(name + '在不同帧率下连续跟随真实电路', () => {
    const q = blank();
    q.tracks = Array.from({ length: tracks }, (_, r) => {
      const lane = track(String(r), r);
      lane.clips = [
        clip(
          0,
          61,
          Array.from({ length: 60 / interval + 1 }, (_, i) => note(i * interval, r, 12)),
        ),
      ];
      return lane;
    });
    const plan = buildCircuit(q, {
      layout: width ? 'snake' : 'straight',
      width: width || 48,
      routing: 'track',
    });
    const { groups } = noteIndex(plan.blocks);
    assert.equal(groups.get(0).length, tracks);
    const path = followPath(groups, projection(0.55, 0.62).project);
    const traces: number[][] = [];
    for (const fps of [30, 60, 120]) {
      const trace: number[] = [];
      let x = path[0].x * 32,
        y = path[0].y * 32,
        maxStep = 0;
      const errors: number[] = [];
      for (let i = 1; i <= fps * 6; i++) {
        const tick = (i * 10) / fps;
        const goal = followTarget(path, tick, 1 / fps);
        const step = followStep(goal.x * 32 - x, goal.y * 32 - y, 1 / fps, 960, 32);
        if (step) {
          x += step.x;
          y += step.y;
          maxStep = Math.max(maxStep, Math.hypot(step.x, step.y));
        }
        if (i % (fps / 30) === 0) trace.push(x, y);
        if (i % (fps / 10) === 0) {
          const chord = path.find((p) => p.t === tick);
          if (chord) errors.push(Math.hypot(x - chord.x * 32, y - chord.y * 32));
        }
      }
      traces.push(trace);
      const delta = Math.max(...trace.map((v, i) => Math.abs(v - traces[0][i])));
      if (process.env.RSNOTE_FOLLOW_TRACE)
        console.log({
          name,
          fps,
          maxStep,
          maxError: Math.max(...errors),
          meanError: errors.reduce((a, b) => a + b, 0) / errors.length,
          delta,
        });
      assert.ok(maxStep <= 1200 / fps + 1e-6);
      assert.ok(Math.max(...errors) < 100);
      assert.ok(delta < 2);
    }
  });
