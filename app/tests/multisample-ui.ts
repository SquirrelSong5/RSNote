import { launchElectron } from './headless.ts';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { blank, uid } from '../domain/score.js';
import { serialize } from '../native/storage.js';
import { pcm } from '../cli/audio.js';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/multisample-'));
console.log(dir);
const file = join(dir, 'before.rsn'),
  saved = join(dir, 'after.rsn');
writeFileSync(
  file,
  serialize({
    format: 'RSNote-prototype-1',
    project: { ...blank(), revision: uid(), gameVersion: '26.1.2' },
    view: { writing: true },
  }),
);
for (const restart of [false, true]) {
  const profile = join(dir, restart ? 'offline' : 'edit');
  mkdirSync(profile);
  writeFileSync(
    join(profile, 'preferences.json'),
    JSON.stringify({ auto: false, directory: profile }),
  );
  const app = await launchElectron({ profile });
  try {
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, saved);
    const page = await app.firstWindow();
    page.setDefaultTimeout(9000);
    await page.context().setOffline(true);
    await page.setViewportSize({ width: 1360, height: 850 });
    await page.setInputFiles('#file', restart ? saved : file);
    await page.click('[data-a=brush]');
    await page.click('dialog [data-a=samples]');
    await page.click('[data-slot=harp]');
    await page.click('#sample-detail .disclosure-toggle');
    if (!restart) {
      for (const root of [60, 72]) {
        await page.fill('#sample-root', String(root));
        const buffer = pcm(
          Float32Array.from({ length: root * 200 }, (_, j) => 0.4 * Math.sin((j * root) / 1000)),
          32000,
        );
        await page.setInputFiles('#sample-input', {
          name: 'Piano-' + root + '.wav',
          mimeType: 'audio/wav',
          buffer,
        });
        await page.waitForSelector(root === 60 ? '[data-op=reset]' : '#sample-zone');
      }
    }
    await page.selectOption('#sample-zone', '72');
    await page.evaluate(() => {
      const start = AudioBufferSourceNode.prototype.start;
      const rates: number[][] = [];
      Object.assign(window, { rates });
      AudioBufferSourceNode.prototype.start = function (...args) {
        rates.push([this.buffer.duration, this.playbackRate.value]);
        return start.apply(this, args);
      };
    });
    for (const [j, key] of [60, 72, 73].entries()) {
      await page.fill('#sample-root', String(key));
      await page.click('[data-op=preview]');
      await page.waitForFunction((n) => (window as any).rates.length === n, j + 1);
    }
    const rates = await page.evaluate(() => (window as any).rates);
    console.log(restart, rates);
    assert.ok(rates[0][0] < rates[1][0] && rates[1][0] === rates[2][0]);
    assert.equal(rates[0][1], 1);
    assert.equal(rates[1][1], 1);
    assert.ok(Math.abs(rates[2][1] - 2 ** (1 / 12)) < 1e-6);
    assert.match(await page.innerText('#sample-match'), /录音升 1 个半音/);
    await page.screenshot({ path: join(dir, restart ? 'offline.png' : 'edit.png') });
    await page.keyboard.press('Escape');
    if (!restart) {
      await page.keyboard.press('Control+Shift+s');
      await page.waitForFunction(() =>
        document.querySelector('#session').textContent.includes('已保存'),
      );
      assert.deepEqual(
        JSON.parse(readFileSync(saved, 'utf8')).project.samples.map((s) => s.root),
        [60, 72],
      );
    }
  } finally {
    await app.close();
  }
}
