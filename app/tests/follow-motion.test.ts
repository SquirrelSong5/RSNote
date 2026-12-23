import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, clip, note, track } from '../domain/score.js';
import { buildCircuit } from '../domain/circuit.ts';
import { noteIndex } from '../ui/engineering-data.ts';
import { projection } from '../ui/engineering-view.ts';
import { followMotion, followRoute, followStep, followTarget } from '../ui/engineering-follow.ts';
import { glide, locatePlayhead } from '../ui/playhead-follow.ts';
import { state } from '../ui/session.js';

test('暂停、播放、短跳、长跳、循环回跳和空拍首帧重置', () => {
  const groups = new Map(
    [0, 1, 50, 1000].map((t) => [t, [0, 2, 8].map((z) => ({ x: t * 2, y: 2, z }))]),
  );
  const route = followRoute(groups, projection(0.5, 0.8).project, true);
  let move = followMotion(),
    x = 2000,
    y = -100;
  for (const [tick, target, reset] of [
    [0, 0, true],
    [1, 1, true],
    [1000, 1000, false],
    [0.25, 0, false],
    [40, 50, true],
    [41, 50, false],
    [50, 50, true],
    [1001, 1000, true],
  ] as const) {
    if (reset) move = followMotion();
    const step = move(route, tick, reset ? 0 : 1 / 60, x, y, 32, 960, 620);
    x += step?.x ?? 0;
    y += step?.y ?? 0;
    const p = route.path.find((p) => p.t === target);
    assert.ok(Math.hypot(x - p.x * 32, y - p.y * 32) < 1e-8);
  }
});

test('过宽和弦跳播仍在首帧对准范围中心，播放沿原方向恢复', () => {
  const route = followRoute(
    new Map([0, 1, 2].map((t) => [t, [0, 1, 80].map((z) => ({ x: 2 * t, y: 2, z }))])),
    projection(0, Math.PI / 2).project,
    true,
  );
  const move = followMotion();
  const step = move(route, 1, 0, 0, 0, 20, 960, 620);
  assert.equal(step.x, 40);
  assert.equal(step.y, 800);
  const next = move(route, 1.2, 1 / 60, step.x, step.y, 20, 960, 620);
  assert.ok(next.x > 0 && next.x < 20);
  assert.equal(next.y, 0);
});

test('主时间轴屏外立即定位，手动平移及拖动时保留视口', () => {
  Object.assign(state, { cursor: 80, z: 10, scroll: 0, followPlayhead: true });
  const follow = () => locatePlayhead(500);
  assert.ok(follow());
  assert.equal(state.scroll, 760);
  state.cursor = 90;
  assert.ok(!follow());
  state.cursor = 0;
  state.followPlayhead = false;
  assert.ok(!follow());
  state.followPlayhead = true;
  state.drag = {};
  assert.ok(!follow());
  assert.equal(state.scroll, 760);
  state.drag = null;
  assert.ok(follow());
  assert.equal(state.scroll, 0);
});

test('播放时逐帧平滑跟随，停在三分之一处附近，手动平移后不再跟随', () => {
  Object.assign(state, { cursor: 0, z: 14, scroll: 0, followPlayhead: true, drag: null });
  const width = 1000, frame = 1000 / 60;
  let last = 0, largest = 0;
  for (let j = 0; j < 60 * 12; j++) {
    state.cursor += (frame / 1000) * 10;
    glide(width, frame);
    const step = state.scroll - last;
    assert.ok(step >= 0, '画面不能往回跳');
    largest = Math.max(largest, step);
    last = state.scroll;
  }
  const at = state.cursor * state.z - state.scroll;
  assert.ok(at > width * 0.34 && at < width * 0.4, String(at));
  // One frame of music is 2.3 px. A page jump would be hundreds.
  assert.ok(largest < 3, String(largest));
  state.followPlayhead = false;
  state.cursor += 40;
  assert.ok(!glide(width, frame));
  assert.equal(state.scroll, last);
});

