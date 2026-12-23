// 「原版可用 / 需要资源包 / 几个音不响」与 GPL 音色提醒：工程标题区、轨头、放进游戏。
// 隐藏离屏 Electron、临时配置和合成工程。用法：npm run compile 后 node tests/pack-badge-ui.ts
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { blank, clip, keyFor, note, track, uid } from '../domain/score.js';
import { Drafts } from '../native/storage.js';
import { makeSample } from '../native/samples.ts';
import { pcm } from '../cli/audio.js';
import { packNeed } from '../domain/pack-need.ts';
import { launchElectron } from './headless.ts';
import { threeRouteProject } from './playback-circuit-fixture.ts';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/pack-badge-'));
writeFileSync(join(dir, 'preferences.json'), JSON.stringify({ directory: dir, auto: false, railWidth: 340 }));
console.log('Evidence: ' + dir);

// 混合工程：一条轨借用方块和头颅，一条轨只用游戏原声。
const mixed = threeRouteProject();
mixed.name = '山间混合';
mixed.tracks.push({ ...track('伴奏', 1), clips: [clip(0, 20, [note(0, 1, 12), note(4, 1, 14)])] });
const expected = packNeed(mixed);
assert.equal(expected.tracks[1]?.needsPack, false);
// 用了 TimGM6mb 的工程。
const samples = [];
for (const root of [48, 60])
  samples.push(await makeSample({
    id: 'harp', root, file: `harp-${root}.wav`, source: '本机 TimGM6mb.sf2', license: 'GPL-2.0',
    bytes: pcm(Float32Array.from({ length: 2400 }, (_, j) => 0.2 * Math.sin(j * 0.03)), 24000),
  }));
const gpl = { ...blank(), name: '潮汐', revision: uid(), gameVersion: '26.1.2', buildSoundScheme: 'auto' as const, samples,
  tracks: [{ ...track('弦乐', 0), clips: [clip(0, 40, [0, 8].map((t) => note(t, 0, keyFor(60, 0))))] }] };
const drafts = new Drafts(join(dir, 'drafts'));
for (const project of [mixed, gpl])
  await drafts.write({ format: 'RSNote-prototype-1', schema: 1, project, view: { z: 25, writing: true } });

