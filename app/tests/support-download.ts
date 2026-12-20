// Run after npm run compile. Only fetch is simulated in the disposable main process.
import { launchElectron, structureAdvanced } from './headless.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { zipSync } from 'fflate';
import { supportsFor, supportFaces } from '../domain/support.ts';

mkdirSync('test-output', { recursive: true });
const profile = mkdtempSync(resolve('test-output/support-'));
console.log(profile);
const id = '26.1.2';
mkdirSync(join(profile, 'versions'));
writeFileSync(join(profile, 'versions', id + '.json'), JSON.stringify({ version: id, bank: {} }));
writeFileSync(
  join(profile, 'preferences.json'),
  JSON.stringify({ directory: profile, auto: false }),
);
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64',
);
const files = Object.fromEntries(
  supportsFor(id)
    .flatMap((b) => supportFaces(b, id))
    .map((name) => ['assets/minecraft/textures/block/' + name + '.png', png]),
);
const jar = Buffer.from(zipSync(files));
const resource = (name: string, data: Buffer) => ({
  url: 'https://piston-data.mojang.com/' + name,
  sha1: createHash('sha1').update(data).digest('hex'),
  size: data.length,
});
const meta = Buffer.from(JSON.stringify({ id, downloads: { client: resource('client', jar) } }));
const manifest = JSON.stringify({ versions: [{ id, type: 'release', ...resource('meta', meta) }] });
const app = await launchElectron({ profile });
try {
  await app.evaluate(
    (_, { manifest, meta, jar }) => {
      const state = globalThis as any;
      state.calls = 0;
      globalThis.fetch = async (url) => {
        if (String(url).endsWith('/meta')) return new Response(meta);
        const list = String(url).endsWith('version_manifest_v2.json');
        if (list && ++state.calls === 2) return new Response(manifest);
        if (!list && !String(url).endsWith('/client')) throw Error('offline');
        const data = list ? Buffer.from(manifest) : Buffer.from(jar, 'base64');
        const split = list ? 32 : Math.ceil(data.length / 4);
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(data.subarray(0, split));
              state.release = () => {
                if (list) return controller.error(new DOMException('timeout', 'TimeoutError'));
                controller.enqueue(data.subarray(split));
                controller.close();
              };
            },
          }),
        );
      };
    },
    { manifest, meta: meta.toString(), jar: jar.toString('base64') },
  );
  const page = await app.firstWindow();
  await structureAdvanced(page);
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const click = (action: string) => page.click('[data-a="' + action + '"]');
  const release = () =>
    app.evaluate(() => {
      (globalThis as any).release();
    });
  const calls = () => app.evaluate(() => (globalThis as any).calls);
  const summary = page.locator('.support-summary');
  async function shot(name: string) {
    console.log(name, await summary.innerText());
    await page.screenshot({ path: join(profile, name + '.png') });
  }
  async function chooseVersion(v: string) {
    await page.keyboard.press('Escape');
    await page.waitForSelector('#support-menu', { state: 'detached' });
    await page.keyboard.press('Escape');
    await page.waitForSelector('#engineering', { state: 'detached' });
    await click('menu:0');
    await click('game');
    await page.click('[data-choice="' + v + '"]');
  }
  async function version(v: string) {
    await chooseVersion(v);
    if (await page.isVisible('#offline')) await page.check('#offline');
    await page.click('dialog [type=submit]');
    await page.waitForSelector('dialog', { state: 'hidden' });
    await click('engineering');
    await page.click('#eng-support');
    assert.ok((await page.textContent('.support-head')).includes(v));
  }
  await click('sample');
  await click('engineering');
  await page.click('#eng-support');
  await page.waitForSelector('#support-download');
  await shot('missing');
  await page.selectOption('#support-menu select', '木材');
  await page.fill('#support-menu input', 'minecraft:');
  await page.locator('[data-support]:visible').last().click();
  const selection = () =>
    page.evaluate(() => [
      document.querySelector<HTMLInputElement>('#support-menu input').value,
      document.querySelector<HTMLSelectElement>('#support-menu select').value,
      document.querySelector('.support-grid').scrollTop,
      document.querySelector('[data-support][aria-pressed=true]').getAttribute('data-support'),
      document.querySelector<HTMLButtonElement>('#eng-support').value,
    ]);
  const before = await selection();
  assert.ok(+before[2] > 0);
  await page.click('#support-download');
  await summary.getByText(/已接收 32 B/).waitFor();
  assert.doesNotMatch(await summary.textContent(), /%/);
  assert.equal(await summary.locator('progress').isVisible(), false);
  await shot('unknown');
  await page.keyboard.press('Enter');
  assert.equal(await calls(), 1);
  await release();
  await summary.getByText(/下载超时/).waitFor();
  await shot('retry');
  assert.deepEqual(await selection(), before);
  await page.click('#support-download');
  await summary.getByText(/25%/).waitFor();
  assert.equal(
    await summary.locator('progress').evaluate((e) => (e as HTMLProgressElement).max),
    jar.length,
  );
  await shot('slow');
  await release();
  await page.waitForSelector('[data-support]:visible img');
  await page.waitForSelector('#eng-support img');
  assert.deepEqual(await selection(), before);
  assert.equal(await page.locator('[data-support] img').count(), supportsFor(id).length);
  await shot('complete');
  await page.click('#support-cancel');
  await page.click('#eng-support');
  await page.waitForSelector('[data-support=stone] img');
  assert.equal(await calls(), 2);
  await shot('offline');
  await version('26.2');
  await page.click('#support-cancel');
  await page.click('#eng-download');
  await page
    .locator('#eng-download')
    .filter({ hasText: /已接收 32 B/ })
    .waitFor();
  await page.click('#eng-support');
  await summary.getByText(/已接收 32 B/).waitFor();
  await page.click('#support-cancel');
  await page.click('#eng-support');
  await summary.getByText(/已接收 32 B/).waitFor();
  await shot('reopened');
  assert.equal(await calls(), 3);
  await version(id);
  await page.waitForSelector('[data-support=stone] img');
  await release();
  await page.waitForFunction(
    async () =>
      !(await import(new URL('./asset-download.js', location.href).href)).activeDownload('26.2'),
  );
  await shot('late');
  assert.doesNotMatch(await summary.textContent(), /失败|超时/);
  assert.equal(await calls(), 3);
  await chooseVersion('26.2');
  await page.click('dialog [type=submit]');
  const status = page.locator('#asset-status');
  await status.filter({ hasText: /已接收 32 B/ }).waitFor();
  await page.screenshot({ path: join(profile, 'versions.png') });
  await release();
  await status.filter({ hasText: /下载超时/ }).waitFor();
  assert.equal(await calls(), 4);
  assert.ok(await page.isEnabled('dialog [type=submit]'));
  assert.deepEqual(errors, []);
} finally {
  await app.close();
}