function reversals(values: number[]) {
  let last = 0,
    count = 0;
  for (const d of values) {
    if (Math.abs(d) < 0.01) continue;
    if (last * d < 0) count++;
    last = d;
  }
  return count;
}
for (const kind of ['alternating', 'chords', 'sparse', 'snake', 'rotated']) {
  test(kind + ' 连续跟随的可见范围与方向变化', () => {
    const snake = kind === 'snake',
      q = blank();
    q.tracks = Array.from({ length: snake ? 1 : 7 }, (_, r) => {
      const lane = track(String(r), r);
      const notes = Array.from({ length: 101 }, (_, t) => t)
        .filter(
          (t) =>
            snake ||
            (kind === 'sparse'
              ? t % 4 === 0 && (t / 4) % 7 === r
              : kind === 'chords'
                ? r === 0 || (t + r * 3) % 7 === 0 || t % 9 === 0
                : t % 7 === r),
        )
        .map((t) => note(t, r, 12));
      lane.clips = [clip(0, 101, notes)];
      return lane;
    });
    const plan = buildCircuit(q, {
      layout: snake ? 'snake' : 'straight',
      width: 32,
      routing: 'track',
    });
    const { groups } = noteIndex(plan.blocks);
    assert.equal(plan.lanes.length, q.tracks.length);
    const project =
      kind === 'rotated' ? projection(0.75, 0.8).project : projection(0, Math.PI / 2).project;
    const route = followRoute(groups, project, !snake),
      { path, u, v } = route;
    const scale = kind === 'chords' ? 12 : 20,
      width = 1920,
      height = 1080,
      fps = 60;
    for (const before of [true, false]) {
      const move = followMotion();
      const vx: number[] = [],
        vy: number[] = [],
        ys: number[] = [];
      let x = path[0].x * scale,
        y = path[0].y * scale,
        visible = 0,
        total = 0;
      for (let frame = 0; frame <= 10 * fps; frame++) {
        const tick = (frame * 10) / fps;
        const goal = followTarget(path, tick, 1 / fps);
        const step = before
          ? followStep(goal.x * scale - x, goal.y * scale - y, 1 / fps, width, scale)
          : move(route, tick, 1 / fps, x, y, scale, width, height);
        const dx = step?.x ?? 0,
          dy = step?.y ?? 0;
        x += dx;
        y += dy;
        for (const b of groups.get(Math.floor(tick)) ?? []) {
          const [px, py] = project(b.x, b.y, b.z);
          total++;
          if (
            Math.abs(px * scale - x) < width / 2 - scale &&
            Math.abs(py * scale - y) < height / 2 - scale
          )
            visible++;
        }
        if (tick >= 10 && tick < 90) {
          vx.push(dx * u + dy * v);
          vy.push(dy * u - dx * v);
          ys.push(y * u - x * v);
        }
      }
      const amplitude = Math.max(...ys) - Math.min(...ys);
      if (process.env.RSNOTE_FOLLOW_TRACE)
        console.log(
          JSON.stringify({
            kind,
            before,
            visible,
            total,
            amplitude,
            alongReversals: reversals(vx),
            acrossReversals: reversals(vy),
            meanSpeed: (vx.reduce((s, x) => s + Math.abs(x), 0) * fps) / vx.length,
            minSpeed: Math.min(...vx) * fps,
            maxSpeed: Math.max(...vx) * fps,
          }),
        );
      if (before) continue;
      assert.equal(visible, total);
      assert.equal(reversals(vy), 0);
      if (!snake) {
        assert.ok(amplitude < 1);
        assert.equal(reversals(vx), 0);
        assert.ok(Math.min(...vx) > 0);
      } else assert.ok(reversals(vx) > 3);
      assert.ok(Math.max(...vx.map(Math.abs), ...vy.map(Math.abs)) <= (width * 1.25) / fps);
    }
  });
}
