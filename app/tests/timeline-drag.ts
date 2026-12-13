import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { pcm } from '../cli/audio.js';

// Run from app with RSNOTE_TEST_CHROME. Only synthetic projects and audio are used.
mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync('test-output/timeline-drag-');
console.log(dir);
const bundle = await build({
  stdin: {
    contents: `
      import './ui/gestures.js';
      import './ui/tooltip.js';
      import { state } from './ui/session.js';
      import { render } from './ui/workspace.js';
      import { blank, clip, note, track, uid } from './domain/score.js';
      import { decodeRef } from './ui/audio.js';
      import {prepareMedia} from './ui/media.js';
      await prepareMedia();
      window.setup = async (z,long) => {
        const p = {...blank(), revision: uid(),shift:10,marks:[{name:'段落',t:20}],lyrics:[[12.5,'合成歌词'],[38,'第二行']]};
        p.tracks[0].clips.push(clip(10,25,[note(12,0,12),note(18,0,16)]));
        p.tracks.push(track('目标轨',1));
        if(long) {
          for(let i=0;i<24;i++) {
            const r=track('长曲 '+i, i%12);
            r.clips.push(clip(0,36000,Array.from({length:2000},(_,k)=>note(k*18,i%12,k%20))));
            p.tracks.push(r);
          }
        }
        p.ref = {name:'合成波形.wav', data:window.wav};
        if(!window.state) await decodeRef(p.ref);
        window.state=state;
        Object.assign(state,{p,writing:false,sel:[],focus:0,historyList:[],cursor:40,z,scroll:0});
        render();
        document.querySelector('.trackRows').scrollTop=0;
      };
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: 'esm',
  write: false,
  plugins: [
    {
      name: 'skip-home',
      setup(builder) {
        // Initialize the swatches after the bundled cyclic editor imports resolve.
        builder.onLoad({ filter: /[\\/]media\.js$/ }, ({ path }) => ({
          contents: readFileSync(path, 'utf8').replace('await prepareMedia();', ''),
        }));
        builder.onLoad({ filter: /[\\/]preferences\.js$/ }, () => ({
          contents:
            'export const settings = () => {}, locateProject = settings, appVersion = settings;',
        }));
        builder.onLoad({ filter: /[\\/]projects\.js$/ }, () => ({
          contents: `
            export const home = () => {}, autosave = home, showSaveStatus = home, output = home,
              createProject = home, enter = home, recover = home, save = home;
          `,
        }));
      },
    },
  ],
});
const browser = await chromium.launch({ executablePath: process.env.RSNOTE_TEST_CHROME });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(3500);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const html = readFileSync('ui/index.html', 'utf8');
  const body = html.split('<body>')[1].split('<script')[0];
  await page.route('**/*', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body>' + body });
    if (path === '/rsnote.svg') return route.fulfill({ path: 'ui/rsnote.svg' });
    if (path === '/test.js')
      return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text });
    return route.abort();
  });
  await page.goto('https://localhost/');
  for (const [, file] of html.matchAll(/href="([\w-]+\.css)"/g))
    await page.addStyleTag({ content: readFileSync('ui/' + file, 'utf8') });
  await page.evaluate(
    async (wav) => {
      Object.assign(window, {
        wav,
        desktop: {
          platform: 'win32',
          onUpdate() {},
          onProjects() {},
          onClose() {},
          theme() {},
          media: async () => ({ blocks: Array(24).fill(null) }),
        },
      });
      document.querySelector<HTMLElement>('#home').hidden = true;
      document.querySelector<HTMLElement>('#studio').hidden = false;
      const url = '/test.js';
      await import(url);
    },
    pcm(
      Float32Array.from(
        { length: 300 * 8000 },
        (_, i) => Math.sin(i / 12) * (0.45 + 0.3 * Math.sin(i / 1500)),
      ),
      8000,
    ).toString('base64'),
  );
  const baseline = process.argv.includes('--before');
  async function setup(z: number, long = false) {
    await page.evaluate(([z, long]) => (window as any).setup(z, long), [z, long]);
  }
  const mouse = page.mouse;
  const frame = () =>
    page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  const shot = (file: string) => page.screenshot({ path: dir + '/' + file + '.png' });
  const read = () =>
    page.evaluate(() => {
      const s = (window as any).state;
      const left = document.querySelector('#ruler')!.getBoundingClientRect().left;
      const pos = (css: string) => document.querySelector(css)?.getBoundingClientRect().left - left;
      return {
        wave: pos('#refwave .reference-span'),
        clip: pos('[data-r="0"] .clip'),
        line: pos('#drag-guide:not([hidden])'),
        shift: s.p.shift,
        a: s.p.tracks[0].clips[0]?.a,
        cursor: s.cursor,
        history: s.historyList.length,
        scroll: s.scroll,
        lyrics: s.p.lyrics,
        sel: s.sel.length,
        copy: s.p.tracks[0].clips.length,
        cross: s.p.tracks[1].clips.length,
        captured: document.querySelector('#workspace')!.hasPointerCapture(1),
      };
    });
  async function grab(kind: string, z: number) {
    const r = (await page
      .locator(kind === 'wave' ? '#refwave' : '[data-r="0"] .laneInner')
      .boundingBox())!;
    const x = Math.round(r.x + 14.45 * z),
      y = r.y + r.height / 2;
    await mouse.move(x, y);
    await mouse.down();
    return { x, y, right: r.x + r.width };
  }
  for (const z of [3.5, 4, 12, 32])
    for (const kind of ['wave', 'clip'] as const) {
      await setup(z);
      const { x, y } = await grab(kind, z);
      await mouse.move(x + 10 * z + 3, y);
      await frame();
      const preview = await read();
      if (z === 12) await shot(kind + '-snap');
      await mouse.move(x + 10 * z + 9, y);
      await frame();
      const released = await read();
      await mouse.up();
      const end = await read();
      const error = Math.abs(end[kind] - released[kind]);
      console.log({
        kind,
        z,
        snap: preview[kind],
        captured: preview.captured,
        line: preview.line,
        free: released[kind],
        end: end[kind],
        error,
      });
      if (baseline) continue;
      assert.equal(preview[kind], 20 * z);
      assert.equal(preview.line, 20 * z);
      assert.ok(preview.captured);
      assert.ok(Number.isNaN(released.line));
      assert.ok(Math.abs(released[kind] - Math.round((10 * z + 9) / z) * z - 10 * z) < 0.1);
      assert.ok(error < 0.1);
      assert.equal(end.history, 1);
      assert.deepEqual(end.lyrics, [
        [12.5, '合成歌词'],
        [38, '第二行'],
      ]);
    }
  if (!baseline) {
    const key = (k: string) => page.keyboard.press(k);
    for (const kind of ['wave', 'clip'] as const) {
      await setup(4);
      let { x, y } = await grab(kind, 4);
      await mouse.move(x + 3, y);
      await mouse.up();
      const click = await read();
      assert.equal(click.history, 0);
      if (kind === 'wave')
        assert.equal(
          click.cursor,
          Math.round((x - (await page.locator('#ruler').boundingBox())!.x) / 4),
        );
      else assert.equal(click.sel, 1);
      await setup(12, true);
      const start = await grab(kind, 12);
      await page.evaluate(() => {
        const w = window as any;
        w.toolbar = document.querySelector('#transport').firstElementChild;
        w.rows = document.querySelector('.trackRows');
        w.frames = [];
        const frame = (t: number) => {
          if (w.state.drag) {
            w.frames.push(t);
            requestAnimationFrame(frame);
          }
        };
        requestAnimationFrame(frame);
      });
      await mouse.move(start.x + 360, start.y, { steps: 30 });
      await frame();
      const stats = await page.evaluate(() => {
        const w = window as any;
        const gaps = w.frames
          .slice(1)
          .map((t: number, i: number) => t - w.frames[i])
          .sort((a: number, b: number) => a - b);
        return {
          frames: gaps.length,
          p50: gaps[Math.floor(gaps.length * 0.5)],
          p95: gaps[Math.floor(gaps.length * 0.95)],
          stable: w.toolbar.isConnected && w.rows.isConnected,
        };
      });
      console.log('36000 ticks, 48002 notes', kind, stats);
      assert.ok(stats.stable);
      assert.equal((await read()).line, 480);
      await mouse.move(start.right - 1, start.y);
      const edgeMs = await page.evaluate(async () => {
        const start = performance.now();
        for (let i = 0; i < 12; i++)
          await new Promise<void>((done) => requestAnimationFrame(() => done()));
        return (performance.now() - start) / 12;
      });
      console.log(kind, 'mean edge frame ms', edgeMs);
      const edge = await read();
      assert.ok(edge.scroll > 0);
      await shot(kind + '-scroll');
      await key('Escape');
      await mouse.up();
      const cancelled = await read();
      assert.equal(cancelled.scroll, 0);
      assert.equal(cancelled.history, 0);
      assert.equal(cancelled[kind], 120);
      assert.ok(!cancelled.captured);
      await setup(12, true);
      const again = await grab(kind, 12);
      await mouse.move(again.right - 2, again.y);
      for (let i = 0; i < 5; i++) await frame();
      await mouse.move(again.right - 120, again.y);
      await frame();
      const before = await read();
      await mouse.up();
      const after = await read();
      assert.ok(Math.abs(before[kind] - after[kind]) < 0.1);
      assert.equal(after.history, 1);
      console.log('scroll', kind, after.scroll, 'drop error', after[kind] - before[kind]);
      await key('Control+z');
      const undone = await read();
      assert.deepEqual([undone.a, undone.shift, undone.history], [10, 10, 0]);
      assert.deepEqual(undone.lyrics, [
        [12.5, '合成歌词'],
        [38, '第二行'],
      ]);
    }
    const vertical = await grab('clip', 12);
    const rows = page.locator('.trackRows');
    const bounds = (await rows.boundingBox())!;
    await mouse.move(vertical.x, bounds.y + bounds.height - 3);
    for (let i = 0; i < 6; i++) await frame();
    assert.ok(await rows.evaluate((el) => el.scrollTop > 0));
    await key('Escape');
    await mouse.up();
    assert.equal(await rows.evaluate((el) => el.scrollTop), 0);
    await setup(12);
    const cross = await grab('clip', 12);
    const target = (await page.locator('[data-r="1"] .laneInner').boundingBox())!;
    await mouse.move(cross.x, target.y + 12);
    await frame();
    await shot('cross');
    assert.equal(await page.locator('[data-r="1"] .clip').count(), 1);
    await mouse.up();
    assert.equal((await read()).cross, 1);
    await key('Control+z');
    assert.equal((await read()).cross, 0);
    await page.keyboard.down('Alt');
    const copy = await grab('clip', 12);
    await mouse.move(copy.x + 15 * 12 - 3, copy.y);
    await frame();
    assert.equal((await read()).line, 300);
    await mouse.up();
    await page.keyboard.up('Alt');
    assert.equal((await read()).copy, 2);
    await key('Control+z');
    assert.equal((await read()).copy, 1);
    await page.keyboard.down('Control');
    const box = await grab('clip', 12);
    await mouse.move(box.x + 72, box.y + 20);
    await mouse.up();
    await page.keyboard.up('Control');
    assert.equal((await read()).sel, 1);
    await page.locator('#ruler').click({ position: { x: 180, y: 10 } });
    await key('s');
    assert.equal((await read()).copy, 2);
    await key('Control+z');
    assert.equal((await read()).copy, 1);
    await setup(12);
    const wave = await grab('wave', 12);
    await mouse.move(wave.x - 168, wave.y);
    await frame();
    assert.equal((await read()).wave, -48);
    await mouse.up();
    assert.equal((await read()).shift, -4);
    await key('Control+z');
    assert.equal((await read()).shift, 10);
    await setup(12);
    const trim = (await page.locator('.laneInner .clip').boundingBox())!;
    await mouse.move(trim.x + trim.width - 2, trim.y + 12);
    await mouse.down();
    await mouse.move(trim.x + trim.width - 62, trim.y + 12);
    await frame();
    assert.equal((await page.locator('.laneInner .clip').boundingBox())!.width, 120);
    await mouse.up();
    assert.equal((await page.locator('.laneInner .clip').boundingBox())!.width, 120);
    await key('Control+z');
    assert.equal((await page.locator('.laneInner .clip').boundingBox())!.width, 180);
    await page.keyboard.down('Alt');
    const blocked = await grab('clip', 12);
    await mouse.move(blocked.x + 60, blocked.y);
    await mouse.up();
    await page.keyboard.up('Alt');
    assert.equal((await read()).copy, 1);
    assert.equal((await read()).history, 0);
    const lost = await grab('wave', 12);
    await mouse.move(lost.x + 120, lost.y);
    await frame();
    await page.evaluate(() => document.querySelector('#workspace')!.releasePointerCapture(1));
    await mouse.move(lost.x + 130, lost.y);
    await mouse.up();
    assert.equal((await read()).history, 0);
    assert.equal((await read()).wave, 120);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
