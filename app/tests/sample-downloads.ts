// Run from app/ with node tests/sample-downloads.ts. Never use an installed build.
import { launchElectron } from './headless.ts';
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
const layered = publicSounds.find((s) => s.key === 'recorded-acoustic-toms');
const chosen = layered.zones.filter((z) => z.root === 45);
const wav = pcm(
  Float32Array.from({ length: 8000 }, (_, i) => Math.sin(i / 12) * 0.01),
  32000,
);
const catalog = join(dir, 'domain/sample-recordings.js');
const urls = [...item.zones, ...chosen].map((z) => z.source);
let code = readFileSync(catalog, 'utf8');
for (const zone of item.zones) code = code.replace(zone.sha256, hash(wav));
writeFileSync(catalog, code);
const layeredCatalog = join(dir, 'domain/sample-recordings-p0.js');
let layeredCode = readFileSync(layeredCatalog, 'utf8');
for (const zone of chosen) layeredCode = layeredCode.replace(zone.sha256, hash(wav));
writeFileSync(layeredCatalog, layeredCode);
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
  const app = await launchElectron({ source: dir, profile });
  try {
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
    await app.evaluate(
      (_, { audio, urls }) => {
        const calls: string[] = [];
        Object.assign(globalThis, { calls });
        globalThis.fetch = async (input) => {
          calls.push(String(input));
          if (!audio || !urls.includes(String(input))) throw Error('offline');
          return new Response(new Uint8Array(Buffer.from(audio, 'base64')));
        };
      },
      { audio: restart ? '' : wav.toString('base64'), urls },
    );
    const page = await app.firstWindow();
    await page.context().setOffline(true);
    page.setDefaultTimeout(8000);
    await page.setInputFiles('#file', file);
    await page.click('[data-a=brush]');
    await page.click('dialog [data-a=samples]');
    const roots = page.locator('#sample-roots .disclosure-toggle');
    // The catalog starts folded; only its summary is on the first screen.
    assert.equal(await roots.getAttribute('aria-expanded'), 'false');
    assert.ok(await page.isHidden('#sample-public'));
    assert.ok(await page.isHidden('[data-op=download]'));
    if (!restart) {
      assert.equal(await roots.locator('svg').count(), 1);
      await page.screenshot({ path: join(dir, 'folded.png') });
    }
    await roots.click();
    await page.waitForSelector('#sample-public', { state: 'visible' });
    if (!restart) {
      // 没用过公共音色的槽位默认选推荐的 Meta 钢琴，署名写 CC0。
      assert.equal(await page.inputValue('#sample-public'), 'recorded-meta-piano');
      assert.equal(await page.innerText('#sample-credit'), 'CC0 1.0 · 可商用 · 无需署名');
      assert.match(await page.innerText('#sample-category'), /Meta Platforms.*352 份录音 · 88 键 · MIDI 21–108/);
      await roots.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(dir, 'recommended.png') });
      await page.selectOption('#sample-public', 'recorded-iowa-steinway-b');
      assert.equal(await page.innerText('#sample-credit'), 'Iowa MIS 声明（可用于任何项目，无限制） · 商用待确认 · 无需署名');
      assert.match(await page.getAttribute('#sample-credit', 'title') ?? '', /不在 RSNote 商业授权范围内/);
      await page.screenshot({ path: join(dir, 'iowa.png') });
      await page.selectOption('#sample-public', 'piano');
      assert.match(await page.innerText('#sample-credit'), /^CC BY 3\.0 · 可商用 · 分享时需署名 .* · 出处不明$/);
      await page.locator('#sample-local').filter({ hasText: '本机未下载' }).waitFor();
      assert.match(await page.innerText('#sample-category'), /13 份录音 · MIDI 42–90/);
      assert.match(await page.innerText('#sample-zones'), /根音 MIDI/);
      await roots.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(dir, 'piano.png') });
      await page.click('#sample-public');
      await page.waitForSelector('#sample-public:open');
      await page.screenshot({ path: join(dir, 'catalog.png') });
      await page.keyboard.press('Escape');
      await page.waitForSelector('#sample-public:open', { state: 'detached' });
      await page.setViewportSize({ width: 640, height: 800 });
      await roots.focus();
      await page.keyboard.press('Enter');
      assert.equal(await roots.getAttribute('aria-expanded'), 'false');
      await page.keyboard.press('Enter');
      await page.waitForSelector('#sample-roots-panel:not([inert]) small');
      await roots.evaluate(async (button) => {
        await Promise.all(
          button.parentElement.getAnimations({ subtree: true }).map((a) => a.finished),
        );
      });
      await page.locator('#sample-local').scrollIntoViewIfNeeded();
      assert.ok(
        await page.locator('#sample-downloads').evaluate((panel) => {
          const title = panel.querySelector('#sample-roots strong');
          const details = panel.querySelector('#sample-roots');
          const button = panel.querySelector('[data-op=download]');
          const range = document.createRange();
          range.selectNodeContents(title);
          return (
            range.getClientRects().length === 1 &&
            panel.scrollWidth <= panel.clientWidth &&
            details.contains(button)
          );
        }),
      );
      await page.screenshot({ path: join(dir, 'narrow.png') });
      await page.keyboard.press('Space');
      assert.equal(await roots.getAttribute('aria-expanded'), 'false');
      assert.ok(await roots.evaluate((button) => document.activeElement === button));
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.ok(
        await roots.evaluate(
          (button) =>
            getComputedStyle(button.querySelector('svg')).transitionDuration === '0s' &&
            getComputedStyle(button.nextElementSibling).transitionDuration === '0s',
        ),
      );
      await page.keyboard.press('Space');
      await page.selectOption('#sample-public', 'vcsl-snare');
      assert.match(await page.innerText('#sample-category'), /非定音/);
      assert.match(await page.innerText('#sample-percussion'), /非定音/);
      await page.setViewportSize({ width: 1360, height: 850 });
    }
    await page.selectOption('#sample-public', item.key);
    const status = page.locator('#sample-local');
    if (!restart) {
      await status.filter({ hasText: '本机未下载' }).waitFor();
      await page.locator('[data-op=cache]').evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
      });
    }
    await status.filter({ hasText: '本机已下载 · 还没用上' }).waitFor();
    assert.equal(await page.locator('[data-op=reset]').count(), 0);
    assert.equal(await page.innerText('[data-op=download]'), '使用本机音色');
    await page.screenshot({ path: join(dir, name + '.png') });
    if (restart) {
      await page.click('[data-op=download]');
      await status.filter({ hasText: '本机已下载 · 这种乐器已在用' }).waitFor();
      assert.equal(await page.inputValue('#sample-public'), item.key);
      assert.ok(await page.isDisabled('[data-op=download]'));
      await page.locator('#sample-local').scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(dir, 'applied.png') });
    }
    await page.selectOption('#sample-public', layered.key);
    const range = page.getByRole('textbox', { name: '录音音域' });
    assert.equal(await range.inputValue(), '45');
    await range.fill('46');
    assert.ok(await page.isDisabled('[data-op=download]'));
    assert.match(await status.innerText(), /缺少实录/);
    await range.fill('45');
    const velocity = page.getByRole('textbox', { name: '公共录音力度' });
    await velocity.fill('0.8');
    assert.match(await status.innerText(), /本次 1 份/);
    await velocity.fill('');
    if (!restart) await page.click('[data-op=cache]');
    await status.filter({ hasText: '所选可离线使用' }).waitFor();
    assert.match(await status.innerText(), /已下载部分录音/);
    if (restart) {
      await page.click('[data-op=download]');
      await status.filter({ hasText: '这种乐器已用上其中的录音' }).waitFor();
      assert.equal(await page.inputValue('#sample-public'), layered.key);
      assert.ok(await page.isDisabled('[data-op=download]'));
      await page.screenshot({ path: join(dir, 'layered-offline.png') });
    }
    const calls = await app.evaluate(() => (globalThis as any).calls);
    assert.deepEqual(calls.sort(), restart ? [] : urls.slice().sort());
    console.log(name, await status.innerText(), 'requests', calls.length);
    await page.keyboard.press('Escape');
  } finally {
    await app.close();
  }
}
