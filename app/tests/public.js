import { launchElectron, pickVersion, showAllTargets } from './headless.ts';
import { resolve, join } from 'node:path';
import { mkdtempSync, mkdirSync, readFileSync, existsSync, copyFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { requireHostedDesktop } from './isolated.ts';
requireHostedDesktop('Packaged Electron');
mkdirSync('test-output/shots', { recursive: true });
const profile = mkdtempSync(resolve('test-output/public-'));
const mac = process.platform === 'darwin';
const executablePath = resolve(
  process.env.RSNOTE_DIST || (mac ? 'release/RSNote.app' : 'release/RSNote-win-x64'),
  mac ? 'Contents/MacOS/RSNote' : 'RSNote.exe',
);
const app = await launchElectron({ executablePath, profile });
try {
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', async (d) => {
    errors.push(d.message());
    await d.accept();
  });
  page.setDefaultTimeout(process.env.CI ? 30000 : 8000);
  const click = (action) =>
    page
      .locator('[data-a="' + action + '"]')
      .first()
      .click();
  const shot = async (id) => {
    await page.waitForTimeout(220);
    await page.screenshot({ path: 'test-output/shots/' + id + '.png', scale: 'css' });
  };
  await page.waitForSelector('[data-a=new]');
  // [data-a=new] is static HTML; the showcase module fills the title after it loads.
  await page.locator('.feature h2', { hasText: '山谷来信' }).waitFor();
  assert.equal(await page.locator('.feature h2').innerText(), '山谷来信');
  assert.equal(await page.locator('#entries .entry').count(), 2);
  await app.evaluate(({ dialog, shell }, directory) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] });
    shell.openExternal = async (url) => {
      globalThis.repo = url;
    };
    shell.showItemInFolder = (file) => {
      globalThis.revealed = file;
    };
    shell.openPath = async (path) => {
      globalThis.opened = path;
      return '';
    };
  }, profile);
  await page.click('#settings');
  await page.waitForSelector('#pref-version:not(:empty)');
  await shot('软件设置');
  await page.uncheck('#pref-auto');
  await page.click('#pref-choose');
  await page.waitForFunction(
    (dir) => document.querySelector('#pref-path').textContent === dir,
    profile,
  );
  await page.click('#pref-folder');
  await page.click('[data-look=light]');
  await page.click('[data-look=dark]');
  await click('dismiss');
  assert.equal(await app.evaluate(() => globalThis.opened), profile);
  assert.ok(!(await page.locator('body').innerText()).includes('↗'));
  await shot('公开版首页');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('.feature').hover({ position: { x: 90, y: 180 } });
  await page.waitForSelector('#landscape canvas[data-motion=on]');
  await page.click('#listen');
  await page.waitForFunction(() =>
    /^00:(0[1-9]|[1-3]\d) \//.test(document.querySelector('#sample-time').textContent),
  );
  await page.locator('.feature').hover({ position: { x: 250, y: 310 } });
  await shot('原创试听');
  await page.click('#listen');
  assert.equal(await page.locator('#listen').getAttribute('aria-label'), '继续');
  const progress = () => page.locator('#sample-progress').evaluate((e) => e.style.transform);
  const paused = await progress();
  await page.waitForTimeout(180);
  assert.equal(await progress(), paused);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.click('#listen');
  await page.waitForFunction(
    (p) => document.querySelector('#sample-progress').style.transform !== p,
    paused,
  );
  await page.waitForSelector('#landscape canvas[data-motion=off]');
  await click('sample');
  await page.waitForSelector('#grid');
  assert.equal(await page.locator('.rail .cube').count(), 8);
  assert.equal(await page.locator('#listen').getAttribute('aria-pressed'), 'false');
  // The home page has no CLI entry; AI help lives in 帮助 (menu:3).
  await click('menu:3');
  await click('patch');
  await showAllTargets(page);
  for (const target of ['claude', 'cursor', 'agents', 'codex']) {
    await page.click('#skill-target [data-choice=' + target + ']');
    await page.waitForFunction(() => !document.querySelector('#skill-target').inert);
  }
  await shot('通用Skill');
  await click('dismiss');
  await click('home');
  await page.waitForSelector('[data-a=new]');
  // An untouched sample is not a project of the user's.
  assert.equal(await page.locator('#recent button').count(), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(await page.locator('#home [data-a=game]').count(), 0);
  await click('new');
  await page.waitForSelector('#version-pick');
  assert.equal(await page.inputValue('#version-pick'), '');
  assert.ok(await page.isDisabled('dialog [type=submit]'));
  const longName = '山谷回声 · 木琴与钟琴的二重奏 · 第二乐章 · 低音与和声修改版';
  await page.fill('#new-name', longName);
  await page.fill('#version-pick', '26.1.2');
  assert.equal(await page.locator('#game button').count(), 1);
  await shot('选择游戏版本');
  await pickVersion(page);
  await page.check('#offline');
  await page.click('dialog [type=submit]');
  await page.waitForSelector('#grid');
  await page.waitForFunction(() =>
    document.querySelector('#project').textContent.includes('26.1.2'),
  );
  const project = join(profile, 'version.rsn');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async (_, opts) => {
      globalThis.suggested = opts.defaultPath;
      return { filePath };
    };
  }, project);
  await click('menu:0');
  await click('locate');
  await page.click('dialog [type=submit]');
  await page.waitForSelector('dialog', { state: 'hidden' });
  assert.ok((await app.evaluate(() => globalThis.suggested)).startsWith(profile));
  assert.equal(await app.evaluate(() => globalThis.revealed), project);
  await page.waitForTimeout(500);
  assert.equal(JSON.parse(readFileSync(project, 'utf8')).project.gameVersion, '26.1.2');
  await click('home');
  const row = page.locator('#recent button').filter({ hasText: '木琴与钟琴' });
  await row.waitFor();
  await page.waitForSelector('#invite');
  await shot('支持项目');
  await page.click('#invite .never');
  const checkPadding = async () => {
    await row.hover();
    const [left, right] = await row.evaluate((e) => {
      const rect = e.getBoundingClientRect();
      return [
        e.querySelector('svg').getBoundingClientRect().left - rect.left,
        rect.right - e.querySelector('small').getBoundingClientRect().right,
      ];
    });
    console.log('Recent project padding', left, right);
    assert.ok(Math.abs(left - 14) < 0.5 && Math.abs(right - 14) < 0.5);
  };
  await checkPadding();
  assert.ok(await page.isHidden('#toast'));
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await page.setViewportSize({ width: 1050, height: 690 });
  await checkPadding();
  assert.ok(await row.locator('span').evaluate((e) => e.scrollWidth > e.clientWidth));
  await shot('最近工程间距');
  await page.setViewportSize(size);
  await row.click();
  await page.waitForSelector('#grid');
  assert.match(await page.locator('#project').innerText(), /26\.1\.2/);
  await click('menu:3');
  await click('about');
  await page.click('dialog [data-repository]');
  await page.waitForTimeout(120);
  assert.equal(
    await app.evaluate(() => globalThis.repo),
    'https://github.com/SquirrelSong5/RSNote',
  );
  await click('dismiss');
  const copy = join(profile, 'copy.rsn');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ filePath });
  }, copy);
  await click('menu:0');
  await click('saveas');
  await page
    .locator('#session')
    .filter({ hasText: /^已保存 \d{2}:\d{2}$/ })
    .waitFor();
  assert.ok(existsSync(copy));
  await click('menu:0');
  await click('locate');
  await page.waitForFunction(() => document.querySelector('#popup').hidden);
  await page.waitForTimeout(150);
  assert.equal(await app.evaluate(() => globalThis.revealed), copy);
  await click('home');
  await page.waitForSelector('[data-a=new]');
  await click('sample');
  await page.waitForSelector('#grid');
  await click('play');
  await page.waitForTimeout(350);
  await click('play');
  await shot('内置音色试听');
  assert.equal(await page.locator('.rail .cube').count(), 8);
  const path = join(profile, 'mix.wav');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ filePath });
  }, path);
  await click('menu:0');
  await click('export');
  await page.selectOption('#format', 'wav');
  await page.click('dialog button[type=submit]');
  await page.waitForSelector('dialog', { state: 'hidden' });
  assert.ok(
    readFileSync(path)
      .subarray(44)
      .some((x) => x),
  );
  // The rail is narrow by default, so the track menu opens with a right click.
  const trackMenu = (r) => page.locator(`#trackList [data-r="${r}"] .rail`).click({ button: 'right' });
  await trackMenu(0);
  await page.locator('#popup [data-a=group]').click();
  await page.fill('#text', '旋律组');
  await shot('新建分组');
  await page.click('dialog [type=submit]');
  await trackMenu(2);
  await page.click('#popup [data-a="togroup:0"]');
  await click('fold:0');
  assert.equal(await page.locator('.rail .cube').count(), 6);
  await click('fold:0');
  await click('groupmute:0');
  assert.equal(await page.locator('.lane .ms.on').count(), 2);
  await click('groupmute:0');
  await click('arrange');
  await click('menu:0');
  const chooser = page.waitForEvent('filechooser');
  await page.click('#popup [data-a=import]');
  await (await chooser).setFiles(path);
  await page.waitForSelector('#refwave');
  await click('referenceOptions');
  assert.ok(await page.isVisible('#popup [data-a=reference]'));
  await page.keyboard.press('Escape');
  await click('mode:mix');
  await page.mouse.move(20,300);
  await page.hover('#transport [data-a="mode:mix"]');
  await page.waitForSelector('#hint:popover-open');
  assert.match(await page.innerText('#hint'), /编曲和原曲/);
  assert.equal(await page.locator('[title]').count(), 0);
  await shot('原曲与分组');
  await click('collapse');
  await click('mode:ref');
  assert.equal(await page.locator('[data-a="mode:ref"]').getAttribute('aria-pressed'), 'true');
  await click('collapse');
  await click('write');
  await click('menu:2');
  await click('beat');
  const originalSize =
    page.viewportSize() ||
    (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })));
  for (const width of [1020, 1120, 1150, 1241, 1381, 1440, 1441, 1536, 1537, 1650]) {
    await page.setViewportSize({ width, height: 760 });
    const delta = await page.evaluate(
      () =>
        document.querySelector('#transport [data-a=more]').getBoundingClientRect().right -
        innerWidth,
    );
    console.log('Toolbar end', width, delta);
    assert.ok(delta <= 0);
  }
  await page.setViewportSize(originalSize);
  await click('arrange');
  await click('home');
  await page.waitForSelector('#recent button');
  await page.locator('#recent button').first().click();
  await page.waitForSelector('#refwave');
  await click('groupoptions:0');
  await page.click('#popup [data-a="groupname:0"]');
  await page.fill('#text', '编曲');
  await page.click('dialog [type=submit]');
  await page.locator('.group-rail').filter({ hasText: '编曲' }).waitFor();
  await click('groupoptions:0');
  await page.click('#popup [data-a="ungroup:0"]');
  await page.waitForSelector('.group-rail', { state: 'detached' });
  assert.equal(await page.locator('.rail .cube').count(), 8);
  await click('home');
  await page.waitForSelector('[data-a=new]');
  if (existsSync('test-output/official/versions/26.1.2.json')) {
    mkdirSync(join(profile, 'versions'), { recursive: true });
    copyFileSync(
      'test-output/official/versions/26.1.2.json',
      join(profile, 'versions/26.1.2.json'),
    );
    await click('new');
    await pickVersion(page);
    await page.waitForSelector('#offline-row', { state: 'hidden' });
    await shot('官方缓存');
    await page.click('dialog [type=submit]');
    await page.waitForSelector('#grid');
    assert.match(await page.locator('#project').innerText(), /26\.1\.2/);
    await click('home');
    await page.locator('#file').setInputFiles(project);
    await page.waitForSelector('#grid');
    assert.match(await page.locator('#project').innerText(), /26\.1\.2/);
  }
  assert.deepEqual(errors, []);
  console.log('public first launch, assets, skill targets, playback, WAV OK');
} finally {
  await app.close();
}
