// Run from app after npm run compile. Uses the hidden, muted Electron adapter.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { launchElectron, structureAdvanced } from './headless.ts';
import { track } from '../domain/score.js';
import { threeRouteProject } from './playback-circuit-fixture.ts';

mkdirSync('test-output', { recursive: true });
const profile = mkdtempSync(resolve('test-output/playback-plan-'));
console.log('Evidence: ' + profile);
const project = threeRouteProject();
const old = { ...project, buildSoundScheme: undefined, name: '未配置方案的旧工程' };
const tracks = JSON.stringify(project.tracks);
const fixture = (filename: string, score: typeof project | typeof old) => {
  const path = join(profile, filename);
  writeFileSync(path, JSON.stringify({ format: 'RSNote-prototype-1', schema: 1, project: score,
    view: { z: 16, writing: true } }));
  return path;
};
const imported = fixture('import.rsn', project);
const older = fixture('old.rsn', old);
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: profile, auto: false }));
const app = await launchElectron({ profile });
try {
  const page = await app.firstWindow();
  await structureAdvanced(page);
  page.setDefaultTimeout(7000);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', async e => { errors.push(e.message()); await e.dismiss(); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('#entries [data-a=open]').waitFor();
  await page.context().setOffline(true);
  await page.click('#home [data-a=new]');
  await page.click('#game [data-choice="26.1.2"]');
  // 新建只有两项；进阶项在「游戏声音」里。
  assert.equal(await page.locator('#new-mode input').count(), 2);
  await page.locator('#offline').check();
  await page.click('dialog [type=submit]');
  const entry = page.locator('#transport [data-a=playback-plan]');
  async function open() {
    await entry.click();
    await page.locator('dialog[open] #playback-main').waitFor();
  }
  async function scheme(value: string) {
    const toggle = page.locator('#playback-advanced .disclosure-toggle');
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
    await page.selectOption('#playback-scheme', value);
  }
  await open();
  assert.equal(await page.isVisible('#playback-scheme'), false);
  await scheme('custom');
  assert.match(await entry.getAttribute('aria-label'), /允许资源包 · 按音轨或音符指定/);
  const guide = page.locator('#hint.mode-tip:popover-open');
  const help = page.locator('[data-mode-guide=playback-scheme]');
  await help.hover();
  await guide.waitFor();
  assert.equal(await guide.locator('.scene article').count(), 3);
  assert.equal(await guide.locator('.mode-table > div').count(), 5);
  assert.match(await guide.locator('[aria-current]').innerText(), /按音轨或音符指定/);
  await shot('mode-guide-new');
  await page.locator('#hint .scene').hover();
  await page.waitForTimeout(240);
  assert.ok(await guide.isVisible());
  await help.click();
  await page.mouse.move(2,2);
  assert.equal(await guide.locator('.key').count(),88);
  assert.equal(await guide.locator('.blue').count(),25);
  await shot('tour-vanilla');
  await guide.getByText('资源包扩展音域',{exact:true}).click();
  assert.equal(await guide.locator('.cube.glowstone').count(),2);
  await guide.locator('.listen').nth(2).click();
  await guide.locator('.hot[data-key="96"]').waitFor();
  await shot('tour-extended');
  await guide.getByText('头颅独立发声',{exact:true}).click();
  assert.equal(await guide.locator('.cube.dirt').count(),3);
  assert.equal(await guide.locator('.cube.head').count(),3);
  assert.equal(await guide.locator('.hot').count(),0);
  const hideHeads = guide.getByRole('switch', { name: '隐藏头颅' });
  const faces = guide.locator('.cube.head .front:visible');
  assert.equal(await faces.count(), 3);
  await shot('tour-heads-visible');
  await hideHeads.check();
  assert.equal(await faces.count(), 0);
  assert.equal(await guide.locator('.cube.note_block .front:visible').count(), 3);
  await guide.getByText('依次试听').click();
  for (const key of [60,76,96]) await guide.locator('.hot[data-key="'+key+'"]').waitFor();
  await shot('tour-heads-hidden');
  await guide.getByText('停止试听').click();
  await hideHeads.uncheck();
  assert.equal(await faces.count(), 3);
  await shot('tour-heads');
  // 停止试听后高亮在下一帧才清掉。
  await guide.locator('.hot').first().waitFor({ state: 'detached' });
  assert.ok(await guide.isVisible());
  await page.keyboard.press('Escape');
  assert.ok(!await guide.isVisible() && await page.isVisible('#playback-scheme'));
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  await open();
  await page.locator('#playback-scheme').waitFor();
  assert.match(await page.innerText('#playback-identity'), /音轨名称.*旋律/s);
  assert.match(await page.innerText('#playback-identity'), /乐器.*竖琴/s);
  for (const id of ['current-track','note-route','details','audition'])
    assert.ok(!await page.isVisible('#playback-' + id),id);
  await shot('custom-empty');
  await page.setViewportSize({width:390,height:670});
  // Let the resize handler dismiss old hints before Tab queues the keyboard preview.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // 打开时焦点在「游戏声音」的两项上；进阶展开时，从建造方式 Tab 到图解。
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLInputElement)?.name), 'playback-main');
  await page.focus('#playback-scheme');
  await page.keyboard.press('Tab');
  await guide.waitFor();
  assert.ok(await guide.evaluate(el => {
    const b = el.getBoundingClientRect();
    return b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth &&
      el.scrollWidth <= el.clientWidth;
  }));
  await shot('mode-guide-narrow');
  await page.keyboard.press('Enter');
  await guide.getByText('头颅独立发声',{exact:true}).click();
  await hideHeads.check();
  assert.equal(await faces.count(), 0);
  assert.ok(await guide.evaluate(el => el.scrollWidth <= el.clientWidth));
  await shot('tour-heads-narrow');
  await page.keyboard.press('PageDown');
  assert.ok(await guide.evaluate(el => el.scrollTop > 0 || el.scrollHeight <= el.clientHeight));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:1440,height:900});
  await page.setInputFiles('#file', imported);
  await page.click('[data-a=brush]');
  await page.locator('#brush-menu .brush-option').nth(1).locator('.tone').hover();
  await page.waitForTimeout(200);
  await shot('voice-hover');
  for (const item of [0, 1]) {
    const row = page.locator('#brush-menu .brush-option').nth(item);
    await row.locator('.tone').hover();
    await page.waitForTimeout(180);
    assert.ok(await row.evaluate(el => {
      const tone = el.querySelector('.tone');
      const speaker = el.querySelector('.icon-btn').getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return getComputedStyle(tone).backgroundColor === 'rgba(0, 0, 0, 0)' &&
        getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)' &&
        Math.abs(speaker.top + speaker.height / 2 - box.top - box.height / 2) < 1 &&
        box.right - speaker.right >= 5;
    }));
  }
  assert.ok(await page.locator('#keep').evaluate(el => {
    const r = el.getBoundingClientRect(), parent = el.parentElement.getBoundingClientRect();
    return Math.abs(r.top+r.height/2-parent.top-parent.height/2)<1;
  }));
  await page.keyboard.press('Escape');
  await entry.focus();
  await page.keyboard.press('Enter');
  await page.locator('#playback-main').waitFor();
  assert.equal(await page.inputValue('#playback-scheme'), 'auto');
  assert.equal(await page.isChecked('#playback-main input[value=auto]'), true);
  assert.equal(await page.isVisible('#playback-scheme'), false);
  assert.match(await page.innerText('#playback-summary'), /游戏原声 15、借用方块 2、头颅 1。要配套资源包/);
  assert.equal(await page.locator('#playback-issues .disclosure-toggle svg').count(), 1);
  await page.locator('#playback-issues .disclosure-toggle').press('Enter');
  assert.equal(await page.locator('#playback-issues .disclosure-toggle').getAttribute('aria-expanded'), 'true');
  await page.locator('#playback-issues .disclosure-toggle').press('Enter');
  const song = async () => page.evaluate(async () => {
    const path = './session.js';
    return (await import(path)).state.p;
  });
  const close = async () => {
    await page.keyboard.press('Escape');
    await page.locator('dialog').waitFor({ state: 'hidden' });
  };
  async function shot(name: string) {
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.allSettled(document.querySelector('dialog').getAnimations({ subtree: true })
        .map(animation => animation.finished));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await page.screenshot({ path: join(profile, name + '.png') });
  };
  await page.evaluate(() => document.documentElement.dataset.theme = 'light');
  await shot('writing-light-desktop');
  await page.click('#playback-advanced .disclosure-toggle');
  await page.click('[data-mode-guide=playback-scheme]');
  await guide.waitFor();
  assert.match(await guide.locator('[aria-current]').innerText(), /允许资源包/);
  await shot('mode-guide-light');
  await page.keyboard.press('Tab');
  assert.ok(await guide.locator('.tour-close:focus').count());
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await guide.locator('.cube.glowstone .front').first().waitFor();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
  assert.ok(await hideHeads.evaluate(el => el === document.activeElement));
  await page.keyboard.press('Space');
  assert.equal(await faces.count(), 0);
  await shot('tour-heads-light');
  await page.keyboard.press('Space');
  assert.equal(await faces.count(), 3);
  await page.keyboard.press('Escape');
  // 鼠标还停在图解按钮上，移开后悬停预览才不会再出现。
  await page.mouse.move(2, 2);
  await guide.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#playback-scheme option').count(),5);
  assert.equal(await page.isVisible('#playback-notes'), false);
  assert.equal(await page.isVisible('.playback-controls'), false);
  await page.evaluate(() => {
    const start = AudioBufferSourceNode.prototype.start;
    (window as any).starts = 0;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.length) (window as any).starts++;
      return start.apply(this, args);
    };
  });
  for (const mode of ['source','output']) {
    await page.evaluate(() => { (window as any).starts = 0; });
    await page.click('#playback-' + mode);
    await page.waitForFunction(() => (window as any).starts > 0);
    assert.equal(await page.isVisible('#engineering'), false);
    assert.equal(await page.getAttribute('#playback-' + mode,'aria-pressed'), 'true');
  }
  await shot('inline-preview');
  await page.click('#playback-output');
  assert.equal(await page.getAttribute('#playback-output','aria-pressed'), 'false');
  await close();
  await open();
  await page.click('#playback-details .disclosure-toggle');
  await page.click('#playback-next');
  assert.match(await page.innerText('#playback-notes'), /头颅[^\n]*\n[^\n]*音符盒上方要空一格放头颅/);
  await page.locator('#playback-notes li:has(span[title="18 刻"])').getByRole('button', { name: '定位' }).click();
  assert.ok(await page.locator('#grid [data-n].picked, #grid [data-n].selected').count() ||
    await page.evaluate(async () => {
      const path = './session.js';
      return (await import(path)).state.selected.length === 1;
    }));
  await open();
  await scheme('custom');
  assert.equal(await page.locator('#playback-track-route option:checked').textContent(), '自动安排（默认）');
  assert.equal(await page.locator('#playback-note-route option:checked').textContent(), '沿用音轨设置');
  await shot('custom-selected');
  await page.click('#playback-details .disclosure-toggle');
  await page.locator('#playback-notes').waitFor();
  await page.selectOption('#playback-track-route', 'head');
  assert.match(await page.innerText('#playback-notes'), /头颅（跟随音轨）/);
  await page.selectOption('#playback-note-route', 'auto');
  assert.match(await page.innerText('#playback-notes'), /这个音单独设成了自动/);
  await page.selectOption('#playback-note-route', '');
  assert.match(await page.innerText('#playback-notes'), /头颅（跟随音轨）/);
  await page.selectOption('#playback-track-route', '');
  assert.match(await page.innerText('#playback-notes'), /（跟随全曲）/);
  await close();
  const selectable = project.tracks[0].clips[0].ns.filter(n => n.t === 16 || n.t === 17);
  async function selectNotes() {
    await page.click('[data-a=pointer]');
    for (const [i, note] of selectable.entries())
      await page.locator(`#grid [data-n="${note.id}"]`).click(i ? { modifiers: ['Shift'] } : {});
  }
  await selectNotes();
  await open();
  await page.selectOption('#playback-note-route', 'head');
  assert.equal((await song()).tracks[0].clips[0].ns.filter(n => n.soundRoute === 'head').length, 2);
  await close();
  await entry.focus();
  await page.keyboard.press('Control+z');
  assert.equal(JSON.stringify((await song()).tracks), tracks);
  await page.keyboard.press('Control+Shift+z');
  assert.equal((await song()).tracks[0].clips[0].ns.filter(n => n.soundRoute === 'head').length, 2);
  await page.setViewportSize({ width: 1020, height: 720 });
  await page.evaluate(() => document.documentElement.dataset.theme = 'dark');
  await selectNotes();
  await open();
  await shot('custom-dark-narrow');
  assert.equal(await page.locator('.playback-panel').evaluate(e => e.scrollWidth <= e.clientWidth), true);
  await page.click('#playback-output');
  assert.equal(await page.isVisible('#engineering'), false);
  assert.equal(await page.getAttribute('#playback-output','aria-pressed'), 'true');
  await close();
  await page.click('[data-a=engineering]');
  await page.click('[data-mode-guide=eng-scheme]');
  await guide.waitFor();
  await page.keyboard.press('Escape');
  await page.click('#eng-play');
  await page.locator('#eng-play[aria-label=暂停]').waitFor();
  assert.equal(await page.isChecked('#eng-listen input[value=output]'), true);
  assert.equal(await page.locator('#eng-detail').count(),0);
  await page.click('#eng-closeup');
  await shot('structure-output-dark-narrow');
  const bundlePath = join(profile, 'custom-output.zip');
  await destination(bundlePath);
  await page.selectOption('#eng-format', 'bundle');
  await page.click('#eng-export');
  await page.getByText(/已导出/, { exact: false }).filter({ visible: true }).first().waitFor();
  const bundle = unzipSync(readFileSync(bundlePath));
  const resources = unzipSync(bundle['resources.zip']);
  assert.deepEqual(Object.keys(JSON.parse(strFromU8(resources['assets/minecraft/sounds.json']))),
    ['block.note_block.flute']);
  const heads = JSON.parse(strFromU8(resources['assets/rsnote/sounds.json']));
  assert.ok(Object.hasOwn(heads, 'note.harp.87'));
  assert.ok(bundle['structure.nbt']);
  await page.selectOption('#eng-scheme', 'no-heads');
  assert.equal((await song()).buildSoundScheme, 'custom');
  assert.ok(await page.isDisabled('#eng-export'));
  await page.selectOption('#eng-scheme', 'heads');
  assert.ok(await page.isVisible('#eng-closeup'));
  await page.selectOption('#eng-scheme', 'vanilla');
  assert.equal(await page.isDisabled('#eng-export'), true);
  assert.equal(await page.isDisabled('#eng-play'), false);
  assert.equal(await page.isChecked('#eng-listen input[value=source]'), true);
  assert.match(await page.innerText('#eng-empty'), /D♯6 超出竖琴的原版音域（/);
  assert.match(await page.innerText('#eng-issues'), /D♯6 超出竖琴的原版音域[\s\S]*允许资源包/);
  assert.doesNotMatch(await page.innerText('#eng-issues'), /更改目标版本/);
  await page.click('#eng-play');
  await page.locator('#eng-play[aria-label=暂停]').waitFor();
  await page.click('#eng-play');
  await page.click('#eng-apply');
  assert.equal((await song()).buildSoundScheme, 'vanilla');
  await shot('structure-conflict-dark-narrow');
  await close();
  await entry.focus();
  await page.keyboard.press('Control+z');
  assert.equal((await song()).buildSoundScheme, 'custom');
  await page.keyboard.press('Control+Shift+z');
  assert.equal((await song()).buildSoundScheme, 'vanilla');
  const saved = join(profile, 'saved.rsn');
  await destination(saved);
  await page.keyboard.press('Control+Shift+s');
  await page.waitForFunction(() => !document.querySelector('#project')?.textContent?.endsWith('*'));
  assert.equal(JSON.parse(readFileSync(saved, 'utf8')).project.buildSoundScheme, 'vanilla');
  await page.setInputFiles('#file', saved);
  await page.waitForFunction(async () => {
    const path = './session.js';
    return (await import(path)).state.historyList.length === 0;
  });
  await open();
  assert.equal(await page.inputValue('#playback-scheme'), 'vanilla');
  assert.equal(await page.isChecked('#playback-main input[value=vanilla]'), true);
  await scheme('custom');
  assert.equal((await song()).tracks[0].clips[0].ns.filter(n => n.soundRoute === 'head').length, 2);
  await close();
  const draftId = (await song()).id;
  await page.click('#menus [data-a="menu:0"]');
  await page.click('#popup [data-a=home]');
  // 一份工程一行：未保存的修改挂在文件行上，行号是文件的，不是自动备份的。
  const rowId = await page.evaluate(async (id) =>
    (await (window as any).desktop.recent()).find((r: any) => r.draftId === id || r.id === id)?.id, draftId);
  assert.ok(rowId);
  await page.locator(`[data-a="recent:${rowId}"]`).click();
  await page.locator('#recovery-notice').filter({ hasText: '已找回上次没保存的修改' }).waitFor();
  await open();
  assert.equal(await page.inputValue('#playback-scheme'), 'custom');
  assert.equal((await song()).tracks[0].clips[0].ns.filter(n => n.soundRoute === 'head').length, 2);
  await close();
  await page.setInputFiles('#file', older);
  await page.waitForFunction(() => document.title.startsWith('未配置方案的旧工程'));
  await open();
  assert.equal(await page.inputValue('#playback-scheme'), '');
  assert.equal(await page.isVisible('#playback-legacy'), true);
  assert.equal(await page.locator('#playback-main input:checked').count(), 0);
  assert.match(await entry.innerText(), /旧版设置/);
  await shot('legacy-upgrade');
  assert.equal((await song()).buildSoundScheme, undefined);
  await close();
  await page.click('[data-a=engineering]');
  await page.locator('dialog[open] #eng-scheme').waitFor();
  assert.equal(await page.inputValue('#eng-scheme'), '');
  assert.ok(await page.locator('#eng-legacy-range input').count() >= 6);
  await close();
  const multi = fixture('multi.rsn', { ...project, name: '分轨设置',
    tracks: [...project.tracks, track('伴奏', 1)] });
  await page.setInputFiles('#file', multi);
  await page.waitForFunction(() => document.title.startsWith('分轨设置'));
  await open();
  await scheme('custom');
  await page.selectOption('#playback-current-track', '1');
  assert.match(await page.innerText('#playback-identity'), /乐器/);
  await page.selectOption('#playback-track-route', 'head');
  assert.equal((await song()).tracks[1].soundRoute, 'head');
  assert.equal((await song()).tracks[0].soundRoute, undefined);
  assert.equal(await page.isVisible('#playback-details'), false);
  await shot('custom-tracks');
  await page.selectOption('#playback-current-track', '0');
  assert.equal(await page.inputValue('#playback-track-route'), '');
  await close();
  assert.deepEqual(errors, []);
} finally {
  await app.close();
}

async function destination(path: string) {
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, path);
}
