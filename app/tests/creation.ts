import { launchElectron, structureAdvanced } from './headless.ts';
import { resolve, join } from 'node:path';
import { mkdtempSync, cpSync, mkdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';
import { pcm } from '../cli/audio.js';
import { readPack } from '../native/samples.ts';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/creation-'));
const cached = process.env.RSNOTE_TEST_VERSIONS;
if (cached) cpSync(cached, join(dir, 'versions'), { recursive: true });
const exe = process.argv[2];
const app = await launchElectron({
  executablePath: exe,
  profile: dir,
});
try {
  const page = await app.firstWindow();
  await structureAdvanced(page);
  const errors: string[] = [];
  page.setDefaultTimeout(8000);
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
  await page.click('[data-a=sample]');
  await page.waitForSelector('#grid');
  assert.deepEqual(await page.locator('#menus button').allTextContents(), [
    '文件',
    '编辑',
    '视图',
    '声音',
    '帮助',
  ]);
  const addCue = async (name: string, buffer: Buffer) => {
    const count = await page.locator('.cue-clip').count();
    await page.click('[data-a=add]');
    const chooser = page.waitForEvent('filechooser');
    await page.click('#popup [data-a=cues]');
    await (await chooser).setFiles({ name, mimeType: 'audio/wav', buffer });
    await page.waitForFunction((n) => document.querySelectorAll('.cue-clip').length > n, count);
  };
  const wave = pcm(
    Float32Array.from({ length: 16000 }, (_, i) => 0.5 * Math.sin(i / 12)),
    32000,
  );
  await page.click('[data-a=brush]');
  await page.setInputFiles('#recorded-file', { name: 'solo.wav', mimeType: 'audio/wav', buffer: wave });
  await page.waitForSelector('#brush-menu', { state: 'hidden' });
  const openSamples = async () => {
    await page.click('[data-a="menu:4"]');
    await page.click('#popup [data-a=samples]');
    await page.waitForSelector('dialog[open]');
  };
  await openSamples();
  assert.equal(await page.locator('#samples li').count(), 1);
  assert.match(await page.locator('#samples li').innerText(), /solo/);
  await page.click('#samples [data-preview]');
  await page.screenshot({ path: 'test-output/creation-samples.png' });
  await page.click('#samples [data-drop]');
  await page.waitForSelector('#samples', { state: 'detached' });
  await page.keyboard.press('Escape');
  await page.click('[data-a=undo]');
  await openSamples();
  assert.equal(await page.locator('#samples li').count(), 1);
  await page.keyboard.press('Escape');
  await addCue('vocal.wav', wave);
  const clip = page.locator('.cue-clip').first();
  const cueTime = () => page.evaluate(async () => (await import('./session.js' as any)).state.p.cues[0].t);
  const start = await cueTime();
  const box = await clip.boundingBox();
  await page.mouse.move(box.x + 3, box.y + 6);
  await page.mouse.down();
  await page.mouse.move(box.x + 95, box.y + 6, { steps: 5 });
  await page.mouse.up();
  assert.ok((await cueTime()) > start);
  await page.click('[data-a=undo]');
  assert.equal(await cueTime(), start);
  const melody = pcm(
    Float32Array.from(
      { length: 32000 * 6 },
      (_, j) => Math.sin(j / 21) * (0.23 + 0.2 * Math.cos(j / 1220)) * (1 + Math.sin(j / 5500)),
    ),
    32000,
  );
  for (const name of ['合成器', '人声测试']) await addCue(name + '.wav', melody);
  await page.locator('.cue-clip').filter({ hasText: '合成器' }).click({ position: { x: 20, y: 6 } });
  await page.click('.cue-editor [data-kind=effect]');
  assert.equal(await page.locator('.cue-row.effect').count(), 1);
  await page.keyboard.press('Space');
  await page.waitForTimeout(400);
  await page.keyboard.press('Space');
  const cueScroll = await page.locator('.cue-stack').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  assert.ok(cueScroll > 0);
  const ruler = await page.locator('#ruler').boundingBox();
  assert.equal((await page.locator('#grid').boundingBox()).x, ruler.x);
  await page.click('[data-a=arrange]');
  assert.equal((await page.locator('.laneInner').first().boundingBox()).x, ruler.x);
  assert.equal(await page.locator('.cue-stack').evaluate((el) => el.scrollTop), cueScroll);
  await page.click('[data-a=collapse]');
  await page.click('[data-a=collapse]');
  assert.equal(await page.locator('.cue-stack').evaluate((el) => el.scrollTop), cueScroll);
  assert.equal(await page.locator('#axis .cue-clip').count(), 3);
  await page.waitForTimeout(220);
  await page.screenshot({ path: 'test-output/creation-cues.png', scale: 'css' });
  assert.equal(await page.locator('#structure-launch button').count(), 1);
  await page.click('#structure-launch [data-a=engineering]');
  await page.waitForSelector('#eng-canvas');
  if (cached)
    await page.waitForFunction(() =>
      document.querySelector('#eng-texture')?.textContent.includes('原版材质 · 26.1.2'),
    );
  await page.selectOption('#eng-layout', 'snake');
  await page.click('#eng-home');
  const startTick = Number(await page.inputValue('#eng-time'));
  await page.click('#eng-play');
  await page.waitForFunction(
    (t) => Number((document.querySelector('#eng-time') as HTMLInputElement).value) > t + 3,
    startTick,
  );
  await page.click('#eng-play');
  assert.equal(await page.getAttribute('#eng-play', 'aria-label'), '播放');
  await page.waitForTimeout(350);
  await page.screenshot({ path: 'test-output/creation-build.png' });
  await page.click('[data-panel=notes]');
  await page.click('#eng-list button:first-child');
  await page.click('#eng-up');
  assert.equal(await page.inputValue('#eng-format'), 'bundle');
  await page.selectOption('#eng-format', 'litematic');
  await page.click('#eng-export');
  await page.waitForTimeout(300);
  assert.ok(readFileSync(join(dir, 'result.litematic')).length > 100);
  await page.selectOption('#eng-format', 'bundle');
  await page.click('#eng-export');
  await page.waitForTimeout(550);
  const pack = unzipSync(readFileSync(join(dir, 'result.zip')));
  assert.ok(pack['resources.zip'] && pack['performance.zip']);
  assert.ok(unzipSync(pack['resources.zip'])['assets/rsnote/sounds.json']);
  await page.keyboard.press('Escape');
  await page.click('[data-a="menu:0"]');
  const file = page.waitForEvent('filechooser');
  await page.click('#popup [data-a=import]');
  await (await file).setFiles({ name: '原曲.wav', mimeType: 'audio/wav', buffer: melody });
  await page.waitForSelector('#refwave');
  await page.click('[data-a=back]');
  await page.click('#ruler', {
    position: { x: 10 * Number(await page.inputValue('#zoom')), y: 16 },
  });
  for (const [item, entry, panel] of [
    ['adapt', '#popup [data-a="adapt:fit"]', '#ad-apply'],
    ['health', '#popup [data-a="adapt:health"]', '.health-dialog'],
    ['stems', '#popup [data-a=stems]', '#stems'],
    ['community', '#popup [data-a=community]', '.community'],
  ]) {
    if (item === 'community') await page.click('[data-a="menu:0"]');
    if (item === 'adapt') await page.click('[data-a="menu:1"]');
    if (item === 'health') await page.click('[data-a="menu:4"]');
    if (item === 'stems') await page.click('.reference .options');
    await page.click(entry);
    await page.waitForSelector('dialog[open] ' + panel);
    await page.screenshot({ path: 'test-output/creation-' + item + '.png', scale: 'css' });
    console.log(item, (await page.locator('dialog').innerText()).slice(0, 38));
    if (item === 'adapt') assert.equal(await page.locator('#adapt nav').count(), 0);
    await page.keyboard.press('Escape');
  }
  await page.click('[data-a="menu:3"]');
  await page.click('#popup [data-a=help]');
  const zoom = page.locator('.operation-help dt').filter({ hasText: '上下缩放' });
  assert.equal(await zoom.locator('..').locator('dd').textContent(), 'Alt + 滚轮');
  assert.deepEqual(errors, []);
  console.log('创作工作台通过', dir);
} finally {
  await app.close();
}
