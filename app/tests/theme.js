import { _electron } from 'playwright-core';
import { mkdtempSync, mkdirSync, copyFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
mkdirSync('test-output/shots', { recursive: true });
const dir = mkdtempSync(resolve('test-output/theme-'));
copyFileSync('.local/media.json', join(dir, 'media.json'));
const executablePath = process.argv[2];
const options = executablePath
  ? { executablePath, args: ['--user-data-dir=' + dir] }
  : { args: ['.', '--user-data-dir=' + dir] };
const errors = [];
const app = await _electron.launch(options);
try {
  const p = await app.firstWindow();
  p.setDefaultTimeout(4500);
  p.on('pageerror', (e) => errors.push(e.message));
  const shot = async (name) => {
    await p.mouse.move(320, 200);
    await p.waitForTimeout(180);
    await p.screenshot({ path: 'test-output/shots/' + name + '.png', scale: 'css' });
  };
  await p.waitForSelector('[data-a=sample]');
  await shot('深色首页');
  await p.click('#home .theme-switch');
  assert.equal(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'light');
  await shot('浅色首页');
  await p.click('[data-a=sample]');
  await p.waitForSelector('#grid');
  await shot('浅色编辑器');
  await p.click('[data-a=add]');
  await shot('浅色音色');
  await p.keyboard.press('Escape');
  await p.click('header .theme-switch');
  await shot('深色编辑器');
  await p.click('header .theme-switch');
  await p.click('[data-a=home]');
  await p.waitForSelector('#recent button');
  assert.deepEqual(errors, []);
} finally {
  await app.close();
}
const reopened = await _electron.launch(options);
try {
  const p = await reopened.firstWindow();
  await p.waitForSelector('[data-a=sample]');
  assert.equal(await p.locator('html').getAttribute('data-theme'), 'light');
  console.log('Home, studio, picker and theme persistence OK');
} finally {
  await reopened.close();
}
