// Ogg Opus 原曲在桌面里的验收：拖放识别、波形、播放、对齐和分离导出。
// 隐藏离屏 Electron、临时配置、合成录音，不碰用户工程。
// 用法：在 app 下 npm run compile 后 node tests/opus-reference-ui.ts
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launchElectron, pickVersion } from './headless.ts';
import { decode } from '../cli/audio.js';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/opus-reference-'));
const profile = join(dir, 'profile');
mkdirSync(profile);
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
console.log('Evidence: ' + dir);
const opus = readFileSync(join(import.meta.dirname, 'audio-fixtures', 'song.opus.fixture'));

const app = await launchElectron({ profile });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', async (d) => {
    errors.push(d.message());
    await d.dismiss();
  });
  await app.evaluate(({ dialog }, dir) => {
    dialog.showSaveDialog = async (...args: any[]) => ({
      canceled: false,
      filePath: dir + '/result.' + args.at(-1).filters[0].extensions[0],
    });
  }, dir);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForSelector('#entries [data-a=import]');

  // 拖放：没有 MIME 类型，只靠 .opus 扩展名识别为原曲。
  await page.locator('#home').evaluate((el, data) => {
    const transfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    transfer.items.add(new File([bytes], '晴天.opus', { type: '' }));
    for (const event of ['dragover', 'drop'])
      el.dispatchEvent(new DragEvent(event, { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, opus.toString('base64'));
  await page.waitForSelector('dialog[open]');
  assert.match(await page.innerText('#dialog-title'), /还原「晴天」/);
  assert.match(await page.innerText('dialog[open]'), /晴天\.opus/);
  await page.locator('dialog[open]').screenshot({ path: join(dir, '01-drop.png') });
  await pickVersion(page);
  if (await page.isVisible('#offline')) await page.check('#offline');
  await page.click('dialog [type=submit]');
  await page.waitForSelector('#studio:not([hidden])');
  await page.waitForSelector('#refwave');
  if (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');

  // 波形：前一秒静音，之后有声音，路径里应有高于静音底线的竖线。
  const loud = await page.locator('#refwave path').evaluate((p) =>
    [...(p.getAttribute('d') ?? '').matchAll(/v([\d.]+)/g)].filter((m) => +m[1] > 4).length,
  );
  assert.ok(loud > 3, '波形高峰 ' + loud);
  await page.screenshot({ path: join(dir, '02-wave.png') });

  // 对齐：把波形往右拖，轨头写出晚了多少，波形条右移。
  assert.equal(await page.locator('.reference .voice').count(), 0);
  const span = page.locator('#refwave .reference-span');
  const before = await span.getAttribute('style');
  const wave = await page.locator('#refwave').boundingBox();
  await page.mouse.move(wave.x + 200, wave.y + wave.height / 2);
  await page.mouse.down();
  await page.mouse.move(wave.x + 260, wave.y + wave.height / 2, { steps: 6 });
  await page.mouse.up();
  assert.match(await page.innerText('.reference .voice'), /^晚 [\d.]+ 秒$/);
  assert.notEqual(await span.getAttribute('style'), before);
  await page.keyboard.press('Control+z');

  // 播放：时间往前走。
  const play = page.locator('#transport [data-a=play]');
  const start = await page.innerText('#clock');
  await play.click();
  await page.waitForFunction((t) => document.querySelector('#clock')?.textContent !== t, start);
  await play.click();

  // 分离窗口：点一个声部就循环播放，导出的就是这一声部。
  await page.click('.reference .options');
  await page.click('#popup [data-a=stems]');
  await page.waitForSelector('dialog[open] #stems');
  assert.equal(await page.locator('#stems input').count(), 0);
  await page.click('#stems [data-stem=melody]');
  await page.waitForFunction(() => !(document.querySelector('#stem-export') as HTMLButtonElement).disabled);
  await page.click('#stem-export');
  await page.waitForFunction(() => /已导出/.test(document.querySelector('#stems output')?.textContent ?? ''));
  await page.locator('dialog[open]').screenshot({ path: join(dir, '03-stems.png') });
  assert.ok(existsSync(join(dir, 'result.wav')));
  const wav = await decode(readFileSync(join(dir, 'result.wav')));
  const at = wav.data.findIndex((x: number) => Math.abs(x) > 0.05) / wav.sampleRate;
  assert.ok(Math.abs(at - 1) < 0.1, '旋律起音 ' + at);
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
  console.log('Opus 原曲通过', dir);
} finally {
  await app.close();
}
