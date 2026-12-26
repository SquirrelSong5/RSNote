// 力度栏：拖一根、扫一段、整组相对调整、取消、键盘、换轨、收起和高度记忆，以及原声置灰。
// 隐藏离屏 Electron、临时配置和合成工程。用法：在 app 下 node tests/velocity-lane.ts
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launchElectron } from './headless.ts';
import { blank, clip, note, track, uid } from '../domain/score.js';
import { Drafts } from '../native/storage.js';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/velocity-lane-'));
console.log(dir);
writeFileSync(join(dir, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
const prefs = () => JSON.parse(readFileSync(join(dir, 'preferences.json'), 'utf8'));
const song = (scheme: string) => {
  const q: any = { ...blank(), name: '力度 ' + scheme, gameVersion: '26.1.2', buildSoundScheme: scheme, revision: uid() };
  q.tracks = [track('主旋律', 0), track('低音', 4)];
  q.tracks[0].clips = [clip(0, 80, [0, 4, 8, 12, 16, 20].map((t) => note(t, 0, 12, 0.5)))];
  q.tracks[1].clips = [clip(0, 80, [note(2, 4, 12, 1)])];
  return q;
};
const heads = song('heads'), vanilla = song('vanilla'), auto = song('auto');
for (const n of auto.tracks[0].clips[0].ns) n.a = 1;
const drafts = new Drafts(join(dir, 'drafts'));
for (const q of [heads, vanilla, auto])
  await drafts.write({ format: 'RSNote-prototype-1', schema: 1, project: q, view: { z: 20, cursor: 0, writing: true } } as any);

const app = await launchElectron({ profile: dir });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', async (d) => {
    errors.push(d.message());
    await d.dismiss();
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  const open = async (id: string) => {
    await page.click(`[data-a="recent:${id}"]`);
    await page.waitForSelector('#velocity-lane');
    await page.waitForSelector('#toast', { state: 'hidden' });
  };
  const read = () => page.evaluate(async () => {
    const path = './session.js';
    const { state: s } = await import(path);
    return {
      a: s.p.tracks.map((t) => t.clips.flatMap((c) => c.ns.map((n) => n.a))),
      history: s.historyList.length, future: s.future.length, focus: s.focus,
    };
  });
  const lead = async () => (await read()).a[0];
  const lane = page.locator('#velocity-lane');
  // 栏里的坐标：刻 -> 横向，力度 -> 纵向。上下各留 7 像素。
  const at = async (t: number, a: number) => {
    const b = await lane.boundingBox();
    return [b.x + t * 20 + 3, b.y + 7 + (1 - a) * (b.height - 14)] as const;
  };
  const near = (got: number[], want: number[], text = '') => {
    assert.equal(got.length, want.length);
    for (const [i, v] of got.entries()) assert.ok(Math.abs(v - want[i]) < 0.02, `${text} ${got} ≠ ${want}`);
  };
  const footer = () => page.locator('footer .status').innerText();
  const half = [0.5, 0.5, 0.5, 0.5, 0.5, 0.5];

  await open(heads.id);
  // 拖一根：松手前谱子不变，读数跟着指针；一次拖动一步撤销。
  await page.evaluate(() => {
    const started = [];
    Object.assign(window, { started });
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      started.push(1);
      return Reflect.apply(start, this, args);
    };
  });
  const second = await page.locator('#notes .tile[data-tick="4"]').boundingBox();
  await page.mouse.click(second.x + 6, second.y + second.height / 2);
  assert.match(await footer(), /力度 50%/);
  await page.mouse.move(...(await at(4, 0.5)));
  await page.mouse.down();
  await page.mouse.move(...(await at(4, 0.8)), { steps: 5 });
  near(await lead(), half, '拖动中');
  assert.match(await page.locator('#velocity-lane output').innerText(), /^(79|80|81)%$/);
  assert.match(await footer(), /力度 (79|80|81)%/, '底栏跟着拖动变');
  await page.mouse.up();
  near(await lead(), [0.5, 0.8, 0.5, 0.5, 0.5, 0.5], '拖一根');
  assert.equal((await read()).history, 1);
  assert.ok(await page.locator('#velocity-lane output').isHidden());
  await page.waitForFunction(() => (window as any).started.length > 0);
  await page.click('[data-a=undo]');
  near(await lead(), half, '撤销');

  // 扫过去连续画：两端事件之间的每根都落在连线上。
  await page.mouse.move(...(await at(0, 1)));
  await page.mouse.down();
  await page.mouse.move(...(await at(20, 0.5)), { steps: 2 });
  await page.mouse.up();
  near(await lead(), [1, 0.9, 0.8, 0.7, 0.6, 0.5], '扫一段');
  assert.equal((await read()).history, 1);
  const drawn = await lead();

  // 多选后相对变化，差值保留；碰到顶就停在顶。
  await page.keyboard.press('Control+a');
  await page.mouse.move(...(await at(12, 0.5)));
  await page.mouse.down();
  near(await lead(), drawn, '按下不跳');
  await page.mouse.move(...(await at(12, 0.35)), { steps: 4 });
  await page.mouse.up();
  near(await lead(), drawn.map((a) => a - 0.15), '整组相对');
  assert.equal((await read()).history, 2);

  // Esc 取消，不留记录。
  const before = await read();
  await page.mouse.move(...(await at(8, 0.2)));
  await page.mouse.down();
  await page.mouse.move(...(await at(8, 1)), { steps: 3 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual(await read(), before);

  // 键盘：按住一个键算一次修改。
  await page.keyboard.press('Escape');
  const third = await page.locator('#notes .tile[data-tick="8"]').boundingBox();
  await page.mouse.click(third.x + 6, third.y + third.height / 2);
  // 底栏跟着拖动变，取消后回到原值。
  const shown = await footer();
  await page.mouse.move(...(await at(8, 0.6)));
  await page.mouse.down();
  await page.mouse.move(...(await at(8, 0.1)), { steps: 3 });
  assert.match(await footer(), /力度 (9|10|11)%/);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await footer(), shown);
  await lane.focus();
  const value = Number(await lane.getAttribute('aria-valuenow'));
  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('ArrowUp');
  await page.keyboard.up('ArrowUp');
  assert.equal(Number(await lane.getAttribute('aria-valuenow')), value + 10);
  assert.equal((await read()).history, before.history + 1);
  assert.match(await page.locator('footer .status').innerText(), new RegExp('力度 ' + (value + 10) + '%'));

  // 换写入轨，栏里换成那条轨；旧轨不受影响。
  const kept = (await read()).a[0];
  await page.locator('#trackList [data-r="1"] .name b').click();
  await page.mouse.move(...(await at(2, 1)));
  await page.mouse.down();
  await page.mouse.move(...(await at(2, 0.4)), { steps: 3 });
  await page.mouse.up();
  near((await read()).a[1], [0.4], '换轨');
  assert.deepEqual((await read()).a[0], kept);

  // 这一段放在重新加载之前：离屏窗口重新加载后，截图里没有画布内容。
  // 允许资源包：没拖过时用游戏原声，栏照样能拖；第一次拖动让这条轨分力度，一步撤销全部还原。
  await page.click('header [data-a=home]');
  await open(auto.id);
  const split = () => page.evaluate(async () => {
    const path = './session.js';
    const { state: s } = await import(path);
    return s.p.tracks.map((t) => t.dynamics ?? null);
  });
  const need = page.locator('.pack-badge').first();
  const full = [1, 1, 1, 1, 1, 1];
  assert.ok(await page.locator('.velocity-off').isHidden());
  assert.doesNotMatch(await lane.getAttribute('class') ?? '', /off/);
  assert.match(await need.innerText(), /原版可用/);
  await page.mouse.move(...(await at(4, 1)));
  await page.mouse.down();
  await page.mouse.move(...(await at(4, 0.5)), { steps: 4 });
  assert.deepEqual(await split(), [null, null], '松手前工程不变');
  await page.mouse.up();
  near(await lead(), [1, 0.5, 1, 1, 1, 1], '允许资源包');
  assert.deepEqual(await split(), [true, null]);
  assert.equal((await read()).history, 1);
  await page.waitForFunction(() => /需要资源包/.test(document.querySelector('.pack-badge').textContent));
  await page.screenshot({ path: join(dir, 'auto.png') });
  await page.click('[data-a=undo]');
  near(await lead(), full, '允许资源包撤销');
  assert.deepEqual(await split(), [null, null]);
  await page.waitForFunction(() => /原版可用/.test(document.querySelector('.pack-badge').textContent));

  // 高度和收起都记住。
  const box = await lane.boundingBox();
  const handle = await page.locator('#velocity-resize').boundingBox();
  const y = handle.y + handle.height / 2;
  await page.mouse.move(700, y);
  await page.mouse.down();
  await page.mouse.move(700, y - 60, { steps: 4 });
  await page.mouse.up();
  assert.ok(Math.abs((await lane.boundingBox()).height - box.height - 60) < 1);
  await page.waitForFunction(async () => (await window.desktop.preferences('get')).velocityHeight > 140);
  await page.locator('#velocity-resize').press('ArrowDown');
  const height = Number(await page.locator('#velocity-resize').getAttribute('aria-valuenow'));
  await page.click('[data-a=velocity]');
  assert.ok(await lane.isHidden());
  assert.equal(await page.getAttribute('[data-a=velocity]', 'aria-expanded'), 'false');
  await page.waitForFunction(async () => (await window.desktop.preferences('get')).velocityShown === false);
  assert.equal(prefs().velocityHeight, height);
  await page.reload();
  await page.click(`[data-a="recent:${heads.id}"]`);
  await page.waitForSelector('#velocity.collapsed');
  await page.click('[data-a=velocity]');
  await lane.waitFor();
  assert.equal(Number(await page.locator('#velocity-resize').getAttribute('aria-valuenow')), height);

  // 只用游戏原声：置灰、说明原因、拖不动，数据还在。
  await page.click('header [data-a=home]');
  await open(vanilla.id);
  assert.ok(await page.locator('.velocity-off').isVisible());
  assert.equal(await page.locator('.velocity-off').innerText(), '游戏原声不分力度');
  assert.equal(await lane.getAttribute('aria-disabled'), 'true');
  await page.mouse.move(...(await at(4, 0.5)));
  await page.mouse.down();
  await page.mouse.move(...(await at(12, 1)), { steps: 4 });
  await page.mouse.up();
  near(await lead(), half, '原声');
  assert.equal((await read()).history, 0);
  await page.screenshot({ path: join(dir, 'vanilla.png') });
  assert.deepEqual(errors, []);
  console.log('velocity lane passed');
} finally {
  await app.close();
}
