import { sketch } from './legacy.js';
import { answerAsk, launchElectron, useTestMedia, showAllTargets } from './headless.ts';
import { resolve, join } from 'node:path';
import {
  existsSync,
  readFileSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { readNbs } from '../domain/codecs.js';
import { all, uid } from '../domain/score.js';
import { requireHostedDesktop } from './isolated.ts';
requireHostedDesktop('Packaged Electron');
mkdirSync('test-output/shots', { recursive: true });
const profile = mkdtempSync(resolve('test-output/package-'));
const executablePath = resolve(process.env.RSNOTE_DIST || 'release/RSNote-win-x64', 'RSNote.exe');
useTestMedia(profile);
const rsn = join(profile, 'test.rsn'),
  proposal = join(profile, 'change.rsnp');
const errors = [],
  dialogs = [];
async function launch() {
  const app = await launchElectron({
    executablePath,
    profile,
    timeout: 16000,
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.log(e.stack);
  });
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    console.log(d.message());
    d.accept();
  });
  await app.evaluate(({ dialog }, dir) => {
    dialog.showSaveDialog = async (_, opts) => ({
      filePath: dir + '/test.' + opts.filters[0].extensions[0],
    });
  }, profile);
  const click = (a) =>
    page
      .locator('[data-a="' + a + '"]')
      .first()
      .click();
  const shot = async (n) => {
    await page.mouse.move(400, 12);
    await page.waitForTimeout(150);
    await page.screenshot({ path: 'test-output/shots/' + n + '.png', scale: 'css' });
  };
  const load = async (path) => page.locator('#file').setInputFiles(path);
  return { app, page, click, shot, load };
}
async function wait(f) {
  for (let n = 0; n < 120; n++) {
    if (f()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw Error('timeout ' + f);
}
const saved = () => JSON.parse(readFileSync(rsn, 'utf8')).project;
const a = await launch();
try {
  const { page, click, shot, load } = a;
  console.log(
    profile,
    await a.app.evaluate(({ app }) => [app.isPackaged, app.getPath('userData')]),
  );
  await page.waitForSelector('[data-a=new]');
  await shot('桌面首页');
  const legacy = join(profile, 'legacy.rsn');
  writeFileSync(
    legacy,
    JSON.stringify({ format: 'RSNote-prototype-1', project: { ...sketch(), revision: uid() } }),
  );
  await load(legacy);
  await page.waitForSelector('#grid');
  assert.equal(await page.locator('.rail .cube').count(), 4);
  // AI help lives in 帮助 (menu:3), not on the home page.
  await click('menu:3');
  await click('patch');
  await showAllTargets(page);
  await page.click('#skill-target [data-choice=codex]');
  await page.click('dialog button[type=submit]');
  await page.getByRole('button', { name: '已安装', exact: true }).waitFor();
  assert.equal(
    readFileSync(join(profile, 'codex/skills/rsnote/SKILL.md'), 'utf8'),
    readFileSync('skills/rsnote/SKILL.md', 'utf8'),
  );
  await shot('命令行与Skill');
  await click('dismiss');
  await click('menu:0');
  await click('saveas');
  await wait(() => existsSync(rsn));
  assert.equal(all(saved()).length, 70);
  execFileSync(resolve(executablePath, '../bin/rsnote.exe'), [
    'propose',
    rsn,
    '--track',
    '1',
    '--start',
    '0',
    '--end',
    '2',
    '--shift',
    '1',
    '--voice',
    'flute',
    '--out',
    proposal,
  ], { windowsHide: true, env: { ...process.env, RSNOTE_PROFILE: profile } });
  await load(proposal);
  await click('before');
  await click('play');
  await page.waitForTimeout(310);
  await click('after');
  await click('play');
  await shot('外部试改');
  await click('accept');
  await click('menu:0');
  await click('save');
  await wait(() => existsSync(rsn + '.bak') && all(saved())[0].t === 1);
  assert.equal(all(saved())[0].i, 2);
  await load(proposal);
  await answerAsk(page, /这个文件打不开。工程版本不一致/);
  await click('undo');
  await click('menu:0');
  await click('save');
  await wait(() => all(saved())[0].t === 0);
  await click('solo:3');
  await click('menu:0');
  await click('export');
  await page.selectOption('#format', 'nbs');
  await page.check('#audible');
  await page.click('dialog button[type=submit]');
  const nbs = join(profile, 'test.nbs');
  await wait(() => existsSync(nbs));
  assert.equal(readNbs(readFileSync(nbs)).flatMap((r) => r.ns).length, 10);
  const lrc = join(profile, 'test.lrc');
  writeFileSync(lrc, '[00:00.10]第一句\n[00:02.20]第二句');
  await load(lrc);
  await page.waitForSelector('.lyric');
  await page.setViewportSize({ width: 1050, height: 680 });
  await shot('小屏歌词');
  await click('add');
  await page.click('#popup [data-a=addtrack]');
  await page.click('[data-sound="19"]');
  await page.click('dialog button[type=submit]');
  await page.waitForSelector('[data-r="4"]');
  await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await wait(() => page.isClosed());
  console.log('package save, backup, CLI, stale patch, undo, solo-only NBS, LRC and close OK');
} finally {
  if (!a.page.isClosed()) await a.app.close();
}
await new Promise((r) => setTimeout(r, 1000));
const b = await launch();
try {
  await b.page.click('#recent button');
  await b.page.waitForSelector('[data-r="4"]');
  assert.equal(await b.page.locator('.lyric').count(), 2);
  // The track name's hint carries the instrument.
  assert.match(await b.page.locator('[data-r="4"] .name b').getAttribute('data-tip'), /氧化铜号/);
  await b.shot('重启恢复');
  await b.click('home');
  await b.page.waitForSelector('[data-a=new]');
  if (await b.page.locator('[data-a=sample]').count()) {
    await b.click('sample');
    await b.page.waitForSelector('#grid');
    await b.shot('山谷来信写音');
    await b.click('arrange');
    await b.shot('山谷来信编排');
  }
  console.log('restart recovery and demo OK');
  assert.deepEqual(errors, []);
  assert.deepEqual(dialogs, []);
} finally {
  await b.app.close();
}
