// 写音手感：沿用时长、长音菜单、右键擦除、滚轮和中键、播放跟随、总览条、窄轨头和底栏。
// 隐藏离屏 Electron、临时配置和合成工程。用法：在 app 下 node tests/roll-feel.ts
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launchElectron } from './headless.ts';
import { grabEdge, noteBox } from './roll-helpers.ts';
import { blank, clip, note, track, uid } from '../domain/score.js';
import { Drafts } from '../native/storage.js';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/roll-feel-'));
console.log(dir);
writeFileSync(join(dir, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
const q: any = { ...blank(), name: '手感', gameVersion: '26.1.2', buildSoundScheme: 'heads', revision: uid() };
q.tracks = [track('主旋律', 0), track('远处', 1)];
q.tracks[0].clips = [clip(0, 600, [note(2, 0, 12), ...[20, 22, 24, 26, 28].map((t) => note(t, 0, 14)), note(500, 0, 12)])];
q.tracks[1].clips = [clip(0, 600, [note(24, 1, 14)])];
await new Drafts(join(dir, 'drafts')).write({
  format: 'RSNote-prototype-1', schema: 1, project: q, view: { z: 16, cursor: 0, writing: true },
} as any);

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
  await page.click(`[data-a="recent:${q.id}"]`);
  await page.waitForSelector('#roll-canvas');
  await page.waitForSelector('#toast', { state: 'hidden' });
  const { mouse, keyboard } = page;
  const settle = () => page.waitForTimeout(200);
  const read = () => page.evaluate(async () => {
    const path = './session.js';
    const { state: s } = await import(path);
    return {
      notes: s.p.tracks[0].clips.flatMap((c) => c.ns.map((n) => ({ id: n.id, t: n.t, k: n.k, tail: n.tail ?? null }))),
      others: s.p.tracks[1].clips.flatMap((c) => c.ns.map((n) => n.id)),
      z: s.z, scroll: s.scroll, follow: s.followPlayhead, history: s.historyList.length, rowH: s.rowH,
      top: document.querySelector('#lower').scrollTop, total: s.total,
    };
  });
  const point = async (t: number, k: number) => {
    const { z, scroll } = await read();
    const grid = await page.locator('#ruler').boundingBox();
    const key = await page.locator(`[data-a="hear:${k}"]`).boundingBox();
    return { x: grid.x + (t + 0.4) * z - scroll, y: key.y + key.height / 2 };
  };
  const click = async (t: number, k: number, options = {}) => {
    const p = await point(t, k);
    await mouse.click(p.x, p.y, options);
  };
  const find = async (t: number, k: number) => (await read()).notes.find((n) => n.t === t && n.k === k);

  // 点了就写；拖长之后，下一个音沿用这个时长。
  await click(6, 16);
  const first = await find(6, 16);
  assert.equal(first.tail, null);
  const edge = await grabEdge(page, first.id);
  await mouse.move(edge.x + 3 * 16, edge.y, { steps: 4 });
  await mouse.up();
  assert.deepEqual((await find(6, 16)).tail, { kind: 'hold', ticks: 4 });
  await click(12, 16);
  assert.deepEqual((await find(12, 16)).tail, { kind: 'hold', ticks: 4 });

  // 按下写音后不松手直接拖，整个动作一步撤销。
  const from = await point(34, 16), to = await point(36, 17);
  const count = (await read()).history;
  await mouse.move(from.x, from.y);
  await mouse.down();
  await mouse.move(to.x, to.y, { steps: 5 });
  await mouse.up();
  assert.ok(await find(36, 17));
  assert.equal(await find(34, 16), undefined);
  assert.equal((await read()).history, count + 1);
  await page.click('[data-a=undo]');
  assert.equal(await find(36, 17), undefined);

  // Alt + 右键打开一层长音菜单，点了就生效，并记住选择。
  await keyboard.down('Alt');
  await click(12, 16, { button: 'right' });
  await keyboard.up('Alt');
  const menu = page.locator('#popup');
  assert.deepEqual(await menu.locator('button').evaluateAll((els) => els.map((el) => el.getAttribute('data-a'))),
    ['length:natural', 'length:hold', 'length:fade', 'length:repeat']);
  await page.click('#popup [data-a="length:fade"]');
  assert.ok(await menu.isHidden());
  assert.deepEqual((await find(12, 16)).tail, { kind: 'fade', ticks: 4 });
  await click(40, 16);
  assert.deepEqual((await find(40, 16)).tail, { kind: 'fade', ticks: 4 });
  await keyboard.press('d');
  await page.click('#popup [data-a="length:natural"]');
  assert.equal((await find(40, 16)).tail, null);
  assert.equal(await page.locator('dialog[open]').count(), 0);

  // 普通右键点一个擦一个，空白处什么也不出。
  await click(40, 16, { button: 'right' });
  assert.equal(await find(40, 16), undefined);
  const quiet = await read();
  await click(44, 18, { button: 'right' });
  assert.ok(await menu.isHidden());
  assert.deepEqual(await read(), quiet);
  // 按住右键划过一排：全擦掉，只算一步；别的轨不动。
  const [a, b] = [await point(19, 14), await point(29, 14)];
  await mouse.move(a.x, a.y);
  await mouse.down({ button: 'right' });
  await mouse.move(b.x, b.y, { steps: 3 });
  assert.equal((await read()).notes.length, quiet.notes.length, '松手前谱子不变');
  await mouse.up({ button: 'right' });
  const erased = await read();
  assert.deepEqual(erased.notes.filter((n) => n.k === 14), []);
  assert.deepEqual(erased.others, quiet.others);
  assert.equal(erased.history, quiet.history + 1);
  await page.click('[data-a=undo]');
  assert.equal((await read()).notes.length, quiet.notes.length);
  // 划到一半按 Esc 作废。
  await mouse.move(a.x, a.y);
  await mouse.down({ button: 'right' });
  await mouse.move(b.x, b.y, { steps: 3 });
  await keyboard.press('Escape');
  await mouse.up({ button: 'right' });
  assert.equal((await read()).notes.length, quiet.notes.length);

  // Ctrl + 滚轮以鼠标为中心缩放时间，Alt + 滚轮缩放音高，Shift + 滚轮左右走。
  const grid = await page.locator('#ruler').boundingBox();
  await mouse.move(grid.x + 400, 420);
  let before = await read();
  await keyboard.down('Control');
  await mouse.wheel(0, -100);
  await keyboard.up('Control');
  await page.waitForFunction(async (z) => (await import('./session.js' as string)).state.z > z, before.z);
  let after = await read();
  assert.ok(Math.abs((400 + before.scroll) / before.z - (400 + after.scroll) / after.z) < 0.05, '鼠标下的时刻不动');
  assert.equal(after.top, before.top);
  before = after;
  const row = (s: typeof after, y: number) => (s.top + y) / s.rowH;
  const lower = await page.locator('#lower').boundingBox();
  await keyboard.down('Alt');
  await mouse.wheel(0, -100);
  await keyboard.up('Alt');
  await page.waitForFunction(async (h) => (await import('./session.js' as string)).state.rowH > h, before.rowH);
  after = await read();
  assert.equal(after.z, before.z);
  assert.ok(Math.abs(row(before, 420 - lower.y) - row(after, 420 - lower.y)) < 0.2, '鼠标下的音高不动');
  await keyboard.down('Shift');
  await mouse.wheel(0, 120);
  await keyboard.up('Shift');
  await page.waitForFunction(async (x) => (await import('./session.js' as string)).state.scroll > x, after.scroll);
  assert.equal((await read()).top, after.top);

  // 中键拖动平移，画面跟着手走，不碰谱子。
  before = await read();
  await mouse.move(800, 420);
  await mouse.down({ button: 'middle' });
  await mouse.move(740, 380, { steps: 4 });
  await mouse.up({ button: 'middle' });
  after = await read();
  assert.ok(Math.abs(after.scroll - before.scroll - 60) < 1);
  assert.ok(Math.abs(after.top - before.top - 40) < 1.5);
  assert.deepEqual(after.notes, before.notes);

  // 播放时平滑跟随；手动平移后停止跟随。
  await page.evaluate(async () => {
    const session = './session.js', workspace = './workspace.js';
    const { state } = await import(session);
    Object.assign(state, { scroll: 0, z: 64, cursor: 8, followPlayhead: true });
    (await import(workspace)).render();
  });
  await page.click('[data-a=play]');
  await page.waitForFunction(async () => (await import('./session.js' as string)).state.scroll > 60, null, { timeout: 8000 });
  const steps = await page.evaluate(async () => {
    const path = './session.js';
    const { state } = await import(path);
    const seen = [];
    for (let i = 0; i < 20; i++) {
      await new Promise((done) => requestAnimationFrame(done));
      seen.push(state.scroll);
    }
    return seen.slice(1).map((x, i) => x - seen[i]);
  });
  assert.ok(steps.every((d) => d >= 0 && d < 120), '跟随不翻页 ' + steps);
  await mouse.move(800, 420);
  await keyboard.down('Shift');
  await mouse.wheel(0, 100);
  await keyboard.up('Shift');
  await page.waitForFunction(async () => !(await import('./session.js' as string)).state.followPlayhead);
  await page.click('[data-a=play]');

  // 总览条：拖中间平移，拖边缘缩放。
  await page.evaluate(async () => {
    const session = './session.js', workspace = './workspace.js';
    const { state } = await import(session);
    Object.assign(state, { scroll: 0, z: 16 });
    (await import(workspace)).render();
  });
  await settle();
  let view = await page.locator('#window').boundingBox();
  await mouse.move(view.x + view.width / 2, view.y + 8);
  await mouse.down();
  await mouse.move(view.x + view.width / 2 + 90, view.y + 8, { steps: 4 });
  await mouse.up();
  assert.ok((await read()).scroll > 0);
  assert.equal((await read()).z, 16);
  view = await page.locator('#window').boundingBox();
  await mouse.move(view.x + view.width - 3, view.y + 8);
  await mouse.down();
  await mouse.move(view.x + view.width - 60, view.y + 8, { steps: 4 });
  await mouse.up();
  assert.ok((await read()).z > 16);
  assert.equal(await page.locator('#navigator').count(), 1, '只有一条总览');

  // 窄轨头只留必要的东西；底栏选中后没有操作按钮。
  await settle();
  const rail = page.locator('#trackList [data-r="0"] .rail');
  assert.deepEqual(await rail.locator('button:visible').evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-a')?.split(':')[0]).filter((name) => name === 'mute' || name === 'solo')), ['mute', 'solo']);
  assert.ok(await rail.locator('.name b').isVisible());
  assert.equal(await rail.locator('[data-a^="options"]:visible, .voice:visible').count(), 0);
  await keyboard.press('Control+a');
  assert.equal(await page.locator('footer button:visible').evaluateAll((els) =>
    els.filter((el) => !el.closest('#cli-status, .cli-status, [class*=cli]')).length), 0);
  assert.match(await page.locator('footer .status').innerText(), /^已选 \d+ 个音符$/);

  // 点名要的录音层不存在：音符角上留记号，状态行说明缺哪段录音。
  await page.evaluate(async () => {
    const session = './session.js', workspace = './workspace.js';
    const { state } = await import(session);
    // 只为画记号，不进撤销记录，也就不需要真的音频。
    state.p.samples = [{ id: 'harp', root: 60, name: '夹具', layer: { articulation: 'natural', velocity: [0, 1], source: '夹具' } }];
    state.p.tracks[0].clips[0].ns[0].articulation = 'staccato';
    state.p.revision = crypto.randomUUID();
    state.scroll = 0;
    state.selected = [state.p.tracks[0].clips[0].ns[0].id];
    (await import(workspace)).render();
  });
  assert.match(await page.locator('footer .status').innerText(), /录音/);
  const marked = await noteBox(page, q.tracks[0].clips[0].ns[0].id);
  assert.ok(marked);
  assert.match(await page.locator('#notes .tile[data-tick="2"]').getAttribute('aria-label'), /缺录音$/);
  await page.screenshot({ path: join(dir, 'missing.png') });
  // 夹具没有真的音频，留着会让退出前的草稿保存失败、应用关不掉。
  await page.evaluate(async () => {
    const session = './session.js';
    const { state } = await import(session);
    delete state.p.samples;
    delete state.p.tracks[0].clips[0].ns[0].articulation;
    state.p.revision = crypto.randomUUID();
  });
  assert.deepEqual(errors, []);
  console.log('roll feel passed');
} finally {
  await app.close();
}