const app = await launchElectron({ profile: dir });
try {
  const page = await app.firstWindow();
  await page.context().setOffline(true);
  page.setDefaultTimeout(9000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', async (d) => { errors.push(d.message()); await d.dismiss(); });
  await page.setViewportSize({ width: 1440, height: 860 });
  const hint = page.locator('#hint:popover-open');

  // 1. 标题区：「游戏声音」旁的标签，悬停显示原因。
  await page.click(`[data-a="recent:${mixed.id}"]`);
  await page.waitForSelector('#grid');
  const badge = page.locator('#transport .pack-badge[data-a=pack-status]');
  assert.equal((await badge.innerText()).trim(), '需要资源包');
  assert.equal(await badge.getAttribute('aria-label'), expected.message);
  assert.equal(await badge.locator('svg').count(), 1, '需要资源包用 SVG 图标');
  await badge.hover();
  await hint.waitFor();
  assert.equal(await hint.innerText(), expected.message);
  await page.screenshot({ path: join(dir, '01-title-hover.png'), clip: { x: 0, y: 0, width: 1440, height: 160 } });
  // 键盘聚焦同样显示原因。
  await page.mouse.move(1000, 18);
  await page.locator('#transport [data-a=playback-plan]').focus();
  await page.keyboard.press('Tab');
  assert.equal(await badge.evaluate((el) => el === document.activeElement), true);
  await hint.waitFor();
  assert.equal(await hint.innerText(), expected.message);
  // 点开就是「游戏声音」。
  await badge.click();
  await page.waitForSelector('dialog[open] #playback-main');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { state: 'hidden' });
  await page.mouse.move(1000, 18);
  await hint.waitFor({ state: 'hidden' });

  // 2. 轨头：混合工程每条轨都有小图标，可访问名称写清原因。
  const marks = page.locator('#trackList .pack-mark');
  assert.equal(await marks.count(), 2);
  assert.equal(await marks.nth(0).getAttribute('aria-label'), expected.tracks[0]!.message);
  assert.equal(await marks.nth(1).getAttribute('aria-label'), '本轨原版可用：只放结构就能听到这些声音');
  // 当前轨的写入行盖在乐器行上，按坐标移过去，确认图标没被挡住。
  const box = (await marks.nth(0).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await hint.waitFor();
  assert.equal(await hint.innerText(), expected.tracks[0]!.message);
  await page.screenshot({ path: join(dir, '02-track-hover.png'), clip: { x: 0, y: 80, width: 720, height: 340 } });

  // 3. 放进游戏：首行同一判定；进阶里选只含结构的格式时提醒声音会不一样。
  await page.mouse.move(1000, 18);
  await page.click('[data-a=engineering]');
  await page.waitForSelector('#eng-target');
  const packNote = page.locator('#eng-pack-note');
  await page.waitForFunction(() => /需要资源包/.test(document.querySelector('#eng-pack-note')?.textContent ?? ''));
  assert.equal(await packNote.getAttribute('data-tip'), expected.message);
  await packNote.hover();
  await hint.waitFor();
  assert.equal(await hint.innerText(), expected.message);
  await page.screenshot({ path: join(dir, '03-export.png') });
  if (await page.locator('#engineering.simple').count()) await page.click('#eng-more');
  await page.selectOption('#eng-format', 'nbt');
  assert.match(await packNote.innerText(), /只有结构，不含资源包/);
  await page.screenshot({ path: join(dir, '04-export-structure.png') });
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { state: 'hidden' });

  // 4. 只用游戏原声：3 个音超出原版范围。直接说不响，点一下定位，再点到下一个。
  await page.click('[data-a=playback-plan]');
  await page.waitForSelector('dialog[open] #playback-main');
  await page.locator('#playback-main input[value=vanilla]').check();
  await page.keyboard.press('Escape');
  const loud = page.locator('#transport .pack-badge[data-a=silent]');
  await loud.waitFor();
  const silent = packNeed({ ...mixed, buildSoundScheme: 'vanilla' }).silent;
  assert.equal(silent.length, 3);
  assert.equal((await loud.innerText()).trim(), '3 个音不响');
  assert.doesNotMatch(await page.innerText('#transport'), /原版可用/);
  // 轨头只留原有的提醒三角，不叠第二个图标。
  assert.equal(await page.locator('#trackList .pack-mark').count(), 0);
  assert.equal(await page.locator('#trackList .base-warning').count(), 1);
  const picked = () => page.evaluate(async () => {
    const { state } = await import(new URL('session.js', location.href).href);
    return state.selected as string[];
  });
  const located = async (id: string) => {
    assert.deepEqual(await picked(), [id]);
    const seen = await page.locator(`.tile.chosen[data-n="${id}"]`).evaluate((el) => {
      const box = el.getBoundingClientRect();
      const roll = document.querySelector('#lower')!.getBoundingClientRect();
      return box.top >= roll.top && box.bottom <= roll.bottom && box.right > roll.left && box.left < roll.right;
    });
    assert.ok(seen, '定位后看得见这个音');
  };
  for (const { noteId } of [...silent, silent[0]]) {
    await loud.click();
    await located(noteId);
  }
  // 体检同一个数，排在最前，点了能定位。
  await page.click('[data-a="menu:4"]');
  await page.click('#popup [data-a="adapt:health"]');
  assert.match(await page.innerText('.health-summary strong'), /^3 个音不响/);
  const first = page.locator('#ad-issues button').first();
  assert.match(await first.innerText(), /3 个音在游戏里不响：超出原版音域（25 个音）/);
  await page.screenshot({ animations: 'disabled', path: join(dir, '05b-health.png') });
  await first.click();
  await located(silent[0].noteId);
  // 放进游戏：同一句，点「定位」回到乐谱。
  await page.click('[data-a=engineering]');
  await page.waitForFunction(() => /3 个音不响/.test(document.querySelector('#eng-pack-note')?.textContent ?? ''));
  assert.doesNotMatch(await page.innerText('.eng-summary'), /原版可用|全部用游戏原声/);
  await page.screenshot({ animations: 'disabled', path: join(dir, '05c-export.png') });
  await page.click('#eng-silent');
  await page.waitForSelector('dialog[open]', { state: 'hidden' });
  await located(silent[0].noteId);
  await page.screenshot({ path: join(dir, '05-vanilla.png'), clip: { x: 0, y: 0, width: 1440, height: 160 } });

  // 5. TimGM6mb：打开时提示一次，标题区留一个「GPL 音色」提醒，悬停说许可和影响。
  await page.click('[data-a="menu:0"]');
  await page.click('#popup [data-a=home]');
  await page.waitForSelector('#home:not([hidden])');
  await page.click(`[data-a="recent:${gpl.id}"]`);
  await page.waitForSelector('#grid');
  await page.waitForFunction(() => /TimGM6mb/.test(document.querySelector('#toast')?.textContent ?? ''));
  await page.screenshot({ path: join(dir, '06-gpl-toast.png') });
  const notice = page.locator('#license-notice');
  assert.match(await notice.innerText(), /GPL 音色/);
  assert.equal(await notice.locator('svg').count(), 1);
  await notice.hover();
  await hint.waitFor();
  assert.match(await hint.innerText(), /GPL-2\.0.*不建议商用.*全文和版权声明/s);
  await page.screenshot({ path: join(dir, '07-gpl-hover.png'), clip: { x: 0, y: 0, width: 1440, height: 200 } });

  // 6. 导出 WAV：旁边同名写一份署名，写清 TimGM6mb 的 GPL-2.0。
  await app.evaluate(({ dialog }, dir) => {
    dialog.showSaveDialog = async (...args: any[]) => ({
      canceled: false,
      filePath: dir + '/result.' + args.at(-1).filters[0].extensions[0],
    });
  }, dir);
  await page.mouse.move(1000, 18);
  await page.click('[data-a="menu:0"]');
  await page.click('#popup [data-a=export]');
  await page.waitForSelector('dialog[open] #format');
  await page.click('dialog[open] [type=submit]');
  await page.waitForFunction(() => /已生成 WAV/.test(document.querySelector('#toast')?.textContent ?? ''));
  assert.ok(existsSync(join(dir, 'result.wav')));
  const credits = readFileSync(join(dir, 'result.CREDITS.txt'), 'utf8');
  assert.match(credits, /潮汐[\s\S]*TimGM6mb[\s\S]*GPL-2\.0/);
  assert.match(credits, /harp（2 份录音/);
  assert.deepEqual(errors, []);
  console.log('原版标注通过', dir);
} finally {
  await app.close();
}
