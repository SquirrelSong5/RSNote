import { launchElectron } from './headless.ts';
import { join, resolve } from 'node:path';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

import { requireHostedDesktop } from './isolated.ts';
requireHostedDesktop('Packaged Electron');
mkdirSync('test-output/shots', { recursive: true });
const profile = mkdtempSync(resolve('test-output/live-'));
const mac = process.platform === 'darwin';
const root =
  process.env.RSNOTE_DIST || resolve(mac ? 'release/RSNote.app' : 'release/RSNote-win-x64');
const cli = join(root, mac ? 'Contents/Resources/bin/rsnote' : 'bin/rsnote.exe');
const launch = () =>
  launchElectron({
    executablePath: join(root, mac ? 'Contents/MacOS/RSNote' : 'RSNote.exe'),
    profile,
  });
const run = (args, ops) =>
  JSON.parse(
    execFileSync(cli, [...args, '--json'], {
      windowsHide: true,
      env: { ...process.env, RSNOTE_PROFILE: profile },
      input: JSON.stringify(ops ?? []),
      encoding: 'utf8',
    }),
  );
const file = (dir) => {
  const d = join(profile, dir);
  mkdirSync(d);
  return join(d, '乐谱.rsn');
};
const a = file('钢琴练习'),
  b = file('翻奏'),
  copy = file('工作副本');
let rev;
const change = (...ops) =>
  (rev = run(['edit', a, '--ops', '-', '--revision', rev, '--in-place'], ops).revision);
const errors = [];
let app = await launch();
try {
  const p = await app.firstWindow();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => {
    if (d.type() !== 'confirm') errors.push(d.message());
    void d.accept();
  });
  p.setDefaultTimeout(process.env.CI ? 30000 : 9000);
  await p.waitForSelector('#entries button');
  await p.waitForTimeout(350);
  const args = ['new', '--game', '26.1.2', '--name', '冬夜', '--out', a];
  run([...args, '--dry-run']);
  assert.equal(await p.locator('#recent button').count(), 0);
  rev = run(args).revision;
  await p.waitForSelector('#grid');
  assert.ok((await p.innerText('#project')).includes('冬夜'));
  await p.click('[data-a=home]');
  await p.waitForSelector('#recent button');
  run(['edit', a, '--ops', '-', '--out', b], [{ op: 'project', name: '星河' }]);
  await p.waitForFunction(() => document.querySelectorAll('#recent button').length === 2);
  await p.click('#all-projects');
  assert.equal(await p.locator('.project-line').count(), 2);
  await p.waitForTimeout(300);
  await p.screenshot({ path: 'test-output/shots/全部工程.png', scale: 'css' });
  await p.fill('#project-search', '钢琴练习');
  assert.equal(await p.locator('.project-line').count(), 1);
  await p.click('[data-open]');
  await p.waitForSelector('#grid');
  const active = async (name) =>
    p.waitForFunction(
      (name) => document.querySelector('#project').textContent.includes(name),
      name,
    );
  const t = Date.now();
  change(
    { op: 'project', name: '冬夜 · 前奏' },
    { op: 'track.set', track: 1, name: '旋律' },
    { op: 'note.add', track: 1, t: 4, k: 12, voice: 'flute', a: 0.7 },
  );
  await active('冬夜 · 前奏');
  console.log('External write to UI in ms', Date.now() - t);
  await p.waitForSelector('#grid [data-n]');
  await p.screenshot({ path: 'test-output/shots/实时同步.png', scale: 'css' });
  await p.click('[data-a="mute:0"]');
  await active('*');
  change({ op: 'project', name: '冬夜 · 第二版' });
  await p.waitForSelector('#sync-notice');
  assert.ok((await p.innerText('#project')).includes('前奏'));
  await p.screenshot({ path: 'test-output/shots/同步保护.png', scale: 'css' });
  await p.evaluate(() => {
    const confirm = window.confirm;
    window.confirm = (message) => {
      window.confirm = confirm;
      if (!message.includes('用文件里的内容')) throw Error(message);
      document.body.dataset.syncConfirmed = 'yes';
      return true;
    };
  });
  await p.click('#sync-read');
  await active('第二版');
  assert.equal(await p.getAttribute('body', 'data-sync-confirmed'), 'yes');
  await p.click('[data-a=undo]');
  await active('前奏');
  await p.waitForSelector('#sync-notice', { state: 'hidden' });
  change({ op: 'project', name: '冬夜 · 尾声' });
  await p.waitForSelector('#sync-notice');
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = async () => ({ filePath: path });
  }, copy);
  await p.click('#sync-copy');
  await p.waitForSelector('#sync-notice', { state: 'hidden' });
  assert.equal(run(['inspect', a]).project, '冬夜 · 尾声');
  assert.equal(run(['inspect', copy]).project, '冬夜 · 前奏');
  await p.click('[data-a=home]');
  await p.waitForFunction(() => document.querySelectorAll('#recent button').length === 3);
  await app.close();
  change({ op: 'project', name: '冬夜 · 终稿' });
  app = await launch();
  const next = await app.firstWindow();
  await next.locator('#recent button').filter({ hasText: '终稿' }).click();
  await next.waitForSelector('#grid [data-n]');
  assert.deepEqual(errors, []);
  console.log(
    'Cross-directory CLI new, edit, independent copies, dry-run, conflict, undo, restart OK',
  );
} finally {
  await app.close();
}
