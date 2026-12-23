import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { strFromU8, unzipSync } from 'fflate';
import { launchElectron } from './headless.ts';
import { blank, clip, keyFor, note, uid } from '../domain/score.js';
import { pcm } from '../cli/audio.js';

const profile = mkdtempSync(join(tmpdir(), 'rsnote-onboarding-'));
const evidence = resolve('test-output/onboarding-product');
const source = process.env.RSNOTE_ONBOARDING_BUILD;
mkdirSync(evidence, { recursive: true });
const path = join(profile, '施工样例-交付包.zip');
const prefs = JSON.stringify({ directory: profile, auto: false });
writeFileSync(join(profile, 'preferences.json'), prefs);
let app = await launchElectron({ profile, source });
const errors: string[] = [];
const guide = '#onboarding-layer:popover-open';
function protect(page) {
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', async (dialog) => {
    errors.push(dialog.message());
    await dialog.dismiss();
  });
  page.setDefaultTimeout(7000);
}
try {
  let page = await app.firstWindow();
  protect(page);
  await page.context().setOffline(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  const click = (selector: string) => page.locator(selector).first().click();
  const stage = (value: string) => page.locator(guide + '[data-step="' + value + '"]').waitFor();
  const playHits = () =>
    page.locator('#eng-play').evaluate((button) => {
      const box = button.getBoundingClientRect();
      const icon = button.querySelector('svg').getBoundingClientRect();
      const clips = [button.closest('#engineering'), button.closest('dialog')].flatMap((node) => {
        if (!(node instanceof HTMLElement) || getComputedStyle(node).overflowY === 'visible')
          return [];
        const rect = node.getBoundingClientRect();
        return [
          { top: rect.y + node.clientTop, bottom: rect.y + node.clientTop + node.clientHeight },
        ];
      });
      const top = Math.max(0, ...clips.map((clip) => clip.top));
      const bottom = Math.min(innerHeight, ...clips.map((clip) => clip.bottom));
      const outline = document.querySelector('.guide-outline').getBoundingClientRect();
      const panel = document.querySelector('#onboarding-panel').getBoundingClientRect();
      const [, px, py] =
        document
          .querySelector('.guide-pointer')
          .getAttribute('d')
          ?.match(/L(-?[0-9.]+) (-?[0-9.]+)/) ?? [];
      const pointerX = Number(px),
        pointerY = Number(py);
      const pointsAtButton =
        (pointerX >= box.left &&
          pointerX <= box.right &&
          ((pointerY >= panel.bottom && pointerY <= box.top) ||
            (pointerY <= panel.top && pointerY >= box.bottom))) ||
        (pointerY >= box.top &&
          pointerY <= box.bottom &&
          ((pointerX >= panel.right && pointerX <= box.left) ||
            (pointerX <= panel.left && pointerX >= box.right)));
      const points = [box.top + 3, box.y + box.height / 2, box.bottom - 3].map((y) => {
        const x = box.x + box.width / 2;
        const hit = document.elementFromPoint(x, y);
        return { x, y, hit: button.contains(hit) };
      });
      return {
        top,
        bottom,
        outlineTop: outline.top,
        outlineBottom: outline.bottom,
        pointsAtButton,
        wholeButton: box.top >= top && box.bottom <= bottom,
        wholeIcon: icon.top >= top && icon.bottom <= bottom,
        points,
      };
    });
  async function checkPlay(label: string) {
    const hits = await playHits();
    console.log(label, hits);
    assert.ok(hits.wholeButton && hits.wholeIcon && hits.points.every((point) => point.hit));
    assert.ok(hits.outlineTop >= hits.top && hits.outlineBottom <= hits.bottom);
    assert.equal(hits.pointsAtButton, true);
    return hits.points;
  }
  const shot = async (name: string) => {
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
    await page.screenshot({ path: join(evidence, name + '.png'), animations: 'disabled' });
  };
  const verifyDirectory = async () => {
    assert.ok(await page.locator('#onboarding-panel').evaluate(panel => {
      const header=panel.querySelector('.guide-heading').getBoundingClientRect();
      const title=panel.querySelector('h2').getBoundingClientRect();
      const exit=panel.querySelector('[data-guide=close]').getBoundingClientRect();
      const first=panel.querySelector('.guide-directory h3').getBoundingClientRect();
      return first.top >= Math.max(header.bottom,title.bottom,exit.bottom) + 6 &&
        panel.scrollWidth <= panel.clientWidth;
    }));
  };
  const menu = async (lesson: string) => {
    await click('#menus [data-a="menu:3"]');
    await click('#popup [data-a=onboarding]');
    await stage('directory');
    await verifyDirectory();
    if (page.viewportSize()?.width >= 1000) await shot('目录宽窗');
    await click(guide + ' [data-guide="lesson:' + lesson + '"]');
  };
  console.log('首次入口打开示例并进入放进游戏');
  assert.equal(await page.innerText('#onboarding-offer'), '新手引导');
  assert.deepEqual(await page.locator('#entries [data-a]').evaluateAll((list) =>
    list.map((b) => (b as HTMLElement).dataset.a)), ['import', 'open']);
  await click('#onboarding-offer');
  await stage('0');
  assert.match(await page.locator(guide + ' h2').innerText(), /放进游戏/);
  assert.match(await page.innerText('#transport [data-a=playback-plan]'), /允许资源包/);
  await shot('00-首次引导放进游戏');
  await click(guide + ' [data-guide=close]');
  await page.locator(guide).waitFor({ state: 'hidden' });
  await click('#studio [data-a=home]');
  console.log('新建工程与实际写音');
  await click('#home [data-a=new]');
  await click('#game [data-choice="26.1.2"]');
  // 新建只选游戏声音的两项，进阶项留到「游戏声音」里。
  assert.equal(await page.locator('input[name=new-mode]:checked').getAttribute('value'), 'auto');
  assert.deepEqual(await page.locator('#new-mode input').evaluateAll(list =>
    list.map(input => (input as HTMLInputElement).value)), ['vanilla', 'auto']);
  await shot('00-新建游戏声音');
  assert.ok(await page.evaluate(() => Math.abs(document.querySelector('.project-name').getBoundingClientRect().left -
    document.querySelector('#new-mode').getBoundingClientRect().left) < 1));
  await page.getByRole('radio', { name: /只用游戏原声/ }).check();
  await page.getByRole('radio', { name: /允许资源包/ }).check();
  await page.locator('#offline').check();
  await click('dialog [type=submit]');
  await page.locator('#grid').waitFor();
  await menu('first');
  await stage('0');
  assert.match(await page.innerText('#transport [data-a=playback-plan]'), /允许资源包/);
  await shot('01-真实琴键');
  await page.keyboard.press('Enter');
  await stage('1');
  const outline = await page.locator(guide + ' .guide-outline').getAttribute('d');
  assert.ok(outline.includes('M'));
  const point = await page.locator(guide + ' .guide-outline').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.click(point.x, point.y);
  await stage('2');
  assert.equal(await page.locator('#grid [data-n]').count(), 1);
  await shot('02-实际写音');
  await click('#transport [data-a=play]');
  await stage('3');
  await click(guide + ' [data-guide=close]');
  await page.locator(guide).waitFor({ state: 'hidden' });
  await click('#edit-tools [data-a=undo]');
  assert.equal(await page.locator('#grid [data-n]').count(), 0);
  await page.evaluate(() => localStorage.setItem('appearance', 'light'));

  console.log('关闭、重开、已有工程');
  await app.close();
  app = await launchElectron({ profile, source });
  page = await app.firstWindow();
  protect(page);
  await page.context().setOffline(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('#home [data-a=new]').waitFor();
  assert.equal(await page.locator('#onboarding-offer').isVisible(), false);
  const q = {
    ...blank(),
    name: '施工样例',
    revision: uid(),
    gameVersion: '26.1.2',
    buildRange: 'vanilla',
  };
  q.tracks[0].clips = [clip(0, 14, [note(0, 0, keyFor(60, 0)), note(8, 0, keyFor(96, 0))])];
  const original = JSON.stringify({ format: 'RSNote-prototype-1', schema: 1, project: q });
  const originalPath = join(profile, 'original.rsn');
  writeFileSync(originalPath, original);
  await page.locator('#file').setInputFiles(originalPath);
  await page.locator('#grid').waitFor();
  assert.equal(await page.locator(guide).isVisible(), false);
  await menu('sounds');
  await stage('0');
  await shot('03-浅色工作台入口');
  await click('#structure-launch [data-a=engineering]');
  await stage('choose');
  await shot('04-三种真实方案');
  await click('#eng-range label:has(input[value=vanilla])');
  await stage('vanilla');
  assert.equal(await page.locator('#eng-export').isDisabled(), true);
  await shot('05-纯原版越界');
  await click(guide + ' [data-guide=back]');
  await stage('choose');
  await click('#eng-range label:has(input[value=extended])');
  await stage('extended');
  assert.equal(await page.locator('#eng-export').isDisabled(), false);
  await shot('06-跨底座');
  await checkPlay('1440 px 浅色跨底座播放按钮');
  await click(guide + ' [data-guide=heads]');
  await stage('heads');
  assert.equal(await page.locator('#eng-closeup').isVisible(), true);
  await click(guide + ' [data-guide=extended]');
  await stage('extended');
  const [upper] = await checkPlay('1440 px 切回跨底座播放按钮');
  await page.mouse.click(upper.x, upper.y);
  await stage('tune');
  await click('#engineering [data-panel=notes]');
  await page.locator('#eng-format').selectOption('bundle');
  await stage('export');
  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = async () => ({ canceled: true, filePath: undefined });
  });
  await click('#eng-export');
  await page.getByText('已取消导出', { exact: true }).waitFor();
  await stage('export');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, path);
  await click('#eng-export');
  await stage('where');
  await click('#eng-home');
  await stage('done');
  const zip = unzipSync(readFileSync(path));
  const names = Object.keys(zip).sort();
  assert.deepEqual(
    names,
    ['CREDITS.txt', 'music.litematic', 'resources.zip', 'structure.nbt', '使用说明.txt'].sort(),
  );
  // 交付包附带所用音色的署名。
  assert.match(strFromU8(zip['CREDITS.txt']), /Sound credits/);
  assert.match(await page.locator(guide).innerText(), /structure\.nbt.*resources\.zip/s);
  // The save folder reads as a place; the path is in the tooltip.
  assert.doesNotMatch(await page.locator(guide).innerText(), /generated\//);
  assert.equal(await page.locator(guide + ' .save-folder').getAttribute('data-tip'), '存档里的 generated/rsnote/structure');
  await shot('07-实际交付文件');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#engineering').isVisible(), true);
  await page.keyboard.press('Escape');
  await page.locator('#engineering').waitFor({ state: 'hidden' });
  assert.equal(readFileSync(originalPath, 'utf8'), original);

  console.log('窄窗、跳过和恢复');
  await page.setViewportSize({ width: 390, height: 700 });
  await menu('mark');
  await stage('0');
  await click(guide + ' [data-guide=mark]');
  await stage('2');
  await page.locator('#new-marker').fill('副歌');
  await page.keyboard.press('Enter');
  await stage('3');
  await shot('08-窄窗添加标记');
  await click(guide + ' [data-guide=directory]');
  await stage('directory');
  const safe = await page.locator('#onboarding-panel').evaluate((el) => {
    const box = el.getBoundingClientRect();
    return box.x >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
  });
  assert.equal(safe, true);
  await verifyDirectory();
  await shot('09-窄窗任务目录');
  await click(guide + ' [data-guide="lesson:health"]');
  await stage('0');
  await page.keyboard.press('Escape');
  await click('#menus [data-a="menu:3"]');
  await click('#popup [data-a=onboarding]');
  await click(guide + ' [data-guide=resume]');
  await stage('0');
  assert.match(await page.locator(guide + ' h2').innerText(), /打开「声音」/);
  await click(guide + ' [data-guide=skip]');
  await stage('1');
  assert.equal(await page.evaluate(() => localStorage.getItem('appearance')), 'light');
  assert.equal(readFileSync(join(profile, 'preferences.json'), 'utf8'), prefs);

  console.log('真实课程入口及编辑结果');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1440, height: 900 });
  const melody = {
    ...blank(),
    name: '体检和编排练习',
    revision: uid(),
    gameVersion: '26.1.2',
    buildRange: 'vanilla',
  };
  melody.tracks[0].clips = [
    clip(
      0,
      16,
      [64, 62, 60, 74].map((m, i) => note([0, 3, 7, 9][i], 0, keyFor(m, 0))),
    ),
  ];
  const reset = async () => {
    if (await page.locator(guide).isVisible()) await page.keyboard.press('Escape');
    if (await page.locator('dialog[open]').isVisible()) await page.keyboard.press('Escape');
    await page.locator('#file').setInputFiles({
      name: '体检和编排练习.rsn',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({ format: 'RSNote-prototype-1', schema: 1, project: melody }),
      ),
    });
    await page.locator('#project:has-text("体检和编排练习")').waitFor();
  };
  const localFile = async (
    selector: string,
    payload: { name: string; mimeType: string; buffer: Buffer },
  ) => {
    const picker = page.waitForEvent('filechooser');
    await click(selector);
    await (await picker).setFiles(payload);
  };
  await reset();
  await menu('voice');
  await click('#transport [data-a=brush]');
  await stage('1');
  await click('#brush-menu [data-preview="1"]');
  await stage('2');
  await click('#brush-menu [data-voice="1"]');
  await stage('3');
  assert.match(await page.locator('#transport [data-a=brush]').innerText(), /电子琴/);
  await shot('10-整轨音色结果');
  await reset();
  await menu('track');
  await click('#trackList [data-a^="groupplus:"]');
  await stage('1');
  await click('#popup [data-a^="inGroup:"]');
  await stage('2');
  await page.locator('#trackName').fill('吉他伴奏');
  await click('[data-sound="3"]');
  await stage('3');
  await click('dialog [type=submit]');
  await stage('4');
  await page.locator('#trackList :text-is("吉他伴奏")').first().waitFor();
  await reset();
  await menu('group');
  await click('#trackList [data-a^="groupplus:"]');
  await stage('1');
  await click('#popup [data-a^="below:"]');
  await stage('2');
  await page.locator('#trackList :text-is("分组 2")').first().waitFor();
  await reset();
  await menu('ref');
  await click('#menus [data-a="menu:0"]');
  await stage('1');
  await localFile('#popup [data-a=import]', {
    name: '山谷参考.wav',
    mimeType: 'audio/wav',
    buffer: pcm(
      Float32Array.from({ length: 16000 }, (_, i) => Math.sin(i / 10) * 0.2),
      16000,
    ),
  });
  await stage('2');
  await click('#axis .reference [data-a=shift]');
  await stage('3');
  await page.locator('#offset').fill('3');
  await click('dialog [type=submit]');
  await stage('4');
  await click('#transport [data-a="mode:mix"]');
  await stage('5');
  assert.match(await page.locator('#axis .reference [data-a=shift]').innerText(), /\+3/);
  await shot('11-原曲叠听结果');
  await page.keyboard.press('Escape');
  await menu('lyrics');
  await click('#axis .reference [data-a=referenceOptions]');
  await stage('1');
  await click('#popup [data-a=reference]');
  await stage('2');
  await localFile('#reference-editor [data-pick=lrc]', {
    name: '山谷歌词.lrc',
    mimeType: 'text/plain',
    buffer: Buffer.from('[00:00.20]晚风\n[00:00.90]山谷'),
  });
  await click('dialog [type=submit]');
  await stage('3');
  await click('.lyric:has-text("晚风")');
  await stage('4');
  await shot('12-歌词定位结果');
  await reset();
  await menu('health');
  await click('#menus [data-a="menu:4"]');
  await stage('1');
  await click('#popup [data-a="adapt:health"]');
  await stage('2');
  await click('#ad-issue0');
  await stage('3');
  assert.equal(await page.locator('#grid .tile.chosen').count(), 2);
  await shot('13-体检定位结果');
  await reset();
  await menu('quick');
  await click('#menus [data-a="menu:3"]');
  await stage('1');
  await click('#popup [data-a=help]');
  await stage('2');
  await page.locator('.operation-help').waitFor();
  await reset();
  await menu('cli');
  await click('#menus [data-a="menu:3"]');
  await stage('1');
  await click('#popup [data-a=patch]');
  await stage('2');
  await click('#skill-name label:has(input[value=rsnote-transcribe])');
  await stage('3');
  const prompt = await page.locator(guide + ' .skill-prompt pre').innerText();
  assert.match(prompt, /《我的世界》.*红石音乐.*副歌/);
  assert.match(await page.locator(guide + ' .guide-copy').innerText(), /安装 Skill.*分别安装/);
  assert.equal(await page.locator('#skill-example pre').innerText(), prompt);
  assert.equal(await page.locator('#skill-name input:checked').inputValue(), 'rsnote-transcribe');
  await shot('14-命令行与助手');
  await click(guide + ' [data-guide=close]');
  await page.locator('dialog[open] #skill-target').waitFor();
  assert.equal(await page.locator('#skill-name input:checked').inputValue(), 'rsnote-transcribe');
  await reset();
  await menu('plain');
  await click('#structure-launch [data-a=engineering]');
  await stage('plainChoose');
  await click('#eng-range label:has(input[value=vanilla])');
  await stage('vanilla');
  assert.equal(await page.locator('#eng-export').isDisabled(), false);
  await click('#eng-play');
  await stage('tune');
  await click('#engineering [data-panel=notes]');
  await page.locator('#eng-format').selectOption('bundle');
  await stage('export');
  const plain = join(profile, '纯原版-交付包.zip');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, plain);
  await click('#eng-export');
  await stage('where');
  assert.ok(!Object.hasOwn(unzipSync(readFileSync(plain)), 'resources.zip'));
  await click('#eng-home');
  await stage('done');
  await shot('15-纯原版实包');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.locator('#engineering').waitFor({ state: 'hidden' });
  await page.locator('#file').setInputFiles(originalPath);
  await page.locator('#project:has-text("施工样例")').waitFor();
  await click('#studio header .theme-switch');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await page.setViewportSize({ width: 390, height: 730 });
  await menu('sounds');
  await click('#structure-launch [data-a=engineering]');
  await stage('choose');
  await click('#eng-range label:has(input[value=extended])');
  await stage('extended');
  assert.equal(
    (await page.locator(guide + ' .guide-outline').getAttribute('d')).match(/M/g)?.length,
    1,
  );
  assert.deepEqual(
    await page.locator('.guide-bands small').evaluateAll((items) =>
      items.map((item) => {
        const line = document.createRange();
        line.selectNodeContents(item);
        return [item.textContent, line.getClientRects().length];
      }),
    ),
    [
      ['调 6 次', 1],
      ['调 24 次', 1],
    ],
  );
  await shot('16-真实窄窗跨底座单目标');
  await checkPlay('390 px 深色跨底座播放按钮');
  await click(guide + ' [data-guide=heads]');
  await stage('heads');
  assert.equal(
    (await page.locator(guide + ' .guide-outline').getAttribute('d')).match(/M/g)?.length,
    1,
  );
  const [, , lower] = await checkPlay('390 px 深色采样头颅播放按钮');
  await page.mouse.click(lower.x, lower.y);
  await stage('tune');
  await page.setViewportSize({ width: 1440, height: 900 });
  await click('#engineering [data-panel=notes]');
  await page.locator('#eng-format').selectOption('bundle');
  await stage('export');
  const heads = join(profile, '采样头颅-交付包.zip');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, heads);
  await click('#eng-export');
  await stage('where');
  const headNames = Object.keys(unzipSync(readFileSync(heads))).sort();
  assert.ok(headNames.includes('resources.zip') && headNames.includes('transparent-heads.zip'));
  await click('#eng-home');
  await stage('done');
  await shot('17-头颅交付文件');
  if (await page.locator('[data-a=playback-plan]').count()) {
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.locator('#engineering').waitFor({ state: 'hidden' });
    await click('[data-a=playback-plan]');
    await page.getByRole('radio', { name: /允许资源包/ }).check();
    await page.locator('#playback-source').waitFor();
    await page.locator('#playback-output').waitFor();
    await shot('18-写音游戏声音');
    for (const side of ['source','output']) {
      await click('#playback-' + side);
      await page.locator('#playback-' + side + '[aria-pressed=true]').waitFor();
      assert.equal(await page.isVisible('#engineering'), false);
      assert.equal(await page.isVisible('#playback-main'), true);
    }
    await page.keyboard.press('Escape');
    await page.locator('.playback-panel').waitFor({ state: 'hidden' });
    await menu('sounds');
    await click('#structure-launch [data-a=engineering]');
    await stage('choose');
    assert.equal(await page.locator('#eng-scheme').inputValue(), 'auto');
    assert.equal(await page.locator('#eng-legacy-range').isVisible(), false);
    await click(guide + ' [data-guide=mixed]');
    await stage('mixed');
    await shot('19-沿用当前允许资源包');
    assert.match(await page.locator(guide + ' h2').innerText(), /当前工程的输出/);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
  console.log('主线：导入一首曲子与放进游戏');
  await page.setViewportSize({ width: 1440, height: 900 });
  // Without a remembered version the card makes people choose one.
  await page.evaluate(() => localStorage.removeItem('rsnote-game-version'));
  await menu('import');
  await stage('0');
  await click(guide + ' [data-guide=sample-import]');
  await page.locator('dialog[open] #score-import').waitFor({ timeout: 30000 });
  await stage('1');
  assert.equal(await page.innerText('#version-current'), '还没选');
  assert.equal(await page.isDisabled('dialog [type=submit]'), true);
  assert.equal(await page.isVisible('#version-panel #game'), true);
  assert.equal(await page.isVisible('#mapping'), false);
  await shot('20-导入确认卡选版本');
  await click('#game [data-choice="26.1.2"]');
  await stage('2');
  assert.equal(await page.innerText('#version-current'), 'Java 26.1.2');
  assert.equal(await page.isVisible('#version-panel'), false);
  assert.equal(await page.innerText('#dialog-title'), '还原「山谷来信」');
  await shot('21-导入确认卡');
  await click(guide + ' [data-guide=close]');
  if (await page.isVisible('#offline')) await page.locator('#offline').check();
  await click('dialog [type=submit]');
  await page.locator('#project:has-text("山谷来信")').waitFor({ timeout: 30000 });
  await menu('build');
  await stage('0');
  await click('#structure-launch [data-a=engineering]');
  await stage('1');
  assert.equal(await page.isVisible('#engineering.simple'), true);
  for (const hidden of ['#eng-format', '#eng-layout', '#eng-library', '#eng-width', '#eng-canvas', '[data-panel=notes]'])
    assert.equal(await page.isVisible(hidden), false, hidden);
  assert.match(await page.innerText('#eng-pack-note'), /游戏原声|资源包/);
  assert.equal(await page.innerText('#eng-export'), '导出到游戏');
  await shot('22-放进游戏首屏');
  await click(guide + ' [data-guide=skip]');
  await stage('2');
  const restored = join(profile, '山谷来信-交付包.zip');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, restored);
  await click('#eng-export');
  await stage('3');
  // The sample is larger than one structure block, so it ships as pieces.
  const restoredNames = Object.keys(unzipSync(readFileSync(restored)));
  assert.ok(restoredNames.some((name) => /^structure\.(nbt|zip)$/.test(name)), restoredNames.join());
  assert.match(await page.innerText('#eng-delivered'), /structure\.(nbt|zip)/);
  await shot('23-放进游戏导出后');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.locator('#engineering').waitFor({ state: 'hidden' });
  assert.equal(readFileSync(originalPath, 'utf8'), original);
  assert.deepEqual(errors, []);
  writeFileSync(
    join(evidence, '交付文件.json'),
    JSON.stringify(
      {
        extended: names,
        vanilla: Object.keys(unzipSync(readFileSync(plain))).sort(),
        heads: headNames,
      },
      null,
      2,
    ),
  );
  console.log(
    'PASS: 14 项真实课程，导入确认卡与放进游戏首屏，写音、播放和撤销，重开及已有工程，三方案、阻断、三份真实 ZIP、窄窗、跳过恢复及偏好。',
  );
} catch (error) {
  const page = await app.firstWindow();
  await page.screenshot({ path: join(evidence, '未通过时界面.png'), animations: 'disabled' });
  console.error({
    errors,
    panel: await page.locator('#onboarding-panel').textContent(),
    dialogs: await page.locator('dialog[open]').allTextContents(),
  });
  throw error;
} finally {
  await app.close();
}
