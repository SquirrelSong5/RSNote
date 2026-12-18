// Run from app with node tests/save.ts. Compile in isolation from running clients.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { launchElectron } from './headless.ts';
import { compile } from '../scripts/compile.ts';
import { blank, uid } from '../domain/score.js';
import { serialize } from '../native/storage.js';

const dir = mkdtempSync(resolve('.save-test-'));
const profile = join(dir, 'profile');
const a = join(dir, 'A.rsn'),
  b = join(dir, 'B.rsn');
const bytes = (file: string) => readFileSync(file, 'utf8');
const score = (file: string) => JSON.parse(bytes(file)).project;
const source = serialize({
  format: 'RSNote-prototype-1',
  project: { ...blank(), revision: uid(), name: '同名工程' },
});
writeFileSync(a, source);
mkdirSync(profile);
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
writeFileSync(
  join(dir, 'package.json'),
  JSON.stringify({ type: 'module', main: 'native/main.js' }),
);
compile(dir);
const app = await launchElectron({ source: dir, profile });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  const alerts: string[] = [],
    errors: string[] = [];
  let dismissed = Promise.resolve();
  page.on('dialog', (d) => {
    alerts.push(d.message());
    dismissed = d.dismiss();
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }) => {
    Object.assign(globalThis, { calls: 0 });
    dialog.showSaveDialog = async () => {
      const g = globalThis as any;
      g.calls++;
      const filePath = g.next;
      g.next = undefined;
      return { canceled: !filePath, filePath };
    };
  });
  const target = (path: string) =>
    app.evaluate((_, path) => {
      (globalThis as any).next = path;
    }, path);
  const count = () => app.evaluate(() => (globalThis as any).calls);
  const click = (id: string) => page.click('[data-a="' + id + '"]');
  const menu = async (id: string) => {
    await click('menu:0');
    await click(id);
  };
  const press = (key: string) => page.keyboard.press(key);
  const edit = async (name: string) => {
    await menu('rename');
    await page.fill('#text', name);
    await press('Enter');
    await page.waitForSelector('#text', { state: 'hidden' });
  };
  const flush = async () => {
    // The main process queues preferences behind save, including its native dialog and bind.
    await page.evaluate(() => (window.desktop as any).preferences('get'));
    await dismissed;
    // Let the renderer finish its save continuation after a modal alert.
    await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => done())));
  };
  const save = async (dialogs: number, key = 'Control+s') => {
    if (key === 'save' || key === 'saveas') await menu(key);
    else await press(key);
    await flush();
    assert.equal(await count(), dialogs, key);
  };
  await page.waitForSelector('#entries [data-a=open]');
  const chooser = page.waitForEvent('filechooser');
  await click('open');
  await (await chooser).setFiles(a);
  await page.waitForSelector('#grid');
  await edit('打开后保存');
  await save(0);
  assert.equal(score(a).name, '打开后保存');
  assert.equal(bytes(a + '.bak'), source);

  const savedA = bytes(a);
  await edit('另存副本');
  await target(b);
  await save(1, 'Control+Shift+s');
  assert.equal(score(b).name, '另存副本');
  await edit('仅改副本');
  await save(1, 'save');
  assert.equal(score(b).name, '仅改副本');
  assert.equal(bytes(a), savedA);
  await press('Control+z');
  await page.locator('#toast').filter({ hasText: '撤销' }).waitFor();
  await save(1, 'Meta+s');
  assert.equal(score(b).name, '另存副本');
  await edit('取消后继续');
  await save(2, 'Meta+Shift+s');
  assert.equal(score(b).name, '另存副本');
  assert.doesNotMatch(await page.innerText('#session'), /文件已保存/);
  await save(2);
  assert.equal(score(b).name, '取消后继续');
  await edit('失败后继续');
  const bad = join(dir, 'folder.rsn');
  mkdirSync(bad);
  await target(bad);
  await save(3, 'saveas');
  assert.match(alerts.shift() || '', /工程文件保存失败/);
  assert.doesNotMatch(await page.innerText('#session'), /文件已保存/);
  assert.equal(score(b).name, '取消后继续');
  await save(3);
  assert.equal(score(b).name, '失败后继续');
  assert.equal(bytes(a), savedA);
  const home = async () => {
    await menu('home');
    await page.waitForSelector('#recent button');
  };
  const recent = async (path: string, draft = false) => {
    const id = await page.evaluate(
      async ({ path, draft }) =>
        (await (window.desktop as any).recent()).find(
          (row: any) => row.path === path && !!row.draft === draft,
        )?.id,
      { path, draft },
    );
    assert.ok(id);
    await click('recent:' + id);
    await page.waitForSelector('#grid');
  };
  const earlier = new Date(2024, 11, 3, 12, 45);
  utimesSync(b, earlier, earlier);
  await home();
  const fileStamp = page.locator('#recent button').filter({ hasText: '失败后继续' }).locator('time');
  const fileTime = await fileStamp.getAttribute('datetime');
  assert.match(await fileStamp.innerText(), /修改 .*12:45/);
  assert.equal(fileTime, statSync(b).mtime.toISOString());
  await recent(b);
  await page.waitForTimeout(800);
  assert.doesNotMatch(await page.innerText('#session'), /草稿|暂存/);
  await edit('最近副本');
  await save(3);
  assert.equal(score(b).name, '最近副本');
  await edit('未提交的草稿');
  await page.locator('#session').filter({ hasText: '更改已暂存' }).waitFor();
  assert.equal(score(b).name, '最近副本');
  await home();
  const recovery = page.locator('#recent button').filter({ hasText: '恢复版' }).filter({ hasText: '未提交的草稿' });
  assert.equal(await recovery.locator('span').textContent(), '未提交的草稿');
  const shots = mkdtempSync(resolve('test-output/recent-files-'));
  await page.locator('#recent').screenshot({ path: join(shots, 'recent.png') });
  await page.locator('#all-projects').click();
  await page.locator('#project-list').screenshot({ path: join(shots, 'all.png') });
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#recent button').filter({hasText: '最近副本'}).locator('time').getAttribute('datetime'), statSync(b).mtime.toISOString());
  await recent(b, true);
  await save(3);
  assert.equal(score(b).name, '未提交的草稿');
  assert.equal(bytes(a), savedA);
  const savedB = bytes(b);
  await home();
  await recent(a);
  await edit('返回原件');
  await save(3);
  assert.equal(score(a).name, '返回原件');
  assert.equal(bytes(b), savedB);
  await edit('冲突保留');
  const external = JSON.parse(bytes(a));
  external.project.name = '磁盘新内容';
  external.project.revision = uid();
  writeFileSync(a, serialize(external));
  await save(3);
  assert.match(alerts.shift() || '', /外部修改/);
  assert.equal(score(a).name, '磁盘新内容');
  assert.doesNotMatch(await page.innerText('#session'), /文件已保存/);
  const c = join(dir, 'C.rsn');
  await target(c);
  await save(4, 'Control+Shift+s');
  assert.equal(score(c).name, '冲突保留');
  await home();
  await click('new');
  await page.click('#game [data-choice="26.1.2"]');
  await page.check('#offline');
  await page.click('dialog [type=submit]');
  await page.waitForSelector('#grid');
  await edit('新工程');
  await save(5);
  const d = join(dir, 'D.rsn');
  await target(d);
  await save(6);
  assert.equal(score(d).name, '新工程');
  await edit('再次保存');
  await save(6);
  assert.equal(score(d).name, '再次保存');

  const lastD = bytes(d);
  const drop = async (path: string, virtual = false) => {
    await page.evaluate(() => {
      const input = document.createElement('input');
      input.type = 'file';
      input.id = 'drop-test';
      document.body.append(input);
    });
    await page.setInputFiles('#drop-test', path);
    await page.evaluate((virtual) => {
      const input = document.querySelector<HTMLInputElement>('#drop-test')!;
      const dataTransfer = new DataTransfer();
      const file = input.files![0];
      dataTransfer.items.add(virtual ? new File([file], file.name) : file);
      input.remove();
      document.body.dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }),
      );
    }, virtual);
    await page.waitForSelector('#studio:not([inert])');
  };
  await drop(b);
  await edit('真实文件拖入');
  await save(6);
  assert.equal(score(b).name, '真实文件拖入');
  assert.equal(bytes(d), lastD);
  const beforeDrop = bytes(b);
  await drop(d + '.bak');
  await edit('备份只读');
  await save(7);
  assert.equal(score(d + '.bak').name, '新工程');
  const fake = JSON.parse(bytes(b));
  fake.project.path = d;
  fake.project.name = 'D';
  const file = join(dir, 'fake.rsn');
  writeFileSync(file, JSON.stringify(fake));
  await drop(file, true);
  await edit('内存文件');
  await save(8);
  assert.equal(bytes(b), beforeDrop);
  assert.equal(bytes(d), lastD);
  assert.equal(bytes(file), JSON.stringify(fake));
  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = async () => {
      (globalThis as any).calls++;
      await new Promise((resolve) => setTimeout(resolve, 200));
      return { canceled: true, filePath: '' };
    };
  });
  await page.keyboard.down('Control');
  await page.keyboard.down('s');
  await page.keyboard.down('s');
  await page.keyboard.up('s');
  await press('s');
  await page.keyboard.up('Control');
  await flush();
  assert.equal(await count(), 9);
  console.log(
    'Save, Save As, undo, drafts, conflicts, switching, drops, cancel, failure, repeat OK',
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(alerts, []);
} finally {
  await app.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
