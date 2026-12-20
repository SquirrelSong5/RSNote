// 轨头可拖宽：最窄是默认宽度，最宽是窗口一半；窗口变小时收回；写音和编排共用；重开后还在。
// 时间轴、特效轨、标记行、键盘区和底部全曲条跟着 --rail 走，拖动中保持对齐。
// 隐藏离屏静音 Electron、临时配置和合成工程。用法：在 app 下 npm run compile 后 node tests/rail-width-ui.ts
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launchElectron } from './headless.ts';
import { blank, clip, note, track, uid } from '../domain/score.js';
import { serialize } from '../native/storage.js';

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof launchElectron>>['firstWindow']>>;

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/rail-width-'));
console.log('Evidence: ' + dir);
const profile = join(dir, 'profile');
mkdirSync(profile);
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
const project = { ...blank(), name: '一首很长很长的曲子', gameVersion: '1.21.11', revision: uid(), buildSoundScheme: 'auto' };
project.tracks = [
  { ...track('主旋律 · 长笛与竖琴的二重奏声部', 0), clips: [clip(0, 80, [note(0, 0, 12), note(20, 0, 14)])] },
  { ...track('低音提琴伴奏 · 第二段落起', 0), clips: [clip(0, 80, [note(0, 0, 4)])] },
];
project.marks = [{ t: 0, name: '前奏' }, { t: 40, name: '副歌' }];
const file = join(dir, project.name + '.rsn');
writeFileSync(file, serialize({ format: 'RSNote-prototype-1', project, view: { z: 16, writing: false } }));
const prefs = () => JSON.parse(readFileSync(join(profile, 'preferences.json'), 'utf8'));

// 量出各区域相对 #workspace 左边的位置：所有时间条起点必须等于音轨栏宽度。
async function layout(page: Page) {
  return page.evaluate(() => {
    const left = document.querySelector('#workspace')!.getBoundingClientRect().left;
    const visible = (el: Element) => (el as HTMLElement).offsetParent !== null;
    const strips = [...document.querySelectorAll('#workspace .tr > .strip')].filter(visible);
    const rail = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--rail'));
    const handle = document.querySelector('#rail-resize')!;
    const h = handle.getBoundingClientRect();
    return {
      rail,
      strips: [...new Set(strips.map((el) => Math.round(el.getBoundingClientRect().left - left)))],
      rows: strips.length,
      arrange: Math.round(document.querySelector('#arrange')!.getBoundingClientRect().left - left),
      keyboard: [...document.querySelectorAll('#workspace .keyboard')].filter(visible).map((el) => Math.round(el.getBoundingClientRect().right - left)),
      summary: Math.round(document.querySelector('#summary')!.getBoundingClientRect().width),
      handle: Math.round(h.left + h.width / 2 - left),
      effects: !!document.querySelector('#workspace .effects'),
      marks: !!document.querySelector('#workspace [aria-label="标记"]'),
      now: Number(handle.getAttribute('aria-valuenow')),
      min: Number(handle.getAttribute('aria-valuemin')),
      max: Number(handle.getAttribute('aria-valuemax')),
      cursor: getComputedStyle(handle).cursor,
    };
  });
}
function aligned(l: Awaited<ReturnType<typeof layout>>, width: number, writing: boolean) {
  assert.equal(l.rail, width);
  assert.deepEqual(l.strips, [width], '所有时间条同一起点');
  assert.ok(l.rows >= 3);
  if (!writing) assert.equal(l.arrange, width);
  assert.equal(l.summary, width);
  assert.equal(l.handle, width);
  assert.equal(l.now, width);
  if (writing) assert.deepEqual(l.keyboard, [width]);
}

