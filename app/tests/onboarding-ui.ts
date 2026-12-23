import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { unzipSync } from 'fflate';
import { launchElectron } from './headless.ts';
import { blank, clip, keyFor, note, uid } from '../domain/score.js';

const profile = mkdtempSync(join(tmpdir(), 'rsnote-onboarding-'));
const evidence = resolve('test-output/onboarding-product');
const source = process.env.RSNOTE_ONBOARDING_BUILD;
mkdirSync(evidence, { recursive: true });
const prefs = JSON.stringify({ directory: profile, auto: false });
writeFileSync(join(profile, 'preferences.json'), prefs);
let app = await launchElectron({ profile, source });
const errors: string[] = [];
const guide = '#onboarding-layer:popover-open';
function protect(page) {
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', async (dialog) => {
    errors.push(dialog.message());
    await dialog.dismiss();
  });
  page.setDefaultTimeout(7000);
}
try {
  let page = await app.firstWindow();
  protect(page);
  await page.context().setOffline(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  const click = (selector: string) => page.locator(selector).first().click();
  const pick = async (version: string) => {
    await page.fill('#version-pick', version);
    await click('#game [data-choice="' + version + '"]');
  };
  const stage = (value: string) => page.locator(guide + '[data-step="' + value + '"]').waitFor();
  const shot = async (name: string) => {
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
    await page.screenshot({ path: join(evidence, name + '.png'), animations: 'disabled' });
  };
  const verifyDirectory = async () => {
    assert.ok(await page.locator('#onboarding-panel').evaluate(panel => {
      const header=panel.querySelector('.guide-heading').getBoundingClientRect();
      const title=panel.querySelector('h2').getBoundingClientRect();
      const exit=panel.querySelector('[data-guide=close]').getBoundingClientRect();
      const first=panel.querySelector('.guide-directory button').getBoundingClientRect();
      return first.top >= Math.max(header.bottom,title.bottom,exit.bottom) + 6 &&
        panel.scrollWidth <= panel.clientWidth;
    }));
  };
  const menu = async (lesson: string) => {
    await click('#menus [data-a="menu:3"]');
    await click('#popup [data-a=onboarding]');
    await stage('directory');
    await verifyDirectory();
    if (page.viewportSize()?.width >= 1000) await shot('目录宽窗');
    await click(guide + ' [data-guide="lesson:' + lesson + '"]');
  };
  console.log('首次入口打开示例并进入放进游戏');
  assert.equal(await page.innerText('#onboarding-offer'), '新手引导');
  assert.deepEqual(await page.locator('#entries [data-a]').evaluateAll((list) =>
    list.map((b) => (b as HTMLElement).dataset.a)), ['import', 'open']);
  await click('#onboarding-offer');
  await stage('0');
  assert.match(await page.locator(guide + ' h2').innerText(), /放进游戏/);
  assert.match(await page.innerText('#transport [data-a=playback-plan]'), /原版可用/);
  await shot('00-首次引导放进游戏');
  await click(guide + ' [data-guide=close]');
  await page.locator(guide).waitFor({ state: 'hidden' });
  await click('#studio [data-a=home]');
  console.log('新建工程与实际写音');
  await click('#home [data-a=new]');
  assert.equal(await page.inputValue('#version-pick'), '');
  assert.equal(await page.isDisabled('dialog [type=submit]'), true);
  await pick('26.1.2');
  // 新建只选游戏声音的两项，进阶项留到「游戏声音」里。
  assert.equal(await page.locator('input[name=new-mode]:checked').getAttribute('value'), 'auto');
  assert.deepEqual(await page.locator('#new-mode input').evaluateAll(list =>
    list.map(input => (input as HTMLInputElement).value)), ['vanilla', 'auto']);
  await shot('00-新建游戏声音');
  assert.ok(await page.evaluate(() => Math.abs(document.querySelector('.project-name').getBoundingClientRect().left -
    document.querySelector('#new-mode').getBoundingClientRect().left) < 1));
  await page.getByRole('radio', { name: /只用游戏原声/ }).check();
  await page.getByRole('radio', { name: /允许资源包/ }).check();
  await page.locator('#offline').check();
  await click('dialog [type=submit]');
  await page.locator('#grid').waitFor();
  await menu('first');
  await stage('0');
  assert.match(await page.innerText('#transport [data-a=playback-plan]'), /原版可用/);
  await shot('01-真实琴键');
  await page.keyboard.press('Enter');
  await stage('1');
  const outline = await page.locator(guide + ' .guide-outline').getAttribute('d');
  assert.ok(outline.includes('M'));
  const point = await page.locator(guide + ' .guide-outline').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.click(point.x, point.y);
  await stage('2');
  assert.equal(await page.locator('#grid [data-n]').count(), 1);
  await shot('02-实际写音');
  await click('#transport [data-a=play]');
  await stage('3');
  await click(guide + ' [data-guide=close]');
  await page.locator(guide).waitFor({ state: 'hidden' });
  await click('#edit-tools [data-a=undo]');
  assert.equal(await page.locator('#grid [data-n]').count(), 0);
  await page.evaluate(() => localStorage.setItem('appearance', 'light'));

  console.log('关闭、重开、已有工程');
  await app.close();
  app = await launchElectron({ profile, source });
  page = await app.firstWindow();
  protect(page);
  await page.context().setOffline(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('#home [data-a=new]').waitFor();
  assert.equal(await page.locator('#onboarding-offer').isVisible(), false);
  const q = {
    ...blank(),
    name: '施工样例',
    revision: uid(),
    gameVersion: '26.1.2',
    buildRange: 'vanilla',
  };
  q.tracks[0].clips = [clip(0, 14, [note(0, 0, keyFor(60, 0)), note(8, 0, keyFor(96, 0))])];
  const original = JSON.stringify({ format: 'RSNote-prototype-1', schema: 1, project: q });
  const originalPath = join(profile, 'original.rsn');
  writeFileSync(originalPath, original);
  await page.locator('#file').setInputFiles(originalPath);
  await page.locator('#grid').waitFor();
  assert.equal(await page.locator(guide).isVisible(), false);
  console.log('窄窗、跳过和恢复');
  await page.setViewportSize({ width: 390, height: 700 });
  await click('#menus [data-a="menu:3"]');
  await click('#popup [data-a=onboarding]');
  await stage('directory');
  const safe = await page.locator('#onboarding-panel').evaluate((el) => {
    const box = el.getBoundingClientRect();
    return box.x >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
  });
  assert.equal(safe, true);
  await verifyDirectory();
  await shot('09-窄窗任务目录');
  await click(guide + ' [data-guide="lesson:voice"]');
  await stage('0');
  await page.keyboard.press('Escape');
  await click('#menus [data-a="menu:3"]');
  await click('#popup [data-a=onboarding]');
  await click(guide + ' [data-guide=resume]');
  await stage('0');
  assert.match(await page.locator(guide + ' h2').innerText(), /打开换音色/);
  await click(guide + ' [data-guide=skip]');
  await stage('1');
  assert.equal(await page.evaluate(() => localStorage.getItem('appearance')), 'light');
  assert.equal(readFileSync(join(profile, 'preferences.json'), 'utf8'), prefs);

  console.log('真实课程入口及编辑结果');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1440, height: 900 });
  const melody = {
    ...blank(),
    name: '体检和编排练习',
    revision: uid(),
    gameVersion: '26.1.2',
    buildRange: 'vanilla',
  };
  melody.tracks[0].clips = [
    clip(
      0,
      16,
      [64, 62, 60, 74].map((m, i) => note([0, 3, 7, 9][i], 0, keyFor(m, 0))),
    ),
  ];
  const reset = async () => {
    if (await page.locator(guide).isVisible()) await page.keyboard.press('Escape');
    if (await page.locator('dialog[open]').isVisible()) await page.keyboard.press('Escape');
    await page.locator('#file').setInputFiles({
      name: '体检和编排练习.rsn',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({ format: 'RSNote-prototype-1', schema: 1, project: melody }),
      ),
    });
    await page.locator('#project:has-text("体检和编排练习")').waitFor();
  };
  await reset();
  await menu('voice');
  await click('#transport [data-a=brush]');
  await stage('1');
  await click('#brush-menu [data-preview="1"]');
  await stage('2');
  await click('#brush-menu [data-voice="1"]');
  await stage('3');
  assert.match(await page.locator('#transport [data-a=brush]').innerText(), /电子琴/);
  await shot('10-整轨音色结果');
  await page.keyboard.press('Escape');
  console.log('主线：导入一首曲子与放进游戏');
  await page.setViewportSize({ width: 1440, height: 900 });
  await menu('import');
  await stage('0');
  await click(guide + ' [data-guide=sample-import]');
  await page.locator('dialog[open] #score-import').waitFor({ timeout: 30000 });
  await stage('1');
  assert.equal(await page.inputValue('#version-pick'), '');
  assert.equal(await page.isDisabled('dialog [type=submit]'), true);
  assert.equal(await page.isVisible('#mapping'), false);
  await shot('20-导入确认卡选版本');
  await pick('26.1.2');
  await stage('2');
  assert.equal(await page.innerText('#dialog-title'), '还原「山谷来信」');
  await shot('21-导入确认卡');
  await click(guide + ' [data-guide=close]');
  if (await page.isVisible('#offline')) await page.locator('#offline').check();
  await click('dialog [type=submit]');
  await page.locator('#project:has-text("山谷来信")').waitFor({ timeout: 30000 });
  await menu('build');
  await stage('0');
  await click('#structure-launch [data-a=engineering]');
  await stage('1');
  assert.equal(await page.isVisible('#engineering.simple'), true);
  for (const hidden of ['#eng-format', '#eng-layout', '#eng-library', '#eng-width', '#eng-canvas', '[data-panel=notes]'])
    assert.equal(await page.isVisible(hidden), false, hidden);
  assert.match(await page.innerText('#eng-pack-note'), /游戏原声|资源包/);
  assert.equal(await page.innerText('#eng-export'), '导出到游戏');
  await shot('22-放进游戏首屏');
  await click(guide + ' [data-guide=skip]');
  await stage('2');
  const restored = join(profile, '山谷来信-交付包.zip');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, restored);
  await click('#eng-export');
  await stage('3');
  // The sample is larger than one structure block, so it ships as pieces.
  const restoredNames = Object.keys(unzipSync(readFileSync(restored)));
  assert.ok(restoredNames.some((name) => /^structure\.(nbt|zip)$/.test(name)), restoredNames.join());
  assert.match(await page.innerText('#eng-delivered'), /structure\.(nbt|zip)/);
  await shot('23-放进游戏导出后');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.locator('#engineering').waitFor({ state: 'hidden' });
  assert.equal(readFileSync(originalPath, 'utf8'), original);
  assert.deepEqual(errors, []);
  writeFileSync(
    join(evidence, '交付文件.json'),
    JSON.stringify(
      {
        sample: restoredNames.sort(),
      },
      null,
      2,
    ),
  );
  console.log(
    'PASS: 4 课，导入确认卡与放进游戏首屏，写音、播放和撤销，重开及已有工程，真实 ZIP、窄窗、跳过恢复及偏好。',
  );
} catch (error) {
  const page = await app.firstWindow();
  await page.screenshot({ path: join(evidence, '未通过时界面.png'), animations: 'disabled' });
  console.error({
    errors,
    panel: await page.locator('#onboarding-panel').textContent(),
    dialogs: await page.locator('dialog[open]').allTextContents(),
  });
  throw error;
} finally {
  await app.close();
}
