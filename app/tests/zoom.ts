import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { launchBrowser } from './headless.ts';
import { pcm } from '../cli/audio.js';

// Run from app with RSNOTE_TEST_CHROME set. Exercise the source UI without the desktop shell.
const bundle = await build({
  stdin: {
    contents: `
      import './ui/gestures.js';
      import { state } from './ui/session.js';
      import { render, viewWidth } from './ui/workspace.js';
      import { blank, clip, note, track } from './domain/score.js';
      import { decodeRef } from './ui/audio.js';
      const p = blank();
      p.tracks[0].clips.push(clip(0, 990, [note(0, 0, 12), note(25, 0, 12), note(849, 0, 15)]));
      p.tracks.push(track('空轨', 1));
      p.ref = { name: '参考', data: window.wav };
      await decodeRef(p.ref);
      p.cues = [{ name: '声音', t: 0, kind: 'vocal', duration: 5, volume: 1, ogg: window.wav }];
      state.p = p;
      Object.assign(window, { state, render, viewWidth });
    `,
    resolveDir: process.cwd(),
  },
  format: 'esm',
  bundle: true,
  write: false,
  plugins: [
    {
      name: 'skip-home',
      setup(builder) {
        builder.onLoad({ filter: /[\\/]media\.js$/ }, () => ({
          contents:
            "export const D = { blocks: Array(24).fill(['','']) }, prepareMedia = () => {};",
        }));
        builder.onLoad({ filter: /[\\/]preferences\.js$/ }, () => ({
          contents: 'export const settings = () => {}, locateProject = settings, appVersion = Promise.resolve("test");',
        }));
        builder.onLoad({ filter: /[\\/]projects\.js$/ }, () => ({
          contents: `
            export const home = () => {}, autosave = home, showSaveStatus = home, output = home,
              createProject = home, enter = home, recover = home, save = home, envelope = home, flushDraft = home;
          `,
        }));
      },
    },
  ],
});
const browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1320, height: 860 } });
  page.setDefaultTimeout(4000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const body = readFileSync('ui/index.html', 'utf8').split('<body>')[1].split('<script')[0];
  await page.route('https://localhost/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><body>' + body }),
  );
  await page.goto('https://localhost/');
  for (const [, file] of readFileSync('ui/index.html', 'utf8').matchAll(/href="([\w-]+\.css)"/g))
    await page.addStyleTag({ content: readFileSync('ui/' + file, 'utf8') });
  await page.evaluate(
    (wav) => {
      Object.assign(window, { wav });
      document.querySelector<HTMLElement>('#home').hidden = true;
      document.querySelector<HTMLElement>('#studio').hidden = false;
    },
    pcm(new Float32Array(3200), 32000).toString('base64'),
  );
  await page.route('https://localhost/zoom.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text }),
  );
  await page.evaluate(async () => {
    const url = '/zoom.js';
    await import(url);
  });
  assert.deepEqual(errors, []);
  const reset = (writing: boolean, z = 20, scroll = 350) =>
    page.evaluate(
      ({ writing, z, scroll }) => {
        const w = window as any;
        Object.assign(w.state, { writing, z, scroll, followPlayhead: true });
        w.render();
      },
      { writing, z, scroll },
    );
  type WheelOptions = Pick<WheelEventInit, 'deltaX' | 'deltaY' | 'altKey' | 'ctrlKey' | 'shiftKey'>;
  const wheel = (selector: string, options: WheelOptions = {}, fraction = 0.37) =>
    page.evaluate(
      ({ selector, options, fraction }) => {
        const { state, viewWidth } = window as any;
        const target = document.querySelector(selector);
        const rect = target.getBoundingClientRect();
        const clientX = Math.round(rect.left + fraction * rect.width);
        const nav = target.closest('#navigator')?.getBoundingClientRect();
        const before = state.z;
        const origin = target.closest('.strip') ?? document.querySelector('#ruler');
        const tick = nav
          ? ((clientX - nav.left) / nav.width) * state.total
          : (clientX - origin.getBoundingClientRect().left + state.scroll) / before;
        const offset = tick * before - state.scroll;
        const event = new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          clientX,
          ctrlKey: true,
          deltaY: -100,
          ...options,
        });
        target.dispatchEvent(event);
        const { z, scroll, followPlayhead } = state;
        return {
          before,
          z,
          scroll,
          followPlayhead,
          prevented: event.defaultPrevented,
          offset,
          after: tick * z - scroll,
          width: viewWidth(),
        };
      },
      { selector, options, fraction },
    );
  for (const writing of [true, false]) {
    const lane = writing ? '#grid' : '[data-r="1"] .laneInner';
    const tracks = writing ? [lane] : [lane, '.trackRows', '[data-r="0"] .laneInner'];
    for (const selector of [...tracks, '#ruler', '#refwave', '.cue-stack .strip']) {
      await reset(writing);
      const result = await wheel(selector);
      assert.ok(result.z > result.before && result.prevented && !result.followPlayhead, selector);
      assert.ok(Math.abs(result.after - result.offset) < 1e-6, selector);
      const back = await wheel(selector, { deltaY: 100 });
      assert.ok(Math.abs(back.scroll - 350) < 1e-6 && Math.abs(back.z - 20) < 1e-6);
    }
    await reset(writing, 63);
    assert.equal((await wheel(lane)).z, 64);
    assert.equal((await wheel(lane)).z, 64);
    assert.ok((await wheel(lane, { deltaY: 1 })).z < 64);
    const min = await page.evaluate((ticks) => ((window as any).viewWidth() - 16) / ticks,
      writing ? 850 : 990);
    await reset(writing, min * 1.1, 0);
    assert.equal((await wheel(lane, { deltaY: 100 })).z, min);
    assert.equal((await wheel(lane, { deltaY: 100 })).scroll, 0);
    assert.ok((await wheel(lane)).z > min);
    await reset(writing);
    assert.equal((await wheel(lane, { ctrlKey: false, altKey: true })).z, 20);
    assert.equal((await wheel(lane, { ctrlKey: false, deltaX: 30, deltaY: 0 })).scroll, 380);
    assert.equal((await wheel(lane, { ctrlKey: false, shiftKey: true })).scroll, 280);
    assert.equal((await wheel(lane, { ctrlKey: false })).scroll, 280);
    assert.equal((await wheel('.cue-stack', { ctrlKey: false })).prevented, false);
    assert.equal((await wheel('#trackList .rail')).z, 20);
    await reset(writing, 20, 4000);
    const inside = await wheel('#window');
    assert.ok(inside.z > 20 && Math.abs(inside.after - inside.offset) < 1e-6);
    const outside = await wheel('#navigator', { deltaY: 100 }, 0.75);
    assert.ok(outside.z < inside.z && Math.abs(outside.after - outside.width / 2) < 1e-6);
    assert.equal((await wheel('#summary')).z, outside.z);
    assert.equal((await wheel('#navigator', {}, 0)).scroll, 0);
    const end = await wheel('#navigator', {}, 1);
    assert.ok(Math.abs(end.after - end.width) < 1e-6);
    await reset(writing, 63);
    const box = await page.locator(lane).boundingBox();
    await page.mouse.move(box.x + 150, box.y + box.height / 2);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.waitForFunction(() => (window as any).state.z === 64);
    await page.mouse.wheel(0, -100);
    await page.mouse.wheel(0, 100);
    await page.waitForFunction(() => (window as any).state.z < 64);
    await page.keyboard.up('Control');

    // Drag from the maximum, then reverse without releasing the original thumb.
    await reset(writing, 64, 0);
    const slider = page.locator('#zoom');
    const input = await slider.elementHandle();
    const rect = await slider.boundingBox();
    const y = rect.y + rect.height / 2;
    await page.mouse.move(rect.x + rect.width - 7, y);
    await page.mouse.down();
    const sample = async (fraction: number) => {
      await page.mouse.move(rect.x + rect.width * fraction, y, { steps: 3 });
      const result = await input.evaluate((el: HTMLInputElement) => ({
        mounted: el === document.querySelector('#zoom'),
        value: el.valueAsNumber,
        z: (window as any).state.z,
        width: document.querySelector('#window').getBoundingClientRect().width,
      }));
      assert.ok(result.mounted);
      assert.equal(result.z, result.value);
      return result;
    };
    const first = await sample(0.68);
    const second = await sample(0.3);
    const reverse = await sample(0.55);
    assert.ok(first.z < 64 && second.z < first.z && reverse.z > second.z);
    assert.ok(second.width > first.width && reverse.width < second.width);
    await page.mouse.up();
    assert.equal(await page.evaluate(() => (window as any).state.z), reverse.z);
    const zoomed = await wheel(lane);
    const displayed = await slider.evaluate((el: HTMLInputElement) => el.valueAsNumber);
    assert.ok(Math.abs(displayed - zoomed.z) < 1e-6);
  }
  await reset(false, 20, 4000);
  const viewport = page.locator('#window');
  const start = await viewport.boundingBox();
  await page.mouse.move(start.x + start.width / 2, start.y + 10);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 100, start.y + 10, { steps: 4 });
  await page.mouse.up();
  assert.ok(Math.abs((await viewport.boundingBox()).x - start.x - 100) < 1);
  assert.deepEqual(errors, []);
  console.log('Zoom checks passed');
} finally {
  await browser.close();
}
