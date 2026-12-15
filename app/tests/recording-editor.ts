// Run from app with node tests/recording-editor.ts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { blank, clip, midi, note, uid } from '../domain/score.js';
import { validate } from '../domain/validate.js';
import type { Sample } from '../domain/samples.ts';
import { encodeMono } from '../native/samples.ts';
import { Drafts } from '../native/storage.js';
import { compile } from '../scripts/compile.ts';
import { icons } from '../ui/icons.ts';
import { launchElectron } from './headless.ts';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/recording-editor-'));
console.log(dir);
const profile = join(dir, 'profile');
mkdirSync(profile);
compile(join(dir, '.build'));
copyFileSync('package.json', join(dir, 'package.json'));
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));

const samples = await Promise.all([12, 13].map(async (k): Promise<Sample> => {
  const raw = await encodeMono(Float32Array.from({ length: 12800 }, (_, i) => Math.sin(i / k) * 0.1), 16000);
  return {
    id: 'harp', root: midi(k, 0), name: '合成测试夹具', file: 'fixture.ogg',
    source: '测试来源', license: '测试', original: raw.toString('base64'),
    ogg: raw.toString('base64'), sha256: createHash('sha256').update(raw).digest('hex'),
    layer: { articulation: 'pizz', velocity: [0.4, 0.6], source: '测试来源' },
    recordedDurationMs: 800,
  };
}));
const timed = await encodeMono(Float32Array.from({ length: 6400 }, (_, i) => Math.sin(i / 14) * 0.1), 16000);
samples.push({
  ...samples[0], file: 'timed.ogg',
  original: timed.toString('base64'), ogg: timed.toString('base64'),
  sha256: createHash('sha256').update(timed).digest('hex'),
  layer: {
    ...samples[0].layer,
    durationMs: [300, 300],
    source: '测试来源 · 录音详情换行测试：以较长的来源说明检查窄屏展开时文件名、力度、适用谱面时值和来源可以完整阅读。',
  },
  recordedDurationMs: 400,
});
for (const articulation of ['pizzicato', 'staccato', 'sustain', 'custom breath']) {
  samples.push({ ...samples[0], layer: { ...samples[0].layer, articulation } });
}
const project = { ...blank(), revision: uid(), gameVersion: '1.21.5', samples };
const written = [note(2, 0, 12), note(6, 0, 13)];
project.tracks[0].clips.push(clip(0, 16, written));
await new Drafts(join(profile, 'drafts')).write({
  format: 'RSNote-prototype-1', schema: 1, project, view: { z: 16, writing: true },
});

