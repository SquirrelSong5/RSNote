import { launchElectron } from './headless.ts';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
import { Drafts } from '../native/storage.js';
import { blank, track, note, clip, uid } from '../domain/score.js';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/zoom-'));
console.log(dir);
writeFileSync(join(dir, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
const project = {
  ...blank(),
  name: '长曲缩放测试',
  revision: uid(),
  gameVersion: '26.1.2',
  bpm: 220,
};
const notes = Array.from({ length: 55000 }, (_, i) => note(5000 + i * 5, 0, 15 + (i % 6)));
notes.at(-1).tail = { kind: 'hold', ticks: 105 };
project.tracks[0].clips = [clip(4500, 300000, notes)];
const other = track('尾奏', 1);
other.clips = [clip(320000, 350000, [note(320002, 1, 12), note(349980, 1, 16)])];
const short = track('短旋律', 3);
short.clips = [clip(60, 75, [note(61, 3, 12), note(74, 3, 15)])];
project.tracks.push(other, short, track('空轨', 4));
project.marks = Array.from({ length: 1500 }, (_, j) => ({ t: j * 160, name: '段落 ' + j }));
project.lyrics = Array.from({ length: 5000 }, (_, j) => [j * 52, '歌词 ' + j]);
await new Drafts(join(dir, 'drafts')).write({
  format: 'RSNote-prototype-1',
  schema: 1,
  project,
  view: { z: 20, scroll: 100000, writing: true, beat: true },
});
const app = await launchElectron({ profile: dir });
const watchdog = setTimeout(() => {
  console.error('Renderer watchdog exceeded');
  app.process().kill();
  process.exitCode = 1;
}, 45000);
try {
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('dialog', (d) => {
    errors.push(d.message());
    void d.dismiss();
  });
  page.setDefaultTimeout(6000);
  const shot = (file: string) =>
    page.screenshot({ path: join(dir, file + '.png'), animations: 'disabled' });
  const click = (a: string) => page.click('[data-a="' + a + '"]');
  const zoom = page.locator('#zoom');
  await page.setViewportSize({ width: 1020, height: 720 });
  await click('recent:' + project.id);
  await zoom.waitFor();
  await page.evaluate(async () => {
    const source = './session.js';
    const { state } = await import(source);
    Object.assign(window, { state });
  });
  const metrics = () =>
    page.evaluate(() => {
      const { state: s } = window as any;
      const el = document.querySelector<HTMLInputElement>('#zoom');
      const w = document.querySelector('#ruler').clientWidth;
      return {
        z: s.z,
        scroll: s.scroll,
        min: +el.min,
        value: el.valueAsNumber,
        w,
        nodes: document.querySelectorAll('*').length,
        lines: document.querySelectorAll('.line').length,
        notes: s.p.tracks[s.focus].clips.reduce((a, c) => a + c.ns.length, 0),
      };
    });
  const verify = async (first: number, end: number) => {
    const m = await metrics();
    const start = first * m.z - m.scroll,
      finish = end * m.z - m.scroll;
    console.log({ ...m, start, finish });
    assert.ok(Number.isFinite(m.z) && m.z > 0 && m.z === m.min && Math.abs(m.value - m.z) < 1e-8);
    assert.ok(start >= -0.1 && finish <= m.w + 1);
    if ((end - first) * 56 >= m.w - 16) assert.ok(finish - start >= m.w - 18);
    assert.ok(m.lines < 500 && m.nodes < 5000);
  };
  const drag = async () => {
    const r = await zoom.boundingBox();
    await page.mouse.move(r.x + 10, r.y + r.height / 2);
    await page.mouse.down();
    for (const f of [1, 0, 1, 0, 1, 0]) {
      await page.mouse.move(r.x + f * r.width, r.y + r.height / 2, { steps: 4 });
      const m = await metrics();
      assert.ok(f ? m.z === 64 : Math.abs(m.z - m.min) < 1e-7);
    }
    await page.mouse.up();
  };
  for (const writing of [true, false]) {
    if (!writing) await click('arrange');
    const first = writing ? 5000 : 0,
      end = writing ? 280100 : 350000;
    const times = await zoom.evaluate(async (el: HTMLInputElement) => {
      const t = [];
      for (let i = 0; i < 6; i++) {
        const start = performance.now();
        el.value = i % 2 ? el.min : '21';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        const cpu = performance.now() - start;
        await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
        t.push([Math.round(cpu), Math.round(performance.now() - start)]);
      }
      return t;
    });
    console.log('CPU / 2 frames ms', times);
    await verify(first, end);
    await drag();
    await verify(first, end);
    await shot(writing ? 'roll-fit' : 'arrange-fit');
    await click('more');
    await click('less');
    await verify(first, end);
    await click('more');
    await page.mouse.move(650, 340);
    await page.keyboard.down('Control');
    for (let j = 0; j < 3; j++) await page.mouse.wheel(0, 100);
    await page.keyboard.up('Control');
    await page.waitForFunction(() => {
      const s = document.querySelector<HTMLInputElement>('#zoom');
      return Math.abs(s.valueAsNumber - Number(s.min)) < 1e-8;
    });
    await verify(first, end);
    await zoom.dblclick();
    await verify(first, end);
    if (writing) {
      const grid = await page.locator('#grid').boundingBox();
      const row = await page.locator('[data-a="hear:15"]').boundingBox();
      await page.mouse.click(grid.x + 9, row.y + row.height / 2);
      assert.equal((await metrics()).notes, 55000);
      await page.waitForSelector('.tile.chosen');
      await click('pointer');
      await click('pencil');
    }
  }
  await click('write');
  await verify(5000, 280100);
  for (const [i, start, end] of [
    [1, 320002, 349981],
    [2, 61, 75],
    [3, 0, 0],
  ]) {
    await page.locator('[data-r="' + i + '"] .name b').click();
    await verify(start, end);
  }
  await page.setViewportSize({ width: 1380, height: 850 });
  await zoom.dblclick();
  await verify(0, 0);
  await page.mouse.move(620, 365);
  await page.mouse.wheel(95, 0);
  await page.waitForFunction(() => (window as any).state.scroll > 0);
  await click('more');
  const grid = await page.locator('#grid').boundingBox();
  await page.mouse.click(grid.x + 150, (await page.locator("#lower").boundingBox()).y + 150);
  assert.equal((await metrics()).notes, 1);
  await click('undo');
  assert.equal((await metrics()).notes, 0);
  await page.locator('[data-r="0"] .name b').click();
  await zoom.dblclick();
  await verify(5000, 280100);
  await shot('wide-fit');
  assert.deepEqual(errors, []);
} finally {
  clearTimeout(watchdog);
  await app.close();
}
