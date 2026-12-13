import { _electron } from 'playwright-core';
import { mkdtempSync, mkdirSync, copyFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/pan-'));
copyFileSync('.local/media.json', join(dir, 'media.json'));
const executablePath = process.argv[2];
const app = await _electron.launch(
  executablePath
    ? { executablePath, args: ['--user-data-dir=' + dir] }
    : { args: ['.', '--user-data-dir=' + dir] },
);
try {
  const p = await app.firstWindow();
  p.setDefaultTimeout(4000);
  const click = (a) => p.click('[data-a="' + a + '"]');
  await click('sample');
  await click('more');
  const playButton = await p.locator('[data-a=play]').elementHandle();
  await click('play');
  await p.waitForFunction(() => document.querySelector('#clock').innerText !== '00:00.0');
  const windowBox = await p.locator('#window').boundingBox();
  const start = windowBox.x + 40,
    y = windowBox.y + 10;
  const left = () => p.locator('#window').evaluate((el) => parseFloat(el.style.left));
  await p.mouse.move(start, y);
  await p.mouse.down();
  await p.mouse.move(start + 300, y, { steps: 12 });
  await p.waitForTimeout(160);
  const during = await left();
  await p.mouse.move(start + 200, y, { steps: 6 });
  await p.mouse.up();
  await p.waitForTimeout(160);
  const after = await left();
  assert.ok(await playButton.evaluate((el) => el.isConnected));
  console.log({ during, after });
  assert.ok(Math.abs(during - 300) < 2 && Math.abs(after - 200) < 2, '播放时视口跳回了播放头');
  await p.mouse.move(750, 300);
  await p.mouse.wheel(280, 0);
  await p.waitForTimeout(180);
  assert.ok((await left()) > after);
  await click('back');
  await p.waitForTimeout(150);
  assert.ok((await left()) < 2);
  await click('play');
} finally {
  await app.close();
}
