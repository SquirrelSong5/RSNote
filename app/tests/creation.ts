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
  const addTrack = async (button: '#manageSounds' | '#add-cue') => {
    await page.locator('[data-a^="groupplus:"]').first().click();
    await page.click('#popup [data-a^="inGroup:"]');
    await page.click(button);
    await page.waitForSelector(button === '#manageSounds' ? '#samples' : '#cue-editor');
  };
  await addTrack('#manageSounds');
  const wave = pcm(
    Float32Array.from({ length: 16000 }, (_, i) => 0.5 * Math.sin(i / 12)),
    32000,
  );
  await page.setInputFiles('#sample-input', {
    name: 'solo.wav',
    mimeType: 'audio/wav',
    buffer: wave,
  });
  await page.waitForSelector('[data-op=original]', { state: 'attached' });
  await page.click('[data-op=preview]');
  await page.click('[data-op=pack]');
  await page.waitForFunction(() =>
    document.querySelector('#sample-status')?.textContent.includes('已保存'),
  );
  const items = await readPack(readFileSync(join(dir, 'result.zip')));
  assert.equal(items.length, 1);
  await page.screenshot({ path: 'test-output/creation-samples.png' });
  await page.keyboard.press('Escape');
  await page.click('[data-a=brush]');
  const custom = page.locator('#brush-menu .tone').filter({ hasText: '自定义' });
  assert.equal(await custom.count(), 1);
  assert.match(await custom.innerText(), /solo/);
  await page.click('#brush-menu .brush-option:has(.tone small:text("自定义")) [data-preview]');
  assert.ok(await page.isVisible('#brush-menu'));
  await page.keyboard.press('Escape');
  await page.click('[data-a=undo]');
  await page.click('[data-a=brush]');
  await page.click('dialog [data-a=samples]');
  await page.waitForSelector('#samples');
  assert.equal(await page.locator('[data-op=original]').count(), 0);
  await page.keyboard.press('Escape');
  await page.click('[data-a=redo]');
  await addTrack('#add-cue');
  await page.setInputFiles('#cue-file', { name: 'vocal.wav', mimeType: 'audio/wav', buffer: wave });
  await page.fill('#cue-t', '2');
  await page.click('dialog button[type=submit]');
  const clip = page.locator('.cue-clip').first();
  await clip.waitFor({ timeout: 10000 });

  const box = await clip.boundingBox();
  await page.mouse.move(box.x + 3, box.y + 6);
  await page.mouse.down();
  await page.mouse.move(box.x + 95, box.y + 6, { steps: 5 });
  await page.mouse.up();
  await clip.click();
  assert.ok(Number(await page.inputValue('#cue-t')) > 2);
  await page.click('#cue-hear');
  await page.keyboard.press('Escape');
  await page.click('[data-a=undo]');
  await clip.click();
  assert.equal(await page.inputValue('#cue-t'), '2');
  await page.keyboard.press('Escape');
  const melody = pcm(
    Float32Array.from(
      { length: 32000 * 6 },
      (_, j) => Math.sin(j / 21) * (0.23 + 0.2 * Math.cos(j / 1220)) * (1 + Math.sin(j / 5500)),
    ),
    32000,
  );
  for (const [kind, t, name] of [
    ['effect', '13', '合成器'],
    ['vocal', '4', '人声测试'],
  ]) {
    await addTrack('#add-cue');
    await page.setInputFiles('#cue-file', {
      name: name + '.wav',
      mimeType: 'audio/wav',
      buffer: melody,
    });
    await page.selectOption('#cue-kind', kind);
    await page.fill('#cue-t', t);
    await page.click('dialog button[type=submit]');
    await page.waitForSelector('dialog[open]', { state: 'hidden' });
  }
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
  await page.click('[data-a="menu:2"]');
  await page.click('#popup [data-a=collapse]');
  await page.click('[data-a="menu:2"]');
  await page.click('#popup [data-a=collapse]');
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
    ['stage', '.effects [data-a=stage]', '#stage'],
    ['adapt', '#popup [data-a="adapt:fit"]', '#ad-apply'],
    ['health', '#popup [data-a="adapt:health"]', '#ad-scope'],
    ['stems', '#popup [data-a=stems]', '#stems'],
    ['community', '#popup [data-a=community]', '.community'],
  ]) {
    if (item === 'stage') {
      // Projects without effects start with the lane collapsed; 视图 brings it back.
      if (!(await page.locator('.effects').count())) {
        await page.click('[data-a="menu:2"]');
        await page.click('#popup [data-a=fxlane]');
      }
    }
    if (item === 'community') await page.click('[data-a="menu:0"]');
    if (item === 'adapt') await page.click('[data-a="menu:1"]');
    if (item === 'health') await page.click('[data-a="menu:4"]');
    if (item === 'stems') await page.click('.reference .options');
    await page.click(entry);
    await page.waitForSelector('dialog[open] ' + panel);
    if (item === 'stage') {
      assert.equal(await page.inputValue('.stage-t'), '10');
      assert.equal(await page.locator('.stage-cell[tabindex="0"]').count(), 1);
      await page.focus('.stage-list');
      await page.keyboard.press('Tab');
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.locator('.stage-cell:focus').count(), 1);
      await page.keyboard.press('Tab');
      assert.equal(await page.locator('.stage-t:focus').count(), 1);
    }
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