const app = await launchElectron({ profile });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', async (d) => {
    errors.push(d.message());
    await d.dismiss();
  });
  const shot = (name: string) => page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' });
  const click = (a: string) => page.click('[data-a="' + a + '"]');
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.context().setOffline(true);
  await page.locator('#entries [data-a=open]').waitFor();
  await page.setInputFiles('#file', file);
  await page.waitForSelector('#ruler');
  await click('menu:2');
  await page.click('#popup [data-a=fxlane]');
  await page.locator('#workspace .effects').waitFor();

  let l = await layout(page);
  assert.equal(l.min, 310);
  assert.equal(l.max, 720);
  assert.equal(l.cursor, 'col-resize');
  assert.ok(l.effects && l.marks);
  aligned(l, 310, false);
  await page.hover('#rail-resize');
  await shot('01-最窄-310');

  // 拖动中每一步都对齐。
  const handle = await page.locator('#rail-resize').boundingBox();
  const y = handle!.y + 200;
  const x0 = handle!.x + handle!.width / 2;
  await page.mouse.move(x0, y);
  await page.mouse.down();
  for (const dx of [40, 120, 205]) {
    await page.mouse.move(x0 + dx, y);
    await page.waitForFunction((w) => document.querySelector('#rail-resize')!.getAttribute('aria-valuenow') === String(w), 310 + dx);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    aligned(await layout(page), 310 + dx, false);
  }
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('#rail-resize')!.matches(':not(.dragging)'));
  await page.waitForFunction(async () => (await window.desktop.preferences('get')).railWidth === 515);
  assert.equal(prefs().railWidth, 515);
  assert.equal(await page.locator('#trackList .name b').first().evaluate((el) => el.scrollWidth <= el.clientWidth), true, '加宽后长轨名完整');
  await shot('02-中间-515');

  // 写音页共用同一宽度。
  await click('write');
  await page.locator('#workspace .keyboard').first().waitFor();
  aligned(await layout(page), 515, true);
  await shot('03-写音-515');
  await click('arrange');
  await page.locator('#workspace .keyboard').first().waitFor({ state: 'detached' });

  // 拖过头停在窗口一半；拖回过头停在默认宽度，并记为默认。
  await page.mouse.move(x0 + 205, y);
  await page.mouse.down();
  await page.mouse.move(x0 + 900, y);
  await page.mouse.up();
  await page.waitForFunction(async () => (await window.desktop.preferences('get')).railWidth === 720);
  aligned(await layout(page), 720, false);
  await shot('04-最宽-720');

  // 窗口变小：收回到新窗口的一半，设置不变；窗口变大后恢复。
  await page.setViewportSize({ width: 1300, height: 800 });
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--rail').trim() === '650px');
  l = await layout(page);
  assert.equal(l.max, 650);
  aligned(l, 650, false);
  assert.equal(prefs().railWidth, 720);
  await shot('05-窗口变小-650');
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--rail').trim() === '720px');

  // 键盘：方向键 10 像素一步，Home 回到最窄。
  await page.focus('#rail-resize');
  await page.keyboard.press('ArrowLeft');
  aligned(await layout(page), 710, false);
  await page.keyboard.press('Home');
  aligned(await layout(page), 310, false);
  await page.waitForFunction(async () => (await window.desktop.preferences('get')).railWidth === null);
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--rail')), '');
  await page.keyboard.press('End');
  aligned(await layout(page), 720, false);

  // 拖到默认宽度以下停在默认宽度；双击不改宽度。
  await page.mouse.move(x0 + 410, y);
  await page.mouse.down();
  await page.mouse.move(x0 - 200, y);
  await page.mouse.up();
  aligned(await layout(page), 310, false);
  await page.mouse.move(x0, y);
  await page.mouse.down();
  await page.mouse.move(x0 + 90, y);
  await page.mouse.up();
  await page.waitForFunction(async () => (await window.desktop.preferences('get')).railWidth === 400);
  await page.dblclick('#rail-resize');
  aligned(await layout(page), 400, false);
  assert.deepEqual(errors, []);
} finally {
  await app.close();
}

// 重开后宽度还在。
const again = await launchElectron({ profile });
try {
  const page = await again.firstWindow();
  page.setDefaultTimeout(8000);
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.locator('#entries [data-a=open]').waitFor();
  await page.setInputFiles('#file', file);
  await page.waitForSelector('#ruler');
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--rail').trim() === '400px');
  aligned(await layout(page), 400, false);
  console.log('rail width ui ok');
} finally {
  await again.close();
}
