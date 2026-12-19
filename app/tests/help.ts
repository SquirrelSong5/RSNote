import { launchElectron } from './headless.ts';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { compile } from '../scripts/compile.ts';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/help-'));
console.log(dir);
const profile = join(dir, 'profile');
mkdirSync(profile);
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
copyFileSync('package.json', join(dir, 'package.json'));
compile(join(dir, '.build'));
const metadata = JSON.parse(readFileSync('package.json', 'utf8'));
const url = 'https://github.com/SquirrelSong5/RSNote';
assert.equal(metadata.repository.url, 'git+' + url + '.git');
const app = await launchElectron({ source: dir, profile });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const version = await app.evaluate(({ app, shell }) => {
    const requests: string[] = [];
    Object.assign(globalThis, { requests });
    shell.openExternal = async (url) => {
      requests.push(url);
    };
    return app.getVersion();
  });
  const requests = () => app.evaluate(() => (globalThis as any).requests);
  assert.equal(version, metadata.version);
  await page.context().setOffline(true);
  await page.click('[data-a=sample]');
  await page.waitForSelector('#grid');
  const press = (key: string) => page.keyboard.press(key);
  const open = async (action: string) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.click('[data-a="menu:3"]');
    await page.click('#popup [data-a=' + action + ']');
    await page.waitForSelector('dialog[open]');
  };
  const close = async () => {
    await press('Escape');
    await page.waitForSelector('dialog', { state: 'hidden' });
  };
  await press('v');
  await page.waitForSelector('[data-a=pointer].on');
  await press('Escape');
  await page.waitForSelector('[data-a=pencil].on');
  await page.waitForSelector('#toast', { state: 'hidden' });
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') await page.click('header .theme-switch');
    assert.equal(await page.getAttribute('html', 'data-theme'), theme);
    for (const action of ['help', 'about', 'feedback']) {
      await open(action);
      if (action === 'help') {
        assert.equal(await page.locator('.operation-help path[d="undefined"]').count(), 0);
        const keys = async (text: string) =>
          page
            .locator('.operation-help dl div')
            .filter({ hasText: text })
            .first()
            .locator('dd')
            .textContent();
        assert.equal(await keys('全曲条缩放'), 'Alt + 滚轮');
        assert.equal(await keys('临时框选'), 'Ctrl + 左键拖动');
        assert.equal(await keys('切换框选'), 'V');
        assert.equal(await keys('取消选择'), 'Esc');
        assert.equal(await keys('上下浏览'), '滚轮');
        assert.deepEqual(
          await page
            .locator('.operation-help dl div')
            .filter({ hasText: '左右平移' })
            .locator('dd')
            .allTextContents(),
          ['Shift + 滚轮', '横向滚轮'],
        );
        assert.deepEqual(
          await page
            .locator('.operation-help dl div')
            .filter({ hasText: '重做' })
            .first()
            .locator('kbd')
            .allTextContents(),
          [process.platform === 'darwin' ? '⌘' : 'Ctrl', 'Shift', 'Z'],
        );
      } else if (action === 'feedback') {
        await page.waitForSelector('.feedback-preview pre');
        const text = await page.textContent('.feedback-preview pre');
        assert.ok(text.startsWith('反馈类型：某一步用不了'), text);
        assert.ok(text.includes('软件版本：' + version), text);
        assert.match(text, /来自：桌面/);
        assert.ok(!text.includes(dir), text);
        assert.equal(await page.textContent('.feedback-log span'), '最近没有出错记录');
        assert.equal(await page.isDisabled('#feedback-log'), true);
        assert.equal(await page.textContent('dialog button[type=submit]'), '在 GitHub 提交');
      } else {
        assert.equal(await page.textContent('.about-brand span'), '软件版本 ' + version);
        assert.equal(await page.textContent('.about-game b'), 'Java 26.1.2');
        assert.equal(await page.textContent('.about-project span'), url.slice(8));
        assert.ok(
          await page
            .locator('.about-brand img')
            .evaluate((el: HTMLImageElement) => el.naturalWidth > 0),
        );
      }
      for (const [width, height] of [
        [1280, 900],
        [390, 620],
      ]) {
        await page.setViewportSize({ width, height });
        await page.screenshot({
          path: join(dir, action + '-' + theme + '-' + width + '.png'),
          animations: 'disabled',
        });
        assert.ok(
          await page.evaluate(() =>
            Array.from(
              document.querySelectorAll('dialog,.dbody,.operation-help dd,.about-project button,.feedback-note .segmented,.feedback-preview'),
            ).every((el) => {
              const r = el.getBoundingClientRect();
              return (
                r.left >= 0 &&
                r.right <= innerWidth &&
                el.scrollWidth <= el.clientWidth + 1 &&
                (!el.matches('dialog') ||
                  (r.top >= 0 && r.bottom <= innerHeight && el.scrollHeight <= el.clientHeight + 1))
              );
            }),
          ),
        );
      }
      if (action === 'help') {
        await press('Tab');
        await press('End');
        await page.waitForFunction(() => document.querySelector('.dbody').scrollTop > 0);
      }
      assert.deepEqual(await requests(), []);
      await close();
    }
  }
  // Simulate only the platform label, leaving the actual event handlers untouched.
  await page.evaluate(() => {
    document.documentElement.dataset.platform = 'darwin';
  });
  await open('help');
  const guide = await page.textContent('.operation-help');
  assert.match(guide, /保存工程⌘ \+ S/);
  assert.match(guide, /临时框选音符或片段Ctrl \+ 左键拖动/);
  await close();
  await page.evaluate((platform) => {
    document.documentElement.dataset.platform = platform;
  }, process.platform);
  await open('about');
  await press('Tab');
  assert.equal(
    await page.locator('[data-repository]').evaluate((el) => el === document.activeElement),
    true,
  );
  assert.deepEqual(await requests(), []);
  await press('Enter');
  await close();
  assert.deepEqual(await requests(), [url]);
  await open('about');
  await page.click('[data-repository]');
  await close();
  assert.deepEqual(await requests(), [url, url]);

  // 反馈问题：从「关于」进入，记一条带路径的出错后，勾选附上，提交只打开预填 Issue。
  await page.evaluate(() =>
    window.desktop.feedback('record', { where: '窗口', message: '测试出错 C:\\Users\\someone\\曲子.rsn 打不开' }),
  );
  await open('about');
  await page.click('.about-project [data-a=feedback]');
  await page.waitForSelector('.feedback-note');
  await page.waitForFunction(() => document.querySelector('.feedback-log span')?.textContent === '附上最近 1 条出错记录');
  await page.check('#feedback-kind input[value=install]');
  await page.check('#feedback-log');
  await page.waitForFunction(() => document.querySelector('.feedback-preview pre')?.textContent?.includes('最近的出错记录'));
  const preview = await page.textContent('.feedback-preview pre');
  assert.match(preview, /反馈类型：装不上或打不开/);
  assert.match(preview, /桌面 窗口：测试出错 <路径> 打不开/);
  assert.ok(!preview.includes('someone'), preview);
  await page.screenshot({ path: join(dir, 'feedback-log.png'), animations: 'disabled' });
  await page.click('dialog button[type=submit]');
  await page.waitForSelector('dialog', { state: 'hidden' });
  const sent = (await requests()).at(-1);
  const query = new URL(sent).searchParams;
  assert.ok(sent.startsWith('https://github.com/SquirrelSong5/RSNote/issues/new?'), sent);
  assert.equal(query.get('template'), 'install.yml');
  assert.ok(query.get('environment').includes('软件版本：' + version));
  assert.match(query.get('log'), /测试出错 <路径> 打不开$/);
  assert.equal((await requests()).length, 3);
  assert.deepEqual(errors, []);
  console.log(version, url, 'OK');
} finally {
  await app.close();
}
