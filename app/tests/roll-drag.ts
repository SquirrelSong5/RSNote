import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { blank, clip, note, track, uid } from '../domain/score.js';
import { Drafts } from '../native/storage.js';
import { launchElectron } from './headless.ts';

mkdirSync('test-output', { recursive: true });
const profile = mkdtempSync(resolve('test-output/roll-drag-'));
writeFileSync(
  join(profile, 'preferences.json'),
  JSON.stringify({ directory: profile, auto: false }),
);
const source = { ...note(12, 0, 12), tail: { kind: 'hold', ticks: 4 } };
const other = note(18, 0, 14);
const project = {
  ...blank(),
  name: 'Roll drag fixture',
  gameVersion: '26.1.2',
  revision: uid(),
  tracks: [
    { ...track('Lead', 0), clips: [clip(0, 350, [source, other])] },
    { ...track('Bass', 1), clips: [clip(0, 350, [note(12, 1, 10)])] },
  ],
};
await new Drafts(join(profile, 'drafts')).write({
  format: 'RSNote-prototype-1',
  schema: 1,
  project,
  view: { z: 18, writing: true },
});
const app = await launchElectron({ profile });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(5000);
  await page.context().setOffline(true);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1020, height: 660 });
  await page.click(`[data-a="recent:${project.id}"]`);
  await page.waitForSelector('#grid');
  await page.evaluate(async () => {
    const session = './session.js';
    const workspace = './workspace.js';
    const starts: AudioBuffer[] = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      starts.push(this.buffer);
      return start.apply(this, args);
    };
    document.addEventListener(
      'pointerdown',
      (e) => Object.assign(window, { pointerId: e.pointerId }),
      true,
    );
    Object.assign(window, {
      state: (await import(session)).state,
      renderViewport: (await import(workspace)).renderViewport,
      starts,
    });
  });
  const read = () =>
    page.evaluate(() => {
      const { state, starts, pointerId } = window as any;
      const area = document.querySelector('#lower');
      const grid = document.querySelector('#grid').getBoundingClientRect();
      const view = area.getBoundingClientRect();
      return {
        x: state.scroll,
        y: area.scrollTop,
        z: state.z,
        history: state.historyList.length,
        tracks: state.p.tracks,
        selected: state.selected,
        drag: state.drag?.kind ?? null,
        capture: area.hasPointerCapture(pointerId),
        starts: starts.length,
        left: grid.left,
        right: view.left + area.clientWidth,
        gridTop: grid.top,
        top: view.top,
        bottom: view.top + area.clientHeight,
        rowH: state.rowH,
        maxY: area.scrollHeight - area.clientHeight,
        ruler: document.querySelector('#ruler').getBoundingClientRect().left,
      };
    });
  const tile = page.locator(`[data-n="${source.id}"]`);
  const press = async (el = tile, fraction = 0.3) => {
    const b = await el.boundingBox();
    assert.ok(b);
    const point = { x: Math.round(b.x + b.width * fraction), y: Math.round(b.y + b.height / 2) };
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    return point;
  };
  const initial = await read();
  const waitScroll = (x: number, y: number) =>
    page.waitForFunction(
      ({ x, y }) =>
        (window as any).state.scroll >= x && document.querySelector('#lower').scrollTop >= y,
      { x, y },
    );
  const reset = (x = initial.x, y = initial.y, z = initial.z) =>
    page.evaluate(
      ({ x, y, z }) => {
        const { state, renderViewport } = window as any;
        state.scroll = x;
        state.z = z;
        document.querySelector('#lower').scrollTop = y;
        renderViewport();
      },
      { x, y, z },
    );
  const undo = async () => {
    await page.keyboard.press('Control+z');
    assert.deepEqual((await read()).tracks, initial.tracks);
    assert.equal((await read()).history, initial.history);
  };
  const stopped = async () => {
    const before = await read();
    await page.waitForTimeout(160);
    const after = await read();
    assert.deepEqual([after.x, after.y], [before.x, before.y]);
  };

  // A two-axis trackpad packet and Shift wheel must scroll without moving the pressed note.
  await press();
  await page.mouse.wheel(160, 70);
  await waitScroll(initial.x + 160, initial.y + 70);
  const afterWheel = await read();
  assert.equal(afterWheel.capture, true);
  assert.equal(afterWheel.ruler, afterWheel.left);
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 54);
  await page.keyboard.up('Shift');
  await waitScroll(afterWheel.x + 54, afterWheel.y);
  assert.equal((await read()).y, afterWheel.y);
  await page.keyboard.down('Alt');
  await page.mouse.wheel(0, -80);
  await page.keyboard.up('Alt');
  await page.waitForFunction((z) => (window as any).state.z > z, afterWheel.z);
  assert.equal((await read()).starts, afterWheel.starts);
  await page.mouse.up();
  assert.deepEqual((await read()).tracks, initial.tracks);
  assert.equal((await read()).history, initial.history);
  assert.equal((await read()).capture, false);
  await reset();

  // The normal vertical scrollbar remains draggable between gestures.
  const lower = await page.locator('#lower').boundingBox();
  assert.ok(lower);
  const thumb = await read();
  const visibleHeight = thumb.bottom - thumb.top;
  const thumbCenter =
    thumb.top + ((thumb.y + visibleHeight / 2) * visibleHeight) / (thumb.maxY + visibleHeight);
  await page.mouse.move(lower.x + lower.width - 3, thumbCenter);
  await page.mouse.down();
  await page.mouse.move(lower.x + lower.width - 3, thumbCenter + 28, { steps: 3 });
  await page.mouse.up();
  assert.ok((await read()).y > thumb.y);
  await reset();

  // Move two selected notes from an interior grab point past both viewport edges.
  await page.locator(`[data-n="${other.id}"]`).click({ modifiers: ['Shift'] });
  const grab = await press();
  const start = await read();
  assert.deepEqual(new Set(start.selected), new Set([source.id, other.id]));
  const sourceBox = await tile.boundingBox();
  const edge = { x: start.right - 3, y: start.bottom - 3 };
  await page.mouse.move(edge.x, edge.y);
  await waitScroll(start.x + 310, start.y + 150);
  assert.equal((await read()).starts, start.starts);

  // Leaving the viewport and returning to the interior both stop automatic scrolling.
  await page.mouse.move(start.left - 15, edge.y);
  await stopped();
  await page.mouse.move(edge.x, edge.y);
  const reentered = await read();
  await waitScroll(reentered.x + 45, reentered.y + 18);
  const drop = { x: start.right - 110, y: start.bottom - 95 };
  await page.mouse.move(drop.x, drop.y);
  await stopped();
  const beforeActiveWheel = await read();
  await page.mouse.wheel(38, 31);
  await waitScroll(beforeActiveWheel.x + 38, beforeActiveWheel.y + 31);
  await page.keyboard.down('Alt');
  await page.mouse.wheel(0, -80);
  await page.keyboard.up('Alt');
  await page.waitForFunction((z) => (window as any).state.z > z, beforeActiveWheel.z);
  const destination = await read();
  const dt = Math.round(
    (drop.x - destination.left + destination.x) / destination.z -
      (grab.x - start.left + start.x) / start.z,
  );
  const dk = -Math.round((drop.y - grab.y + start.gridTop - destination.gridTop) / start.rowH);
  assert.ok(dt > 30 && dk < 0);
  const preview = await tile.boundingBox();
  assert.ok(
    Math.abs(preview.x - (destination.left + (source.t + dt) * destination.z - destination.x)) < 1,
  );
  assert.ok(
    Math.abs(preview.y - (sourceBox.y - dk * start.rowH + destination.gridTop - start.gridTop)) < 1,
  );
  assert.deepEqual(destination.tracks, initial.tracks);
  assert.equal(destination.starts, start.starts);
  await page.mouse.up();
  const committed = await read();
  assert.equal(committed.drag, null);
  assert.equal(committed.capture, false);
  assert.equal(committed.history, 1);
  const moved = committed.tracks[0].clips[0].ns;
  for (const n of [source, other]) {
    const actual = moved.find((item) => n.id === item.id);
    assert.deepEqual([actual.t, actual.k], [n.t + dt, n.k + dk]);
  }
  assert.deepEqual(committed.tracks[1], initial.tracks[1]);
  assert.ok(committed.starts <= start.starts + 1);
  await stopped();
  await undo();

  // Resize from the actual handle while the original onset scrolls off screen.
  await reset();
  const handle = tile.locator('.durationEdge');
  await press(handle, 0.6);
  const resizeStart = await read();
  await page.mouse.wheel(120, 0);
  await waitScroll(resizeStart.x + 120, resizeStart.y);
  await page.mouse.wheel(-120, 0);
  await page.waitForFunction(() => (window as any).state.scroll === 0);
  await page.mouse.up();
  assert.deepEqual((await read()).tracks, initial.tracks);
  assert.equal(await page.locator('#duration').count(), 0);
  await reset();
  const handleGrab = await press(handle, 0.6);
  await page.mouse.move(edge.x, handleGrab.y);
  await waitScroll(345, initial.y);
  await page.mouse.move(drop.x, handleGrab.y);
  const resized = await read();
  const ticks = source.tail.ticks + Math.round((drop.x - handleGrab.x + resized.x) / resized.z);
  assert.equal(await tile.getAttribute('data-span'), String(ticks));
  assert.equal(await page.locator('#dropHint').count(), 1);
  await page.mouse.up();
  const resizeCommit = await read();
  assert.equal(resizeCommit.history, 1);
  assert.equal(
    resizeCommit.tracks[0].clips[0].ns.find((n) => n.id === source.id).tail.ticks,
    ticks,
  );
  assert.equal(await page.locator('#dropHint').count(), 0);
  await undo();
  await reset();
  await press(handle, 0.6);
  await page.mouse.up();
  await page.waitForSelector('#duration');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#duration', { state: 'hidden' });
  const resizeBlur = await press(handle, 0.6);
  await page.mouse.move(edge.x, resizeBlur.y);
  await waitScroll(65, initial.y);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert.equal((await read()).capture, false);
  assert.equal(await page.locator('#dropHint').count(), 0);
  await stopped();
  await page.mouse.up();
  assert.deepEqual((await read()).tracks, initial.tracks);

  // A grouped drop that would push an earlier note before tick zero is atomic.
  await reset();
  await press();
  await page.mouse.up();
  const later = page.locator(`[data-n="${other.id}"]`);
  await later.click({ modifiers: ['Shift'], position: { x: 5, y: 8 } });
  const laterGrab = await press(later);
  assert.deepEqual(new Set((await read()).selected), new Set([source.id, other.id]));
  await page.mouse.move(initial.left + 1, laterGrab.y);
  await page.mouse.up();
  assert.deepEqual((await read()).tracks, initial.tracks);
  assert.equal((await read()).history, 0);

  // Start actual edge drags, then cancel through each lifecycle event.
  for (const cancel of ['escape', 'blur', 'capture', 'cancel']) {
    await reset();
    await press();
    await page.mouse.move(edge.x, edge.y);
    await waitScroll(initial.x + 65, initial.y + 30);
    if (cancel === 'escape') await page.keyboard.press('Escape');
    else if (cancel === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    else
      await page.evaluate((cancel) => {
        const { pointerId } = window as any;
        const area = document.querySelector('#lower');
        if (cancel === 'capture') area.releasePointerCapture(pointerId);
        else area.dispatchEvent(new PointerEvent('pointercancel', { pointerId, bubbles: true }));
      }, cancel);
    if (cancel === 'capture') await page.mouse.move(edge.x - 1, edge.y);
    const canceled = await read();
    assert.equal(canceled.drag, null, cancel);
    assert.equal(canceled.capture, false, cancel);
    await stopped();
    await page.mouse.up();
    assert.deepEqual((await read()).tracks, initial.tracks, cancel);
    assert.equal((await read()).history, 0, cancel);
  }

  await reset(150);
  await press();
  await page.mouse.move(initial.left + 2, initial.top + 2);
  await page.waitForFunction(
    (y) => (window as any).state.scroll < 75 && document.querySelector('#lower').scrollTop < y - 40,
    initial.y,
  );
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await stopped();

  // Holding at a physical scroll boundary stops scrolling and still permits cancellation.
  await reset();
  await press();
  await page.mouse.move(initial.left + 1, edge.y);
  await page.mouse.wheel(-1e5, 1e5);
  await waitScroll(0, initial.maxY);
  await stopped();
  assert.equal((await read()).x, 0);
  assert.equal((await read()).y, initial.maxY);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual((await read()).tracks, initial.tracks);

  // Pencil input still auditions on press and commits on release. Both key shapes audition only.
  await reset();
  const keyY = (await tile.boundingBox()).y + start.rowH / 2;
  const beforeWrite = await read();
  await page.mouse.move(beforeWrite.left + beforeWrite.z * 30.5, keyY);
  await page.mouse.down();
  assert.equal(await page.locator('#draft-note').count(), 1);
  assert.ok((await read()).starts > beforeWrite.starts);
  assert.deepEqual((await read()).tracks, initial.tracks);
  await page.mouse.up();
  assert.equal((await read()).history, 1);
  assert.equal((await read()).tracks[0].clips[0].ns.at(-1).t, 30);
  assert.equal(await page.locator('#draft-note').count(), 0);
  await undo();
  for (const selector of ['.pkey[data-midi="60"]', '.pkey.sharp[data-midi="61"]']) {
    const key = page.locator(selector);
    const b = await key.boundingBox();
    const beforeKey = await read();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    assert.ok((await read()).starts > beforeKey.starts);
    assert.equal(await key.evaluate((el) => el.classList.contains('pressed')), true);
    await page.mouse.up();
    assert.deepEqual((await read()).tracks, initial.tracks);
  }
  assert.deepEqual(errors, []);
  console.log('Roll drag passed');
} finally {
  await app.close();
}