const app = await launchElectron({ source: dir, profile });
try {
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', async dialog => { errors.push(dialog.message()); await dialog.dismiss(); });
  page.setDefaultTimeout(6000);
  const shot = (name: string) => page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' });
  async function checkRecordingDisclosure(selector: string, details: RegExp, screenshot: string) {
    assert.equal(await page.locator(`${selector} details, ${selector} summary`).count(), 0);
    const group = page.locator(selector).first();
    await group.waitFor();
    const button = group.getByRole('button', { name: '录音详情' });
    const svg = button.locator('svg');
    const panel = group.locator('.control-fold');
    assert.equal(await button.evaluate(el => el.textContent.trim()), '录音详情');
    assert.equal(await svg.getAttribute('fill'), 'none');
    assert.equal(await svg.getAttribute('stroke'), 'currentColor');
    assert.equal(await svg.locator('path').getAttribute('d'), icons.down);
    assert.equal(await button.getAttribute('aria-controls'), await panel.getAttribute('id'));
    assert.equal(await button.getAttribute('aria-expanded'), 'false');
    assert.ok(await panel.evaluate(el => (el as HTMLElement).inert));
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    assert.ok(await panel.evaluate(el => parseFloat(getComputedStyle(el).transitionDuration) > 0));
    assert.ok(await svg.evaluate(el => parseFloat(getComputedStyle(el).transitionDuration) > 0));
    await button.press('Space');
    assert.equal(await button.getAttribute('aria-expanded'), 'true');
    assert.ok(await button.evaluate(el => el === document.activeElement && el.matches(':focus-visible')));
    assert.equal(await panel.evaluate(el => (el as HTMLElement).inert), false);
    await panel.locator('small').filter({ hasText: details }).waitFor();
    await shot(screenshot + '-expanded');
    const layout = await panel.locator('small').evaluate(el => ({
      lines: el.getClientRects().length,
      fits: el.parentElement.scrollWidth <= el.parentElement.clientWidth,
    }));
    assert.ok(layout.fits);
    if (screenshot !== 'editor-narrow') assert.ok(layout.lines > 1);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await panel.evaluate(el => getComputedStyle(el).transitionDuration), '0s');
    assert.equal(await svg.evaluate(el => getComputedStyle(el).transitionDuration), '0s');
    await button.press('Enter');
    assert.equal(await button.getAttribute('aria-expanded'), 'false');
    assert.ok(await panel.evaluate(el => (el as HTMLElement).inert));
    assert.ok(await button.evaluate(el => el === document.activeElement));
    await shot(screenshot);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
  await page.setViewportSize({ width: 800, height: 720 });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  const click = (id: string) => page.click('[data-a="' + id + '"]');
  await click('recent:' + project.id);
  const score = () => page.evaluate(async () => {
    const entry = './session.js';
    return (await import(entry)).state.p.tracks[0].clips[0].ns.map(({ articulation, a }) => [articulation ?? null, a]);
  });
  const selection = async () => page.evaluate(async ids => {
    const session = './session.js', workspace = './workspace.js';
    (await import(session)).state.selected = ids;
    (await import(workspace)).render();
  }, written.map(n => n.id));
  await selection();
  await click('recording');
  assert.match(await page.innerText('#recording-status'), /2 缺样/);
  for (const [label, value] of [
    ['拨弦', 'pizz'], ['拨弦', 'pizzicato'], ['断奏', 'staccato'],
    ['持续音', 'sustain'], ['custom breath', 'custom breath'],
  ]) {
    assert.equal(await page.textContent(`#recording-articulation option[value="layer:${value}"]`), label);
    await page.selectOption('#recording-articulation', 'layer:' + value);
    await page.fill('#recording-velocity', '50');
    assert.match(await page.innerText('#recording-results'), new RegExp('原样 · ' + label));
  }
  await page.selectOption('#recording-articulation', 'layer:pizz');
  await page.fill('#recording-velocity', '50');
  assert.match(await page.innerText('#recording-status'), /2 原样/);
  assert.match(await page.innerText('#recording-results'), /原样 · 拨弦 · 谱面自然尾音 · 录音 800 毫秒 · 音尾越过同轨下一起音 400 毫秒/);
  assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [800, 720]);
  await checkRecordingDisclosure('#recording-results .disclosure', /fixture\.ogg.*测试来源/s, 'editor-narrow');
  await page.locator('#recording-results [data-preview]').first().click();
  await page.click('dialog [type=submit]');
  assert.deepEqual(await score(), [['pizz', .5], ['pizz', .5]]);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await score(), written.map(n => [null, n.a]));
  await page.keyboard.press('Control+Shift+z');
  assert.deepEqual(await score(), [['pizz', .5], ['pizz', .5]]);
  const tile = page.locator('[data-n="' + written[0].id + '"]');
  await tile.scrollIntoViewIfNeeded();
  await tile.hover();
  const edge = await tile.locator('.durationEdge').boundingBox();
  const { x, y } = { x: edge.x + edge.width / 2, y: edge.y + edge.height / 2 };
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 32, y, { steps: 4 });
  await page.mouse.up();
  assert.deepEqual(await page.evaluate(async () => {
    const path = './session.js';
    return (await import(path)).state.p.tracks[0].clips[0].ns[0].tail;
  }), { kind: 'recording', ticks: 3 });
  await click('recording');
  assert.match(await page.innerText('dialog[open] #recording-results'), /原样 · 拨弦 · 谱面 300 毫秒 · 录音 400 毫秒/);
  await page.setViewportSize({ width: 600, height: 720 });
  const timedDetails = /timed\.ogg.*适用谱面 300 毫秒/s;
  await checkRecordingDisclosure('#recording-results .disclosure', timedDetails, 'editor-timed-selection');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 800, height: 720 });
  await click('duration');
  await checkRecordingDisclosure('#duration-recording-details', timedDetails, 'editor-duration');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');

  await click('engineering');
  assert.ok(await page.isChecked('#eng-range input[value=vanilla]'));
  assert.equal(await page.inputValue('#eng-format'), 'litematic');
  await page.click('#eng-range label:has(input[value=recordings])');
  assert.match(await page.innerText('#eng-detail-summary'), /头颅 0 个/);
  await page.click('#eng-detail .disclosure-toggle');
  await page.locator('#eng-explain').filter({ hasText: /2 段独立实录/ }).waitFor();
  await page.click('#eng-detail .disclosure-toggle');
  await page.click('#eng-range label:has(input[value=hybrid])');
  assert.match(await page.innerText('#eng-detail-summary'), /头颅 0 个/);
  await page.click('#eng-range label:has(input[value=recording-heads])');
  assert.match(await page.innerText('#eng-detail-summary'), /头颅 2 个（各占上方 1 格）/);
  await page.evaluate(() => {
    const started = [];
    Object.assign(window, { recordingStarts: started });
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      started.push({ rate: this.playbackRate.value, duration: this.buffer?.duration, args });
      return Reflect.apply(start, this, args);
    };
  });
  await page.click('#eng-closeup');
  assert.match(await page.innerText('#eng-info'), /原样 · 拨弦 · 谱面自然尾音 · 录音 800 毫秒/);
  await page.waitForFunction(() => (window as any).recordingStarts.length === 1);
  const [playback] = await page.evaluate(() => (window as any).recordingStarts);
  assert.equal(playback.rate, 1);
  assert.equal(playback.args.length, 1);
  assert.ok(Math.abs(playback.duration - .8) < .01);
  await page.click('#eng-detail .disclosure-toggle');
  await page.locator('#eng-recording-details').filter({ hasText: /fixture\.ogg.*测试来源/ }).waitFor();
  await page.click('#eng-detail .disclosure-toggle');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await shot('structure-dark');
  const file = join(dir, 'plan.json');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, file);
  await page.selectOption('#eng-format', 'json');
  await page.click('#eng-export');
  await page.locator('#eng-msg').filter({ hasText: '已导出' }).waitFor();
  const plan = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(plan.sounds.soundMode, 'recordings');
  assert.equal(plan.materials.player_head, 2);
  assert.deepEqual(plan.sounds.events.map(event => event.recording.sha256), samples.slice(0, 2).map(sample => sample.sha256));
  await page.click('#eng-apply');
  await page.keyboard.press('Escape');
  await click('engineering');
  assert.ok(await page.isChecked('#eng-range input[value=recording-heads]'));
  await page.keyboard.press('Escape');
  const saved = join(dir, 'recording.rsn');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, saved);
  await page.keyboard.press('Control+Shift+s');
  await page.evaluate(() => (window.desktop as any).preferences('get'));
  const reopened = validate(JSON.parse(readFileSync(saved, 'utf8'))).project;
  assert.equal(reopened.buildSoundMode, 'recordings');
  assert.deepEqual(reopened.tracks[0].clips[0].ns.map(n => [n.articulation, n.a]), [['pizz', .5], ['pizz', .5]]);
  await selection();
  await click('recording');
  await page.selectOption('#recording-articulation', 'auto');
  await page.click('dialog [type=submit]');
  assert.deepEqual(await score(), [[null, .5], [null, .5]]);

  await page.evaluate(async extra => {
    const session = './session.js', history = './history.js';
    const { state } = await import(session);
    (await import(history)).update('底座冲突测试夹具', () => {
      const c = state.p.tracks[0].clips[0];
      c.b = 40;
      for (const n of c.ns) n.articulation = 'pizz';
      c.ns.push(...extra);
    });
  }, [
    { ...note(10, 0, 12), a: .5, articulation: 'pizz', tail: { kind: 'recording', ticks: 3 } },
    ...Array.from({ length: 14 }, (_, j) => note(20 + j, j + 1, 12)),
  ]);
  await click('engineering');
  await page.click('#eng-range label:has(input[value=recordings])');
  assert.match(await page.innerText('#eng-detail-summary'),
    /发声底座 16\/17 · 缺额 1 · 可借 0 · 头颅 0 个/);
  assert.ok(await page.isDisabled('#eng-export'));
  await page.locator('#engineering').evaluate(el => { el.scrollTop = 0; });
  await shot('base-conflict');
  await page.click('#eng-detail .disclosure-toggle');
  await page.locator('#eng-explain').filter({ hasText: /已分配 16，总需求 17，缺额 1，剩余可借 0。\s+.*1 次触发有底座冲突/ }).waitFor();
  await page.locator('#eng-issues button').filter({ hasText: /没有独立的实录底座.*回到乐谱/ }).click();
  await page.waitForSelector('#engineering', { state: 'detached' });
  await click('engineering');
  await page.click('#eng-range label:has(input[value=hybrid])');
  assert.match(await page.innerText('#eng-detail-summary'),
    /发声底座 16\/16 · 缺额 0 · 可借 0 · 头颅 1 个（各占上方 1 格）/);
  assert.ok(await page.isEnabled('#eng-export'));
  await page.locator('#engineering').evaluate(el => { el.scrollTop = 0; });
  await shot('base-conflict-resolved');
  await page.click('#eng-detail .disclosure-toggle');
  await page.locator('#eng-explain').filter({ hasText: /0 次触发有底座冲突/ }).waitFor();
  assert.deepEqual(errors, []);
} finally {
  await app.close();
}
