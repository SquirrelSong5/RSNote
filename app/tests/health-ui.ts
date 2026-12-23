import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { blank, clip, keyFor, note, track, uid } from '../domain/score.js';
import { Drafts } from '../native/storage.js';
import { launchElectron } from './headless.ts';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/health-ui-'));
console.log(dir);
writeFileSync(join(dir, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
const project = { ...blank(), name: '音乐体检示例', revision: uid() };
const melody = [0, 3, 7, 9].map((t, i) => note(t, 0, keyFor([64, 62, 60, 74][i], 0)));
project.tracks[0].clips = [clip(0, 16, melody)];
const make = (name: string) => ({ ...blank(), name, revision: uid() });
const namedNote = (t: number, pitch = 60, velocity = 0.5) => note(t, 0, keyFor(pitch, 0), velocity);
const empty = make('没有音符');
const clean = make('没有问题');
clean.tracks[0].clips = [clip(0, 8, [namedNote(2, 72)])];
const many = make('多条诊断');
many.tracks[0].clips = project.tracks[0].clips;
const silent = namedNote(100, 96, 0);
const muted = { ...track('静音高音', 0), group: '折叠组', mute: true, clips: [clip(98, 106, [silent])] };
const overlap = { ...track('重合声部', 0), clips: [clip(18, 25, [namedNote(20), namedNote(20)])] };
const tail = { ...namedNote(30), tail: { kind: 'repeat', step: 1, ticks: 8 } };
const timing = { ...namedNote(40), residual: -0.46 };
const short = { ...track('延音声部', 0), clips: [clip(28, 34, [tail])] };
const offset = { ...track('偏拍声部', 0), clips: [clip(38, 45, [timing])] };
const crowded = Array.from({ length: 11 }, (_, i) => {
  const pulse = i === 8;
  const n = namedNote(pulse ? 72 : 75, 60 + i);
  const hit = pulse ? { ...n, tail: { kind: 'repeat', ticks: 5, step: 1 } } : n;
  return { ...track(`合奏 ${i + 1}`, 0), clips: [clip(70, 80, [hit])] };
});
many.tracks.push(muted, overlap, short, offset, ...crowded);
const capped = make('超过列表上限');
capped.tracks[0].clips = [clip(0, 230, Array.from({ length: 105 }, (_, i) => namedNote(i * 2, 60, 0)))];
const unrecorded = make('缺录音');
unrecorded.tracks[0].clips = [clip(0, 60, [namedNote(2), { ...namedNote(50), articulation: 'natural' }])];
const drafts = new Drafts(join(dir, 'drafts'));
for (const score of [project, empty, clean, many, capped, unrecorded])
  await drafts.write({ format: 'RSNote-prototype-1', schema: 1, project: score, view: { z: 25, writing: true } });

const app = await launchElectron({ profile: dir });
try {
  const page = await app.firstWindow();
  await page.context().setOffline(true);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', async dialog => { errors.push(dialog.message()); await dialog.dismiss(); });
  page.setDefaultTimeout(8000);
  const click = (action: string) => page.click(`[data-a="${action}"]`);
  const shot = (name: string) => page.screenshot({ path: join(dir, `${name}.png`), animations: 'disabled' });
  const open = async () => {
    await click('menu:4');
    await click('adapt:health');
    await page.waitForSelector('dialog[open]');
  };
  const close = async () => {
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { state: 'hidden' });
  };
  const enter = async (id: string) => {
    if (await page.isVisible('#studio')) await click('home');
    await click(`recent:${id}`);
    await page.waitForSelector('#grid');
    await page.waitForSelector('#toast', { state: 'hidden' });
  };
  const view = () => page.evaluate(async () => {
    const { state } = await import(new URL('session.js', location.href).href);
    return {
      project: JSON.stringify(state.p), cursor: state.cursor, focus: state.focus, selected: state.selected,
      sel: state.sel, folded: [...state.folded], history: state.historyList.length,
    };
  });
  const visibleNotes = (ids: string[]) => page.evaluate(ids => {
    const roll = document.querySelector('#lower');
    const y = roll.getBoundingClientRect();
    const x = document.querySelector('#grid').getBoundingClientRect();
    return ids.every(id => {
      const tile = roll.querySelector(`.tile.chosen[data-n="${CSS.escape(id)}"]`);
      if (!tile) return false;
      const rect = tile.getBoundingClientRect();
      return rect.top >= y.top && rect.bottom <= y.top + roll.clientHeight && rect.right > x.left && rect.left < x.right;
    });
  }, ids);
  await page.setViewportSize({ width: 1342, height: 699 });
  await enter(project.id);
  const original = await view();
  await open();
  const row = page.locator('#ad-issue0');
  assert.equal(await page.locator('#ad-issues li').count(), 1);
  assert.match(await page.innerText('.health-summary'), /1 处建议听一下.*检查了全曲 1 条音轨/s);
  assert.match(await row.innerText(), /旋律.*0:00.*0\.2 秒内从 C4 跳到 D5，升 14 个半音/s);
  assert.equal(await row.locator('.health-hint').count(),0);
  const background = () => row.evaluate(el => getComputedStyle(el).backgroundColor);
  await page.mouse.move(1, 1);
  await shot('after-dark');
  const rect = await row.boundingBox();
  const rest = await background();
  await row.hover({ position: { x: 4, y: 8 } });
  await row.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  const hovered = await background();
  assert.notEqual(hovered, rest);
  assert.deepEqual(await row.boundingBox(), rect);
  await row.locator('.health-locate').hover();
  assert.equal(await background(), hovered);
  assert.deepEqual(await row.boundingBox(), rect);
  await shot('after-dark-hover');
  await page.mouse.move(1, 1);
  await row.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  assert.equal(await background(), rest);
  assert.deepEqual(await row.boundingBox(), rect);
  await page.keyboard.press('Tab');
  assert.ok(await row.evaluate(el => el === document.activeElement && el.matches(':focus-visible')));
  await shot('after-keyboard-focus');
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog[open]', { state: 'hidden' });
  const located = await view();
  assert.deepEqual([located.cursor, located.focus, located.history, located.project], [9, 0, 0, original.project]);
  assert.deepEqual(located.selected, [melody[3].id, melody[2].id]);
  assert.ok(await visibleNotes(located.selected));
  assert.ok(await page.locator('#menus [data-a="menu:4"]').evaluate(el => el === document.activeElement));
  await shot('located-leap');

  for (const theme of ['dark', 'light']) {
    const scheme = await page.locator('html').getAttribute('data-theme');
    if (scheme !== theme) await page.click('#studio .theme-switch');
    await page.setViewportSize({ width: 360, height: 600 });
    await open();
    const geometry = await page.locator('#adapt').evaluate(el => {
      const dialog = el.closest('dialog');
      const rect = dialog.getBoundingClientRect();
      return [el.scrollWidth <= el.clientWidth, rect.left >= 0, rect.right <= innerWidth];
    });
    assert.deepEqual(geometry, [true, true, true]);
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
    await row.hover();
    await shot(`after-${theme}-narrow-hover`);
    await close();
    await page.setViewportSize({ width: 1342, height: 699 });
  }

  // Only the preview needs the recording: the exported song plays the original sound here.
  await enter(unrecorded.id);
  await open();
  assert.equal(await page.innerText('.health-summary strong'), '1 个音缺录音');
  const first = page.locator('#ad-issues button').first();
  assert.match(await first.innerText(), /缺录音[\s\S]*1 个音没有匹配的录音，试听时不响/);
  await shot('missing-recording');
  await first.click();
  assert.equal((await view()).cursor, 50);
  await close().catch(() => {});

  for (const [score, result] of [[empty, '还没有音符'], [clean, '没发现问题']] as const) {
    await enter(score.id);
    await open();
    assert.equal(await page.innerText('.health-summary strong'), result);
    assert.equal(await page.locator('#ad-issues button').count(), 0);
    if (score === clean) {
      assert.match(await page.innerText('.health-summary'), /材料在「放进游戏」里检查/);
      await shot('clean-score');
    }
    await close();
  }

  await enter(many.id);
  await click('fold:1');
  assert.ok((await view()).folded.includes('折叠组'));
  const beforeMany = await view();
  await open();
  assert.equal(await page.innerText('.health-summary strong'), '3 处需要核对，3 处建议听一下');
  const rows = await page.locator('#ad-issues button').allTextContents();
  assert.equal(rows.length, 6);
  for (const message of [/同时写了两遍/, /截短到 0\.4 秒（原本 0\.8 秒），片段在这里结束/, /早 46 毫秒/, /敲了 11 下.*补敲/s, /静音高音.*力度为 0/s])
    assert.ok(rows.some(row => message.test(row)), String(message));
  await shot('multiple-rules');
  await page.getByRole('button', { name: /静音高音.*力度为 0/ }).click();
  const write = await view();
  assert.deepEqual([write.cursor, write.focus, write.selected, write.history, write.project], [100, 1, [silent.id], 0, beforeMany.project]);
  assert.ok(!write.folded.includes('折叠组'));
  assert.ok(await visibleNotes([silent.id]));
  assert.equal(await page.getAttribute('[data-a="mute:1"]', 'aria-pressed'), 'true');
  await shot('located-muted-note');

  await click('arrange');
  await open();
  const busy = page.getByRole('button', { name: /合奏 9.*敲了 11 下/ });
  await busy.locator('.health-locate').click();
  const arranged = await view();
  const anchor = crowded[8].clips[0];
  assert.deepEqual([arranged.cursor, arranged.focus, arranged.sel, arranged.history, arranged.project], [75, 13, [anchor.id], 0, beforeMany.project]);
  assert.ok(await page.locator(`.clip.picked[data-id="${anchor.id}"]`).isVisible());
  await page.mouse.move(1, 1);
  await shot('located-arrangement');

  await enter(capped.id);
  await open();
  assert.match(await page.innerText('.health-summary'), /105 处需要核对.*只列出前 100 处，另有 5 处/s);
  assert.equal(await page.locator('#ad-issues button').count(), 100);
  await shot('limit');
  assert.deepEqual(errors, []);
} finally {
  await app.close();
}
