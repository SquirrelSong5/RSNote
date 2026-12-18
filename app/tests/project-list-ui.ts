// Run from app with node tests/project-list-ui.ts. Hidden Electron, temporary profile.
// Removing a project from the list is optimistic and keeps the dialog height.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launchElectron } from './headless.ts';
import { compile } from '../scripts/compile.ts';
import { blank, uid } from '../domain/score.js';
import { serialize } from '../native/storage.js';
import { registerProject } from '../native/library.js';

const dir = mkdtempSync(resolve('.project-list-test-'));
const profile = join(dir, 'profile');
mkdirSync(profile);
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', main: 'native/main.js' }));
const files: string[] = [];
for (let i = 1; i <= 14; i++) {
  const path = join(dir, `工程${String(i).padStart(2, '0')}.rsn`);
  const name = `红石曲 ${String(i).padStart(2, '0')}`;
  writeFileSync(path, serialize({ format: 'RSNote-prototype-1', project: { ...blank(), revision: uid(), name } }));
  await registerProject(profile, path, name);
  files.push(path);
}
compile(dir);
const shots = mkdtempSync(resolve('test-output/project-list-'));
const app = await launchElectron({ source: dir, profile });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.waitForSelector('#recent button');
  // Hold every removal until the test releases it; one chosen name fails.
  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as any)._invokeHandlers as Map<string, Function>;
    const real = handlers.get('forget');
    if (!real) throw Error('forget handler not found');
    const g = globalThis as any;
    g.gates = [];
    ipcMain.removeHandler('forget');
    ipcMain.handle('forget', (event, id, restore) =>
      new Promise((done, fail) => g.gates.push({ id, release: (ok: boolean) =>
        ok ? Promise.resolve(real(event, id, restore)).then(done, fail) : fail(Error('模拟写入失败')) })));
  });
  const release = (index: number, ok: boolean) =>
    app.evaluate((_, { index, ok }) => (globalThis as any).gates[index].release(ok), { index, ok });
  const homeNames = () => page.locator('#recent button span').allTextContents();
  const listNames = () => page.locator('#project-list .project-line b').allTextContents();

  await page.click('#all-projects');
  await page.waitForSelector('#project-list .project-line');
  const dialog = page.locator('dialog[open]');
  const height = (await dialog.boundingBox())!.height;
  assert.equal(await page.textContent('#project-total'), '14 个工程');
  await page.screenshot({ path: join(shots, 'before.png') });

  const remove = (name: string) =>
    page.locator('#project-list .project-line').filter({ hasText: name }).locator('[data-remove]').click();
  // Three removals in a row, none answered yet: all leave at once.
  await remove('红石曲 14');
  await remove('红石曲 13');
  await remove('红石曲 12');
  assert.equal(await page.textContent('#project-total'), '11 个工程');
  assert.ok(!(await listNames()).some((n) => /1[234]$/.test(n)));
  assert.ok(!(await homeNames()).some((n) => /1[234]$/.test(n)), 'home list follows the dialog');
  assert.ok(Math.abs((await dialog.boundingBox())!.height - height) < 0.5, "dialog keeps its height");
  assert.ok(await page.evaluate(() => document.activeElement?.matches('[data-remove]')), 'focus stays on the list');
  await page.screenshot({ path: join(shots, 'pending.png') });

  // The middle one fails: only it returns. The others stay removed.
  await release(1, false);
  await page.locator('#project-list .project-line').filter({ hasText: '红石曲 13' }).waitFor();
  assert.equal(await page.textContent('#toast'), '移除失败，已放回列表', 'no raw IPC error on screen');
  assert.equal(await page.textContent('#project-total'), '12 个工程');
  assert.ok(!(await listNames()).includes('红石曲 14'));
  assert.ok(!(await listNames()).includes('红石曲 12'));
  await release(0, true);
  await release(2, true);
  await page.waitForFunction(() => document.querySelector('#project-total')?.textContent === '12 个工程');
  await page.waitForTimeout(300);
  assert.deepEqual((await listNames()).filter((n) => /1[234]$/.test(n)), ['红石曲 13']);
  assert.ok(Math.abs((await dialog.boundingBox())!.height - height) < 0.5);
  await page.screenshot({ path: join(shots, 'after.png') });
  // Only the record goes; the files stay on disk.
  for (const f of files) assert.ok(existsSync(f));
  const kept = await page.evaluate(async () => (await (window as any).desktop.recent()).map((r: any) => r.name));
  assert.ok(!kept.includes('红石曲 14') && !kept.includes('红石曲 12') && kept.includes('红石曲 13'));
  assert.deepEqual(errors, []);
  console.log('project list ok', shots);
} finally {
  await app.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
