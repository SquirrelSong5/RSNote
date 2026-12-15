import { launchElectron } from './headless.ts';
import { resolve } from 'node:path';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/selection-profile-'));
const app = await launchElectron({ profile: dir });
const errors = [];
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.evaluate(async () => {
    const { blank, track, clip, note } = await import('../domain/score.js');
    const { enter } = await import('./projects.js');
    const p = blank();
    p.name = '多轨完整音符 · 试改验证';
    p.tracks = [track('旋律 · 长音', 0), track('和声', 1), track('保留原稿', 2)];
    for (let j = 0; j < 3; j++) {
      const ns = [note(8, j, 12), note(24, j, 16), note(42, j, 10)];
      ns[0].tail = { kind: 'hold', ticks: 12 };
      p.tracks[j].clips = [clip(0, 60, ns)];
    }
    await enter(p, { writing: false, z: 16, range: [5, 16] });
  });
  assert.equal(
    await page.evaluate(async () => (await import('./selection.js')).targets().length),
    0,
  );
  await page.locator('[data-a="selectrange"]').click();
  await page.locator('[data-range-track="0"]').check();
  await page.locator('[data-range-track="1"]').check();
  await page.waitForTimeout(250);
  await page.screenshot({ scale: 'css', path: 'test-output/selection-tracks.png' });
  await page.locator('dialog button[type="submit"]').click();
  assert.equal(
    await page.evaluate(async () => (await import('./session.js')).state.selected.length),
    2,
  );
  await page.locator('[data-a="trial"]').click();
  for (const a of ['pitchup', 'late']) await page.locator('[data-a="' + a + '"]').click();
  await page.waitForTimeout(250);
  await page.screenshot({ scale: 'css', path: 'test-output/selection-trial.png' });
  assert.deepEqual(
    await page.evaluate(async () => {
      const { state } = await import('./session.js');
      return [
        state.trial.k,
        state.trial.d,
        state.p.tracks[0].clips[0].ns[0].tail.ticks,
        state.p.tracks[2].clips[0].ns[0].k,
      ];
    }),
    [1, 1, 12, 12],
  );
  await page.locator('[data-a="before"]').click();
  assert.equal(await page.evaluate(async () => (await import('./session.js')).state.before), true);
  await page.locator('[data-a="after"]').click();
  await page.locator('[data-a="accept"]').click();
  await page.locator('[data-a="undo"]').click();
  assert.deepEqual(
    await page.evaluate(async () => {
      const { state } = await import('./session.js');
      const n = state.p.tracks[0].clips[0].ns[0];
      return [n.t, n.k, n.a, n.tail.ticks];
    }),
    [8, 12, 0.5, 12],
  );
  await page.locator('[data-a="selectrange"]').click();
  await page.locator('#range-kind').selectOption('clips');
  await page.locator('[data-range-track="0"]').check();
  await page.locator('[data-range-track="1"]').check();
  await page.locator('dialog button[type="submit"]').click();
  assert.equal(
    await page.evaluate(async () => (await import('./selection.js')).targets().length),
    6,
  );
  await page.locator('[data-a="trial"]').click();
  await page.evaluate(async () => {
    const { adjust } = await import('./trial.js');
    adjust(0, 2);
  });
  assert.equal(await page.evaluate(async () => (await import('./session.js')).state.trial.v), 2);
  const prior = await page.evaluate(async () =>
    JSON.stringify((await import('./session.js')).state.p.tracks),
  );
  await page.evaluate(async () => {
    const { adjust } = await import('./trial.js');
    adjust(-1000);
  });
  assert.equal(
    await page.evaluate(async () => JSON.stringify((await import('./session.js')).state.p.tracks)),
    prior,
  );
  await page.locator('[data-a="discard"]').click();
  assert.equal(
    await page.evaluate(
      async () => (await import('./session.js')).state.p.tracks[0].clips[0].ns[0].i,
    ),
    0,
  );
  assert.deepEqual(errors, []);
  writeFileSync(
    'test-output/selection-e2e-result.json',
    JSON.stringify({ passed: true, profile: dir, errors }, null, 2),
  );
  console.log('PASS selection, tails, tuning/time, AB and one-step undo');
} finally {
  await app.close();
}
