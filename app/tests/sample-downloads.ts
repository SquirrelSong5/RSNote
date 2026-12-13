// Run from app/ with node tests/sample-downloads.ts. Never use an installed build.
import { _electron } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pcm } from '../cli/audio.js';
import { publicSounds } from '../domain/samples.ts';
import { blank, uid } from '../domain/score.js';
import { hash, serialize } from '../native/storage.js';
import { compile } from '../scripts/compile.ts';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/sample-downloads-'));
console.log(dir);
const profile = join(dir, 'profile');
mkdirSync(profile);
writeFileSync(
  join(profile, 'preferences.json'),
  JSON.stringify({ auto: false, directory: profile }),
);
compile(dir);
writeFileSync(
  join(dir, 'package.json'),
  JSON.stringify({ name: 'sample-test', type: 'module', main: 'native/main.js' }),
);
const item = publicSounds.find((s) => s.key.startsWith('vsco-'));
const wav = pcm(
  Float32Array.from({ length: 8000 }, (_, i) => Math.sin(i / 12) * 0.01),
  32000,
);
const catalog = join(dir, 'domain/sample-catalog.js');
writeFileSync(catalog, readFileSync(catalog, 'utf8').replace(item.sha256, hash(wav)));
for (const restart of [false, true]) {
  const name = restart ? '工程乙' : '工程甲';
  const file = join(dir, name + '.rsn');
  writeFileSync(
    file,
    serialize({
      format: 'RSNote-prototype-1',
      project: { ...blank(), name, gameVersion: '26.1.2', revision: uid() },
      view: { writing: true },
    }),
  );
  const app = await _electron.launch({ args: [dir, '--user-data-dir=' + profile] });
  try {
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
    await app.evaluate(
      (_, { audio, url }) => {
        const calls: string[] = [];
        Object.assign(globalThis, { calls });
        globalThis.fetch = async (input) => {
          calls.push(String(input));
          if (!audio || String(input) !== url) throw Error('offline');
          return new Response(new Uint8Array(Buffer.from(audio, 'base64')));
        };
      },
      { audio: restart ? '' : wav.toString('base64'), url: item.source },
    );
    const page = await app.firstWindow();
    await page.context().setOffline(true);
    page.setDefaultTimeout(8000);
    await page.setInputFiles('#file', file);
    await page.click('[data-a=brush]');
    await page.click('dialog [data-a=samples]');
    await page.selectOption('#sample-public', item.key);
    const status = page.locator('#sample-local');
    if (!restart) {
      await status.filter({ hasText: '本机未下载' }).waitFor();
      await page.locator('[data-op=cache]').evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
      });
    }
    await status.filter({ hasText: '本机已下载 · 工程未应用' }).waitFor();
    assert.equal(await page.locator('[data-op=reset]').count(), 0);
    assert.equal(await page.innerText('[data-op=download]'), '使用本机音色');
    await page.screenshot({ path: join(dir, name + '.png') });
    if (restart) {
      await page.click('[data-op=download]');
      await status.filter({ hasText: '本机已下载 · 当前槽位已应用' }).waitFor();
      assert.equal(await page.inputValue('#sample-public'), item.key);
      assert.ok(await page.isDisabled('[data-op=download]'));
      await page.locator('#sample-local').scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(dir, 'applied.png') });
    }
    const calls = await app.evaluate(() => (globalThis as any).calls);
    assert.deepEqual(calls, restart ? [] : [item.source]);
    console.log(name, await status.innerText(), 'requests', calls.length);
    await page.keyboard.press('Escape');
  } finally {
    await app.close();
  }
}
