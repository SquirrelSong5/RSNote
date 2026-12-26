// 速度和拍号：2/4 到 8/4 直接选，已有工程的拍号照样选中，只改速度时不动它。
// 隐藏离屏静音 Electron、临时配置和合成工程。用法：在 app 下 npm run compile 后 node tests/tempo-ui.ts
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launchElectron } from './headless.ts';
import { Drafts } from '../native/storage.js';
import { blank, uid } from '../domain/score.js';

mkdirSync('test-output', { recursive: true });
const profile = mkdtempSync(resolve('test-output/tempo-ui-'));
console.log(profile);
const project = { ...blank(), name: '七拍子', revision: uid(), gameVersion: '1.21.9', meter: 7 };
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: profile, auto: false }));
await new Drafts(join(profile, 'drafts')).write({ format: 'RSNote-prototype-1', schema: 1, project, view: {} });
const app = await launchElectron({ profile });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.click('[data-a="recent:' + project.id + '"]');
  const saved = () =>
    page.evaluate(async () => {
      const { state } = await import('./session.js' as string);
      return [state.p.bpm, state.p.meter];
    });
  const open = async () => {
    await page.click('[data-a="menu:1"]');
    await page.click('#popup [data-a=tempo]');
    await page.waitForSelector('dialog[open] [name=meter]');
  };
  const apply = async () => {
    await page.click('dialog [type=submit]');
    await page.waitForSelector('dialog[open]', { state: 'hidden' });
  };
  const chosen = () => page.inputValue('[name=meter]:checked');

  await open();
  assert.deepEqual(
    (await page.locator('dialog .segmented label').allInnerTexts()).map((x) => x.trim()),
    ['2/4', '3/4', '4/4', '5/4', '6/4', '7/4', '8/4'],
  );
  assert.equal(await chosen(), '7');
  await page.locator('dialog[open]').screenshot({ path: join(profile, 'dialog.png') });
  await page.fill('#bpm', '90');
  await apply();
  assert.deepEqual(await saved(), [90, 7]);

  for (const meter of [2, 3, 4, 5, 6, 8]) {
    await open();
    await page.getByText(meter + '/4', { exact: true }).click();
    await apply();
    assert.deepEqual(await saved(), [90, meter]);
  }
  // 方向键也能选。
  await open();
  assert.equal(await chosen(), '8');
  await page.focus('[name=meter]:checked');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await chosen(), '7');
  await apply();
  await page.click('[data-a=undo]');
  assert.deepEqual(await saved(), [90, 8]);

  await page.setViewportSize({ width: 480, height: 660 });
  await open();
  const fits = await page.locator('dialog .dbody').evaluate((el) => el.scrollWidth <= el.clientWidth);
  await page.screenshot({ path: join(profile, 'narrow.png') });
  assert.ok(fits, '窄窗口里拍号超出弹窗');
  assert.deepEqual(errors, []);
  console.log('速度和拍号校验通过');
} finally {
  await app.close();
}
