// npm run compile && node tests/timing-ui.ts
// Hidden Electron, isolated profile and synthetic recordings. Checks sound hints and exact release.
import { launchElectron } from './headless.ts';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { unzipSync } from 'fflate';
import { Drafts } from '../native/storage.js';
import { blank, uid } from '../domain/score.js';
import { pcm } from '../cli/audio.js';
import { makeSample } from '../native/samples.ts';

mkdirSync('test-output', { recursive: true });
const profile = mkdtempSync(resolve('test-output/timing-ui-'));
console.log(profile);
const rate = 44100;
const take = (ms: number, durationMs: [number, number]) => {
  const length = (rate * ms) / 1000;
  return makeSample({
    id: 'harp', root: 60, file: ms + '.wav',
    bytes: pcm(Float32Array.from({ length }, (_, k) => 0.4 * Math.sin((2 * Math.PI * 261.6256 * k) / rate) * Math.exp(-k / length)), rate),
    layer: { articulation: 'natural', velocity: [0, 1], durationMs, source: '合成测试信号' },
  });
};
const samples = [await take(1000, [600, 1400]), await take(300, [100, 500])];
const note = (t: number, ticks: number) => ({ id: uid(), t, i: 0, k: 6, a: 0.6, tail: { kind: 'recording', ticks } });
const project = {
  ...blank(), name: '收音界面', revision: uid(), gameVersion: '1.21.9', samples,
  tracks: [{ name: '旋律', i: 0, mute: false, solo: false, clips: [{ id: uid(), a: 0, b: 40, ns: [note(0, 8), note(12, 2), note(20, 12)] }] }],
};
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: profile, auto: false }));
await new Drafts(join(profile, 'drafts')).write({ format: 'RSNote-prototype-1', schema: 1, project, view: { z: 16, writing: false } });
const app = await launchElectron({ profile });
try {
  const p = await app.firstWindow();
  await p.context().setOffline(true);
  p.setDefaultTimeout(8000);
  const errors: string[] = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', async (d) => { errors.push(d.message()); await d.dismiss(); });
  await p.setViewportSize({ width: 1540, height: 850 });
  await p.click('[data-a="recent:' + project.id + '"]');
  const open = async () => {
    await p.click('[data-a="engineering"]');
    await p.waitForSelector('#engineering');
  };
  const choose = (mode: string) => p.click(`#eng-range label:has(input[value=${mode}])`);
  const release = p.getByRole('switch', { name: '按音符时长淡出' });
  const help = p.locator('#eng-release-help');
  const tooltip = p.locator('#hint:popover-open');
  const releaseWording = /仅对用头颅播放的实录生效.*开启后，比音符长的录音.*音符结束时淡出.*减少尾音重叠.*关闭时，录音自然播完.*假如原录音长 2 秒.*只占 0\.8 秒.*到 0\.8 秒就收住.*会响满 2 秒.*短录音不会被拉长/;
  const viewport = () => p.viewportSize()!;
  async function verifyTooltip(selector: string, message: RegExp, hover = true) {
    const target = p.locator(selector);
    if (hover) await target.hover();
    await tooltip.waitFor();
    assert.match(await tooltip.innerText(), message);
    assert.equal(await tooltip.evaluate(el => el.parentElement === document.querySelector('#engineering')?.closest('dialog')), true);
    const rect = (await tooltip.boundingBox())!;
    const control = (await target.boundingBox())!;
    assert.ok(rect.x >= 0 && rect.x + rect.width <= viewport().width);
    assert.ok(rect.y >= 0 && rect.y + rect.height <= viewport().height);
    assert.ok(rect.y >= control.y + control.height || rect.y + rect.height <= control.y);
    return rect;
  }
  type Bounds = { x: number; y: number; width: number; height: number };
  const measurements: Record<string, Record<string, Bounds>> = {};
  async function capture(name: string, width: number, theme: 'light' | 'dark') {
    await p.setViewportSize({ width, height: 850 });
    await p.evaluate(theme => {
      document.documentElement.dataset.theme = theme;
      const engineering = document.querySelector('#engineering');
      engineering.scrollTop = engineering.closest('dialog').scrollTop = 0;
    }, theme);
    await p.mouse.move(1, 1);
    measurements[name] = await p.evaluate(() => Object.fromEntries(
      Object.entries({
        range: '#eng-range', input: '#eng-release', label: '.eng-release',
        text: '.eng-release span', detail: '#eng-detail .disclosure-toggle', listen: '#eng-listen',
      }).map(([name, selector]) => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return [name, { x: rect.x, y: rect.y + rect.height / 2, width: rect.width, height: rect.height }];
      }),
    ));
    await p.screenshot({ path: join(profile, name + '.png') });
    return measurements[name];
  }
  const aligned = (a: { y: number }, b: { y: number }) => assert.ok(Math.abs(a.y - b.y) <= 1, `${a.y} vs ${b.y}`);
  await open();
  assert.equal(await release.count(), 0);
  assert.match(await help.innerText(), /纯原版方案/);
  for (const [mode, wording] of [
    ['vanilla', /无需资源包.*25 档/],
    ['extended', /空闲底座.*资源包.*移调或合成/],
    ['heads', /头颅发声.*上方一格.*合成音.*资源包/],
    ['recordings', /匹配的录音.*自然尾音.*缺样/],
    ['hybrid', /优先用空闲底座.*才用头颅.*无法解决缺样/],
    ['recording-heads', /保留音色对应的底座.*上方一格.*仍可能移调或合成/],
  ] as const) {
    const label = `#eng-range label:has(input[value=${mode}])`;
    await verifyTooltip(label, wording);
    assert.equal(await p.locator(label + ' input').getAttribute('aria-describedby'), 'hint');
  }
  await verifyTooltip('#eng-mode', /额外敲击.*每个音符开头敲一次/);
  await verifyTooltip('#eng-listen label:has([value=source])', /原始乐谱.*自己的音色/);
  await p.locator('#eng-listen label:has([value=source])').click();
  assert.equal(await p.locator('#eng-space').isDisabled(), true);
  await tooltip.waitFor({ state: 'hidden' });
  await verifyTooltip('#eng-listen label:has([value=output])', /当前建造设置.*建造提示/);
  await p.locator('#eng-listen label:has([value=output])').click();
  assert.equal(await p.locator('#eng-space').isEnabled(), true);
  await verifyTooltip('label:has(#eng-space)', /左右声道.*距离变轻.*居中播放/);
  await p.mouse.move(1, 1);
  await tooltip.waitFor({ state: 'hidden' });
  await capture('vanilla-wide-dark', 1540, 'dark');
  await choose('heads');
  assert.equal(await release.count(), 0, 'legacy sample heads do not support duration fade');
  assert.match(await help.innerText(), /采样头颅使用旧式采样或合成音/);
  await choose('hybrid');
  assert.equal(await release.count(), 0, 'hybrid can assign all sounds to bases');
  assert.match(await help.innerText(), /没有可用的头颅实录/);
  await choose('recording-heads');
  assert.equal(await release.isChecked(), false);
  assert.match(await help.innerText(), /仅对用头颅播放的实录/);
  for (const theme of ['dark', 'light'] as const) {
    const wide = await capture('heads-wide-' + theme, 1540, theme);
    aligned(wide.input, wide.text);
    aligned(wide.label, wide.range);
    aligned(wide.label, wide.detail);
    const rect = await verifyTooltip('.eng-release', releaseWording);
    assert.ok(rect.height >= 48, 'long tooltip must wrap');
    await p.screenshot({ path: join(profile, 'tooltip-wide-' + theme + '.png') });
  }
  const wrapped = await capture('heads-wrapped-light', 760, 'light');
  aligned(wrapped.label, wrapped.range);
  assert.ok(wrapped.detail.y > wrapped.label.y);
  const narrow = await capture('heads-narrow-light', 650, 'light');
  aligned(narrow.input, narrow.text);
  aligned(narrow.label, narrow.listen);
  assert.ok(narrow.label.y > narrow.range.y);
  assert.ok(narrow.detail.y > narrow.label.y);
  assert.ok(await p.locator('.eng-sound').evaluate(el => el.scrollWidth <= el.clientWidth));
  await verifyTooltip('#eng-range label:has([value=recording-heads])', /缺少必需实录/);
  await p.screenshot({ path: join(profile, 'tooltip-narrow-light.png') });
  await capture('heads-narrow-dark', 650, 'dark');
  await verifyTooltip('.eng-release', releaseWording);
  await p.screenshot({ path: join(profile, 'tooltip-narrow-dark-mouse.png') });
  await p.mouse.move(1, 1);
  await tooltip.waitFor({ state: 'hidden' });
  await p.locator('#eng-range input[value=recording-heads]').focus();
  await p.keyboard.press('Tab');
  assert.equal(await release.evaluate(input => input === document.activeElement), true);
  await verifyTooltip('.eng-release', releaseWording, false);
  assert.equal(await release.getAttribute('aria-describedby'), 'eng-release-help hint');
  await p.screenshot({ path: join(profile, 'tooltip-narrow-dark-keyboard.png') });
  await p.keyboard.press('Escape');
  await tooltip.waitFor({ state: 'hidden' });
  assert.equal(await release.getAttribute('aria-describedby'), 'eng-release-help');
  assert.equal(await p.locator('#engineering').isVisible(), true);
  await p.keyboard.press('Space');
  assert.equal(await release.isChecked(), true);
  await p.locator('.eng-release span').click();
  assert.equal(await release.isChecked(), false);
  await p.keyboard.press('Escape');
  await open();
  assert.match(await help.innerText(), /纯原版方案/);
  await choose('recording-heads');
  assert.equal(await release.isChecked(), false);
  await p.locator('.eng-release span').click();
  await p.click('#eng-detail .disclosure-toggle');
  assert.match(await p.textContent('#eng-explain'), /按音符时长淡出 2 音，生成 2 个独立声音事件/);
  await p.click('#eng-detail .disclosure-toggle');
  await verifyTooltip('.eng-release', /短录音不会被拉长/);
  await choose('recordings');
  await tooltip.waitFor({ state: 'hidden' });
  assert.equal(await release.count(), 0);
  assert.match(await help.innerText(), /仅底座方案共用声音事件，实录保留自然尾音/);
  await capture('bases-narrow-dark', 650, 'dark');
  await choose('recording-heads');
  assert.equal(await release.isChecked(), true);
  await p.click('#eng-apply');
  assert.match(await p.innerText('#eng-msg'), /已写入工程/);
  await p.keyboard.press('Escape');
  await open();
  assert.equal(await release.isChecked(), true);
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
  }, join(profile, 'release.zip'));
  await p.selectOption('#eng-format', 'bundle');
  await p.click('#eng-export');
  await p.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#eng-export').disabled, null, { timeout: 30000 });
  const bundle = unzipSync(readFileSync(join(profile, 'release.zip')));
  const nbt = gunzipSync(bundle['structure.nbt']).toString('latin1');
  assert.equal(nbt.match(/\.release\.800/g)?.length, 1);
  assert.equal(nbt.match(/\.release\.200/g)?.length, 1);
  const pack = unzipSync(bundle['resources.zip']);
  assert.equal(Object.keys(pack).filter((k) => /\.release\.\d+\.ogg$/.test(k)).length, 2);
  await p.keyboard.press('Escape');
  await p.evaluate(async notes => {
    const session = './session.js', history = './history.js';
    const { state } = await import(session);
    (await import(history)).update('实录与原版混合测试', () => state.p.tracks[0].clips[0].ns.push(...notes));
  }, Array.from({ length: 15 }, (_, j) => ({ id: uid(), t: 24 + j, i: 1 + j, k: 12, a: 0.6 })));
  await open();
  await choose('hybrid');
  assert.match(await p.innerText('#eng-detail-summary'), /发声底座 16\/16.*头颅 1 个/);
  assert.match(await help.innerText(), /用底座播放的实录仍保留自然尾音。其他音色沿用原有发声方式/);
  assert.equal(await release.isChecked(), true);
  await capture('hybrid-wide-light', 1540, 'light');
  await p.click('#eng-detail .disclosure-toggle');
  assert.match(await p.textContent('#eng-explain'), /按音符时长淡出 1 音，生成 1 个独立声音事件/);
  await verifyTooltip('.eng-release', releaseWording);
  await p.locator('#engineering').evaluate(el => el.closest('dialog')!.close());
  await tooltip.waitFor({ state: 'hidden' });
  await p.evaluate(async id => {
    const session = './session.js', history = './history.js';
    const { state } = await import(session);
    const notes = state.p.tracks[0].clips[0].ns;
    (await import(history)).update('缺样测试', () => notes.push({ ...notes[0], id, t: 4, k: 7 }));
  }, uid());
  await open();
  await choose('recording-heads');
  assert.match(await p.innerText('#eng-detail-summary'), /缺样 1 音/);
  assert.match(await p.innerText('#eng-issues'), /缺实录层/);
  assert.equal(await p.locator('#eng-export').isDisabled(), true);
  assert.equal(await release.count(), 0);
  writeFileSync(join(profile, 'result.json'), JSON.stringify({ measurements, errors }, null, 2));
  assert.deepEqual(errors, []);
  console.log('timing-ui ok');
} finally {
  await app.close();
}
