import { launchElectron } from './headless.ts';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { blank, track, clip, note, uid } from '../domain/score.js';
import { Drafts } from '../native/storage.js';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/editor-'));
console.log(dir);
writeFileSync(join(dir, 'preferences.json'), JSON.stringify({ directory: dir, auto: false, railWidth: 340 }));
const project = { ...blank(), name: '晨光练习曲', gameVersion: '26.1.2', revision: uid() };
project.tracks = Array.from({ length: 24 }, (_, i) => {
  const row = track(i ? '伴奏 ' + i : '主旋律', i ? 2 : 1);
  row.clips.push(
    clip(4, 22, [note(6, row.i, 17), note(12, 3, 14), note(18, 5, 11)]),
    clip(1500, 1800, [note(1650, row.i, 12)]),
  );
  return row;
});
await new Drafts(join(dir, 'drafts')).write({
  format: 'RSNote-prototype-1',
  schema: 1,
  project,
  view: { z: 18, writing: true },
});
const app = await launchElectron({ profile: dir });
try {
  const p = await app.firstWindow();
  p.setDefaultTimeout(6000);
  const errors: string[] = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', async (d) => {
    errors.push(d.message());
    await d.dismiss();
  });
  const file = join(dir, 'roundtrip.rsn');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, file);
  const click = (a: string) => p.click('[data-a="' + a + '"]');
  const shot = (name: string) =>
    p.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' });
  const mouse = p.mouse;
  await p.setViewportSize({ width: 1360, height: 850 });
  await click('recent:' + project.id);
  await p.waitForSelector('#grid');
  await p.waitForSelector('#toast', { state: 'hidden' });
  await p.evaluate(async () => {
    const source = './session.js';
    const { state } = await import(source);
    const starts: AudioBuffer[] = [];
    const original = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      starts.push(this.buffer);
      return original.apply(this, args);
    };
    Object.assign(window, { state, starts });
  });
  const inspect = () =>
    p.evaluate(() => {
      const { state: s, starts } = window as any;
      const area = document.querySelector(s.writing ? '#lower' : '.trackRows');
      return {
        x: s.scroll,
        y: area.scrollTop,
        max: area.scrollHeight - area.clientHeight,
        z: s.z,
        history: s.historyList.length,
        cursor: s.cursor,
        selected: s.selected.length,
        clips: s.sel.length,
        tool: s.tool,
        starts: starts.length,
        tracks: s.p.tracks,
        focus: s.focus,
      };
    });
  const original = (await inspect()).tracks;
  assert.deepEqual(original, project.tracks);
  const voice = (i: number) => p.locator('[data-voice="' + i + '"]');
  const brush = p.locator('[data-a=brush]');
  const gap = async () =>
    assert.deepEqual(
      await p.evaluate(() => {
        const [pen, sound, select] = Array.from(document.querySelectorAll('.paint button'), (b) =>
          b.getBoundingClientRect(),
        );
        return [sound.left - pen.right, select.left - sound.right].map((x) => +x.toFixed(3));
      }),
      [8, 8],
    );
  const checkMenu = async () => {
    assert.equal(
      await p.locator('#trackList [data-voice], [data-a=notevoice], [data-a=trialvoice]').count(),
      0,
    );
    assert.equal(await p.locator('#trackList .lane').count(), 24);
    assert.equal(await p.locator('#brush-menu .tone').count(), 20);
    assert.equal(await p.locator('#brush-menu .cube img').count(), 60);
    assert.equal(await p.locator('#brush-menu [aria-pressed=true]').count(), 1);
    assert.ok(
      await p.evaluate(() =>
        Array.from(
          document.querySelectorAll('dialog,.dbody,.brush-option,.tone span:not(.cube)'),
        ).every((el) => {
          const b = el.getBoundingClientRect();
          return (
            b.left >= 0 &&
            b.right <= innerWidth &&
            el.scrollWidth <= el.clientWidth + 1 &&
            (!el.matches('dialog') ||
              (b.top >= 0 && b.bottom <= innerHeight && el.scrollHeight <= el.clientHeight + 1))
          );
        }),
      ),
    );
  };
  await gap();
  await brush.hover();
  await gap();
  await mouse.move(1, 1);
  await shot('before');
  const grid = await p.locator('#grid').boundingBox();
  await brush.click();
  await checkMenu();
  await shot('menu');
  assert.deepEqual(await p.locator('#grid').boundingBox(), grid);
  assert.match(await p.locator('#dialog-title').innerText(), /整轨换音色.*主旋律/);
  const hear = p.locator('[data-preview="2"]');
  assert.equal(await hear.getAttribute('aria-label'), '试听长笛');
  assert.equal(await hear.locator('svg').getAttribute('fill'), 'none');
  await hear.click();
  await p.waitForFunction(() => (window as any).starts.length > 0);
  assert.deepEqual((await inspect()).tracks, original);
  await p.click('.dfoot [data-a=dismiss]');
  assert.equal(await brush.evaluate((b) => b === document.activeElement), true);
  await p.keyboard.press('Enter');
  await p.keyboard.press('ArrowRight');
  await p.keyboard.press('Escape');
  assert.equal(await brush.evaluate((b) => b === document.activeElement), true);
  assert.equal((await inspect()).history, 0);
  await p.keyboard.press('Control+s');
  await p.waitForFunction(() =>
    document.querySelector('#session').textContent.includes('已保存'),
  );
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).project.tracks, original);
  const choose = async (count: number) => {
    assert.equal((await inspect()).selected, count);
    await brush.click();
    await voice(2).click();
    assert.equal(await brush.evaluate((b) => b === document.activeElement), true);
    const s = await inspect();
    assert.equal(s.tracks[0].i, 2);
    assert.deepEqual(s.tracks.slice(1), original.slice(1));
    assert.ok(s.tracks[0].clips.every((c) => c.ns.every((n) => n.i === 2)));
    assert.match(await brush.innerText(), /长笛/);
    assert.match(await p.locator('#trackList [data-r="0"] .voice').innerText(), /长笛/);
    assert.equal(s.history, 1);
    await click('undo');
    assert.deepEqual((await inspect()).tracks, original);
  };
  await choose(0);
  await p.click('[data-tick="6"]');
  await choose(1);
  await p.click('[data-tick="6"]');
  await p.click('[data-tick="12"]', { modifiers: ['Shift'] });
  await choose(2);
  await click('brush');
  await p.click('[data-preview="3"]');
  await voice(3).focus();
  await p.keyboard.press('Enter');
  const middle = await p.locator('[data-midi="66"]').boundingBox();
  await mouse.click(grid.x + 18 * 26.5, middle.y + middle.height / 2);
  assert.equal(await p.locator('[data-tick="26"]').getAttribute('data-voice-name'), '吉他');
  await p.waitForFunction(() => {
    const { starts } = window as any;
    return starts.length >= 3 && starts.at(-1) === starts.at(-2);
  });
  await mouse.move(1, 1);
  await shot('selected');
  await click('undo');
  await click('undo');
  await p.locator('[data-r="1"] .name b').click();
  assert.match(await brush.innerText(), /长笛/);
  await p.locator('[data-r="0"] .name b').click();
  assert.match(await brush.innerText(), /电子琴/);
  await p.setViewportSize({ width: 1020, height: 660 });
  await p.click('header .theme-switch');
  await click('pointer');
  await gap();
  await brush.hover();
  await gap();
  await p.waitForSelector('#toast', { state: 'hidden' });
  await mouse.move(1, 1);
  await shot('narrow-before');
  await brush.click();
  await checkMenu();
  await shot('narrow-menu');
  // The compact picker fits 575px. Exercise scrolling with an overflowing picker.
  await p.setViewportSize({ width: 1020, height: 450 });
  await p.waitForFunction(()=>{const el=document.querySelector('.dbody');return el.scrollHeight>el.clientHeight});
  await p.locator('#brush-menu').hover();
  const beforeWheel = (await inspect()).y;
  await mouse.wheel(0, 300);
  await p.waitForFunction(() => document.querySelector('.dbody').scrollTop > 0);
  assert.equal((await inspect()).y, beforeWheel);
  await p.keyboard.press('Escape');
  await p.setViewportSize({ width: 1020, height: 660 });
  await click('pencil');
  console.log('Brush, preview, selection, undo, roundtrip, 8px gaps passed');

  const dispatch = async (
    selector: string,
    init: Pick<WheelEventInit, 'deltaMode' | 'deltaX' | 'deltaY' | 'shiftKey'>,
  ) =>
    p
      .locator(selector)
      .first()
      .evaluate((el, init) => {
        el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init }));
      }, init);
  const center = async (selector: string) => {
    const r = await p.locator(selector).first().boundingBox();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  };
  const drag = async (
    from: { x: number; y: number },
    to: { x: number; y: number },
    cancel = '',
  ) => {
    await mouse.move(from.x, from.y);
    await p.keyboard.down('Control');
    await mouse.down();
    await mouse.move(from.x + 1, from.y + 1);
    assert.equal(await p.locator('#box').count(), 0);
    await mouse.move(to.x, to.y, { steps: 6 });
    assert.equal(await p.locator('#box').count(), 1);
    await p.keyboard.up('Control');
    if (cancel === 'escape')
      await shot((await p.locator('#grid').count()) ? 'roll-box' : 'arrange-box');
    if (cancel === 'escape') await p.keyboard.press('Escape');
    if (cancel === 'blur') await p.evaluate(() => window.dispatchEvent(new Event('blur')));
    if (cancel === 'outside') await mouse.move(1, 1);
    await mouse.up();
    assert.equal(await p.locator('#box').count(), 0);
  };
  for (const writing of [true, false]) {
    if (!writing) await click('arrange');
    const area = writing ? '#lower' : '.trackRows';
    const obj = writing ? '.tile[data-tick="6"]' : '[data-r="0"] .clip';
    const strip = writing ? '#grid' : '.laneInner';
    const header = writing ? '.pkey' : '[data-r="1"] .rail';
    await p.locator(obj).first().hover();
    const initial = await inspect();
    await shot(writing ? 'roll-start' : 'arrange-start');
    await mouse.wheel(0, 48);
    await p.waitForFunction(({a,y}) => document.querySelector(a).scrollTop >= y+47, {a:area,y:initial.y});
    const top = (await inspect()).y;
    await mouse.move(writing ? 360 : 90, 260);
    await mouse.wheel(0, 24);
    await p.waitForFunction(({ area, top }) => document.querySelector(area).scrollTop > top, {
      area,
      top,
    });
    await mouse.move(620, 315);
    await p.keyboard.down('Shift');
    await mouse.wheel(0, 60);
    await p.keyboard.up('Shift');
    await p.waitForFunction(() => (window as any).state.scroll > 0);
    const shifted = (await inspect()).x;
    assert.ok(Math.abs(shifted - (60 * (top-initial.y)) / 48) < 1);
    await mouse.wheel(42, 0);
    await p.waitForFunction((shifted) => (window as any).state.scroll > shifted, shifted);
    const moved = await inspect();
    assert.ok(Math.abs(moved.y - initial.y - 1.5 * (top-initial.y)) < 1);
    assert.ok(Math.abs(moved.x - (102 * (top-initial.y)) / 48) < 1);
    await shot(writing ? 'roll-moved' : 'arrange-moved');
    console.log({ writing, from: [initial.x, initial.y], to: [moved.x, moved.y], max: moved.max });
    assert.equal(moved.cursor, initial.cursor);
    await dispatch(header, { deltaMode: 1, deltaY: 2 });
    assert.equal((await inspect()).y, moved.y + 32);
    await dispatch(header, { shiftKey: true, deltaX: 12, deltaY: 12 });
    assert.equal((await inspect()).x, moved.x + 12);
    await dispatch(strip, { deltaY: -1, deltaMode: 2 });
    assert.equal((await inspect()).y, Math.max(0,moved.y+32-await p.locator(area).evaluate(el=>el.clientHeight)));
    await dispatch(strip,{deltaY:-1e6});
    for (let i = 0; i < 4; i++) await dispatch(strip, { deltaY: 0.25, deltaX: 0.25 });
    assert.ok(Math.abs((await inspect()).y - 1) < 0.5);
    assert.equal((await inspect()).x, moved.x + 13);
    await dispatch(strip, { deltaY: 1e6, deltaX: 1e6 });
    const end = await inspect();
    assert.ok(Math.abs(end.y - end.max) < 1);
    await dispatch(strip, { deltaY: 800, deltaX: 900 });
    assert.equal((await inspect()).x, end.x);
    await dispatch(strip, { deltaY: -1e6, deltaX: -1e6 });
    assert.equal((await inspect()).y, 0);
    assert.equal((await inspect()).x, 0);
    await dispatch(strip, { deltaX: 38, deltaY: 20 });
    await mouse.move(590, 300);
    await p.keyboard.down('Control');
    await mouse.wheel(0, -100);
    await p.keyboard.up('Control');
    await p.waitForFunction((z) => (window as any).state.z > z, initial.z);
    const scaled = await inspect();
    assert.equal(scaled.y, 20);
    // 平移和缩放停下后 0.12 秒内，各行重画归位。
    await p.waitForTimeout(200);
    const origin = await p.locator(strip).first().boundingBox();
    const ruler = await p.locator('#ruler').boundingBox();
    assert.ok(Math.abs(origin.x - ruler.x) < 1);
    assert.ok(
      Math.abs((590 - origin.x + 38) / initial.z - (590 - origin.x + scaled.x) / scaled.z) < 0.1,
    );
    if (writing) await p.locator('[data-midi="64"]').evaluate(el=>el.scrollIntoView({block:'center'}));
    const first = await center(obj);
    const last = await center(writing ? '.tile[data-tick="12"]' : '[data-r="1"] .clip');
    const anchor = await p
      .locator(writing ? '[data-a="hear:17"]' : '[data-r="0"] .rail')
      .boundingBox();
    assert.ok(writing ? anchor.y<=first.y && first.y<anchor.y+anchor.height : Math.abs(anchor.y + anchor.height / 2 - first.y) < 2);
    const empty = { x: writing ? origin.x + 5 : origin.x + origin.width - 35, y: first.y + 3 };
    await drag(last, empty);
    const picked = async () => (writing ? (await inspect()).selected : (await inspect()).clips);
    assert.equal(await picked(), 2);
    await drag(empty, first, 'escape');
    assert.equal(await picked(), 2);
    await drag(empty, first, 'blur');
    assert.equal(await picked(), 2);
    await drag(empty, first);
    assert.equal(await picked(), 1);
    await drag(last, first, 'outside');
    assert.equal(await picked(), 2);
    assert.equal((await inspect()).tool, 'pen');
    assert.equal((await inspect()).history, 0);
    assert.deepEqual((await inspect()).tracks, original);
    if (!writing) {
      await p.locator(obj).click({ modifiers: ['Control'] });
      assert.equal(await picked(), 1);
    }
    console.log('Boundaries, units, zoom, sync and box selection passed', writing);
    await dispatch(strip, { deltaX: -1e6, deltaY: -1e6 });
  }
  await click('write');
  await p.waitForSelector('#grid');
  await click('home');
  await p.waitForSelector('[data-a=new]');
  await p.setInputFiles('#file', file);
  await p.waitForSelector('#grid');
  assert.deepEqual((await inspect()).tracks, original);
  console.log('Reopened mixed track unchanged');

  await p.setViewportSize({ width: 1360, height: 850 });
  const firstName = p.locator('#trackList [data-r="0"] .name b');
  const second = p.locator('#trackList [data-r="1"] .rail');
  const popup = p.locator('#popup');
  const change = popup.locator('[data-a="instrument:1"]');
  const options = second.locator('.options');
  for (const view of ['write', 'arrange']) {
    await click(view);
    const voiceInfo = second.locator('.voice');
    const style = () =>
      voiceInfo.evaluate((el) => {
        const css = getComputedStyle(el);
        return [css.color, css.textDecorationLine, css.backgroundColor];
      });
    await firstName.click();
    const normal = await style();
    await voiceInfo.hover();
    assert.deepEqual(await style(), normal);
    assert.equal(await second.locator('button').count(), view === 'write' ? 4 : 3);
    assert.equal(
      await second
        .locator('.voice, .instrument')
        .evaluateAll((els) =>
          els.some((el) =>
            el.closest('button, [role=button], [data-a], [data-tip], [title], [tabindex]:not(.rail)'),
          ),
        ),
      false,
    );
    assert.equal(await second.getAttribute('tabindex'),'0');
    // 借用方块列表默认显示（视图 → 显示建造细节）；上一轮末尾关掉了，这一轮再打开。
    if (view === 'arrange') {
      await click('menu:2');
      await click('builddetails');
    }
    await second.locator('.voice small').waitFor();
    for (const part of ['.voice span', '.voice small', '.instrumentMark', '.cube']) {
      await firstName.click();
      assert.equal((await inspect()).focus, 0);
      // The cube is decorative and lets pointer events pass through to its parent.
      const box = await second.locator(part).first().boundingBox();
      await mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      assert.equal((await inspect()).focus, 1);
      assert.ok(await popup.isHidden());
      assert.equal(await p.locator('dialog[open]').count(), 0);
    }
    await click('menu:2');
    await click('builddetails');
    await second.locator('.voice small').waitFor({ state: 'detached' });
    await firstName.click();
    await second.locator('.instrument').click({ button: 'right' });
    assert.ok(await change.isVisible());
    await p.keyboard.press('Escape');
    await firstName.click();
    await options.click();
    assert.equal((await inspect()).focus, 1);
    assert.deepEqual(
      await popup.locator('button').evaluateAll((buttons) => buttons.map((b) => b.dataset.a)),
      ['trackname', 'playback-track', 'instrument:1', ...(view === 'write' ? ['visibility:1'] : []), 'group', 'droptrack'],
    );
    await shot(view + '-more');
    await p.keyboard.press('Escape');
    assert.ok(await options.evaluate((b) => b === document.activeElement));
    for (const key of ['Shift+F10', 'ContextMenu']) {
      await firstName.click();
      await options.press(key);
      assert.ok(await change.isVisible());
      assert.equal((await inspect()).focus, 1);
      await p.keyboard.press('Escape');
      assert.ok(await options.evaluate((b) => b === document.activeElement));
    }
    await firstName.click();
    await second.locator('.voice span').click({ button: 'right' });
    assert.equal((await inspect()).focus, 1);
    await shot(view + '-context');
    await change.click();
    assert.match(await p.innerText('#dialog-title'), /整轨换音色.*伴奏 1/);
    await p.click('[data-sound="4"]');
    await p.click('dialog [type=submit]');
    const changed = await inspect();
    assert.equal(changed.tracks[1].i, 4);
    assert.ok(changed.tracks[1].clips.every((c) => c.ns.every((n) => n.i === 4)));
    assert.deepEqual(
      changed.tracks.filter((_, i) => i !== 1),
      original.filter((_, i) => i !== 1),
    );
    await shot(view + '-changed');
    await click('undo');
    assert.deepEqual((await inspect()).tracks, original);
    for (const action of ['mute', 'solo']) {
      await click(action + ':1');
      assert.equal((await inspect()).tracks[1][action], true);
      await click('undo');
      assert.deepEqual((await inspect()).tracks, original);
    }
    await firstName.click();
    console.log(view, 'track selection, context menu, more, voice, undo, mute and solo passed');
  }
  assert.deepEqual(errors, []);
} finally {
  await app.close();
}
