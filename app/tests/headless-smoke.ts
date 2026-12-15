import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launchBrowser, launchElectron } from './headless.ts';

mkdirSync('test-output', { recursive: true });
const profile = mkdtempSync(resolve('test-output/headless-'));
console.log(profile);
const browser = await launchBrowser();
try {
  const page = await browser.newPage();
  await page.setContent(
    '<label>Name <input></label><button onclick="document.querySelector(\'dialog\').showModal()">Open</button><dialog>Test</dialog>',
  );
  await page.click('input');
  await page.keyboard.type('RSNote');
  assert.equal(await page.inputValue('input'), 'RSNote');
  await page.click('button');
  assert.equal(await page.isVisible('dialog'), true);
  await page.screenshot({ path: join(profile, 'chrome.png') });
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('dialog'), false);
  assert.equal(await page.evaluate(() => !!navigator.clipboard), false);
} finally {
  await browser.close();
}

const app = await launchElectron({ profile });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.waitForSelector('#entries [data-a=open]');
  const chooser = page.waitForEvent('filechooser');
  await page.click('#entries [data-a=open]');
  await (await chooser).setFiles([]);
  await page.click('[data-a=new]');
  await page.waitForSelector('dialog[open] #new-name');
  await page.click('#new-name');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Quiet');
  assert.equal(await page.inputValue('#new-name'), 'Quiet');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'new-name');
  assert.equal(await page.evaluate(() => !!navigator.clipboard), false);
  await page.screenshot({ path: join(profile, 'electron.png') });
  const result = await app.evaluate(async ({ app, BrowserWindow, dialog, shell }) => {
    const [win] = BrowserWindow.getAllWindows();
    if (
      !win.webContents.isOffscreen() ||
      win.show !== win.showInactive ||
      ![dialog.showOpenDialog, dialog.showSaveDialog, dialog.showMessageBoxSync].every((fn) =>
        Object.is(fn, shell.openExternal),
      )
    )
      throw Error('Missing hidden adapter');
    win.show();
    win.showInactive();
    if (!app.emit('second-instance', {} as Electron.Event, [], '', {}))
      throw Error('Missing second-instance handler');
    const blocked: string[] = [];
    for (const fn of [
      () => dialog.showOpenDialog({}),
      () => dialog.showSaveDialog({}),
      () => dialog.showMessageBoxSync({ message: 'Test' }),
    ]) {
      try {
        await fn();
      } catch (e) {
        blocked.push(String(e));
      }
    }
    return {
      visible: win.isVisible(),
      muted: win.webContents.isAudioMuted(),
      offscreen: win.webContents.isOffscreen(),
      profile: app.getPath('userData'),
      blocked,
    };
  });
  assert.deepEqual(
    { ...result, blocked: result.blocked.length },
    { visible: false, muted: true, offscreen: true, profile, blocked: 3 },
  );
  for (const message of result.blocked) assert.match(message, /Unexpected native UI/);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'new-name');
  await page.keyboard.type('!');
  assert.equal(await page.inputValue('#new-name'), 'Quiet!');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog', { state: 'hidden' });
  assert.deepEqual(errors, []);
  console.log(result);
} finally {
  await app.close();
}
