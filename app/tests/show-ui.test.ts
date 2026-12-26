import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { launchBrowser, structureAdvanced } from './headless.ts';
import { selectIcons } from './select-icons.ts';
import { rehearsal } from './show-fixture.ts';
import { run as showCommand } from '../cli/show.ts';
import { editShow } from '../domain/show.ts';

test(
  '结构与演出共用时钟，切换视角保留相机、跟随和键盘焦点',
  { skip: !process.env.RSNOTE_TEST_CHROME },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'rsnote-show-ui-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const bundle = await build({
      stdin: {
        contents: `
 import {engineering} from './ui/engineering.ts'
 import {state} from './ui/session.js'
 import {undo} from './ui/history.js'
 Object.assign(window,{state,engineering,undo})
 `,
        resolveDir: process.cwd(),
      },
      bundle: true,
      write: false,
      plugins: [
        {
          name: 'isolated',
          setup(builder) {
            builder.onLoad({ filter: /[\\/](workspace|media|projects|timeline)\.js$/ }, () => ({
              contents: `
 export const render=()=>{},head=render,autosave=render,viewWidth=render,
 revealTrack=render,prepareMedia=render,createProject=render,chooseTrack=render,changeView=render,D={},output=render
 const outsideNotationShell = () => { throw Error('Unexpected notation call in show test'); };
 export const drumKey=outsideNotationShell, renderViewport=outsideNotationShell,
   gridX=outsideNotationShell, x=outsideNotationShell, scrollTime=outsideNotationShell,
   tickAt=outsideNotationShell;
 `,
            }));
          },
        },
      ],
    });
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({ viewport: { width: 1340, height: 832 } });
      await structureAdvanced(page);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.setDefaultTimeout(6000);
      await page.route('**/*', (route) =>
        route.request().url() === 'https://localhost/'
          ? route.fulfill({
              contentType: 'text/html',
              body: '<!doctype html><meta charset="utf-8"><dialog></dialog><div id="toast" popover="manual"></div>',
            })
          : route.abort(),
      );
      // Keep canvases in software. Chrome would move a canvas there after a few readbacks,
      // and the two rasterizers antialias line corners differently.
      await page.addInitScript(() => {
        const get = HTMLCanvasElement.prototype.getContext as any;
        HTMLCanvasElement.prototype.getContext = function (type: string, options?: object) {
          return get.call(this, type, type === '2d' ? { ...options, willReadFrequently: true } : options);
        } as any;
      });
      await page.goto('https://localhost/');
      for (const file of ['ui', 'controls', 'choices', 'studio', 'engineering'])
        await page.addStyleTag({ content: readFileSync('ui/' + file + '.css', 'utf8') });
      await page.addStyleTag({ content: selectIcons });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const { q, show, adjust } = rehearsal();
      const video = {
        width: 2, height: 2, start: 0, step: 1,
        rgb: Buffer.concat(Array.from({ length: 80 }, (_, t) =>
          Buffer.from([12, 34, t, 60, 150, 210, 240, 90, 72, 255, 230, 130]),
        )).toString('base64'),
      };
      const project = {
        ...q,
        buildRouting: 'instrument',
        show: editShow(show, { ...adjust, screen: { ...adjust.screen, video, rotate: [0, 12, 0] } }),
      };
      const file = join(dir, 'rehearsal.rsn'),
        frame = join(dir, 'frame.png');
      writeFileSync(file, JSON.stringify({ format: 'RSNote-prototype-1', project }));
      await showCommand(['frame', file, '--seat', '移动', '--tick', '12', '--out', frame]);
      await page.evaluate((p) => {
        const w = window as any;
        w.desktop = { textures: async () => ({}) };
        w.state.p = p;
        w.engineering();
      }, project);
      const shot = async (name: string) => {
        if (process.env.RSNOTE_SHOW_SHOTS)
          await page.screenshot({ path: join(process.env.RSNOTE_SHOW_SHOTS, name + '.png') });
      };
      const toggle = page.locator('#eng-show');
      const structure = () =>
        page.locator('#eng-canvas').evaluate(async (c: HTMLCanvasElement) => {
          const frame = () => new Promise((done) => requestAnimationFrame(done));
          const read = () => c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          await frame();
          await frame();
          let pixels = read();
          // Leaving the audience view resizes and so clears this canvas until its next frame.
          // A canvas that stays blank is returned as is and fails the comparison.
          for (let i = 0; i < 30 && pixels.every((v) => !v); i++) {
            await frame();
            pixels = read();
          }
          return {
            width: c.width,
            height: c.height,
            hash: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', pixels))),
          };
        });
      await page.waitForFunction(() =>
        document.querySelector('#eng-cache').textContent.includes('缺 '),
      );
      await page.click('#eng-top');
      await page.uncheck('#eng-follow');
      await shot('structure');
      const original = await structure();
      assert.deepEqual(await structure(), original);
      await toggle.press('Enter');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'eng-show');
      assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
      await page.selectOption('#eng-seat', '移动');
      await page.locator('#eng-time').evaluate((el: HTMLInputElement) => {
        el.value = '6';
        el.dispatchEvent(new Event('input'));
      });
      assert.equal(await page.inputValue('#eng-routing'), 'instrument');
      const same = await page.locator('#eng-frame').evaluate(
        async (c: HTMLCanvasElement, src) => {
          const image = new Image();
          image.src = src;
          await image.decode();
          const other = document.createElement('canvas');
          other.width = image.width;
          other.height = image.height;
          other.getContext('2d').drawImage(image, 0, 0);
          const pixels = (a: HTMLCanvasElement) =>
            a.getContext('2d').getImageData(0, 0, a.width, a.height).data;
          const expected = pixels(other);
          return (
            c.width === other.width &&
            c.height === other.height &&
            pixels(c).every((value, i) => value === expected[i])
          );
        },
        'data:image/png;base64,' + readFileSync(frame, 'base64'),
      );
      assert.equal(same, true);
      await shot('audience');
      await page.selectOption('#eng-object', '锚点');
      assert.equal(await page.isChecked('#eng-locked'), true);
      await page.uncheck('#eng-locked');
      assert.deepEqual(await page.evaluate(() => (window as any).state.p.show.locked), []);
      await toggle.press('Space');
      assert.deepEqual(await structure(), original);
      assert.equal(await page.isChecked('#eng-follow'), false);
      await page.click('#eng-play');
      await toggle.click();
      assert.equal(await page.inputValue('#eng-seat'), '移动');
      await page.waitForFunction(
        () => Number((document.querySelector('#eng-time') as HTMLInputElement).value) > 7,
      );
      await toggle.click();
      assert.equal(await page.getAttribute('#eng-play', 'aria-label'), '暂停');
      await page.click('#eng-play');
      assert.equal(await page.isChecked('#eng-follow'), false);
      await toggle.click();
      await page.click('#eng-play');
      await page.waitForFunction(
        () => Number((document.querySelector('#eng-time') as HTMLInputElement).value) > 12,
      );
      await page.click('#eng-play');
      const pixels = () =>
        page.locator('#eng-frame').evaluate((c: HTMLCanvasElement) => c.toDataURL());
      const paused = await pixels();
      const time = await page.inputValue('#eng-time');
      await page.evaluate(() => new Promise<void>((done) => setTimeout(done, 160)));
      assert.equal(await pixels(), paused);
      assert.equal(await page.inputValue('#eng-time'), time);
      await shot('paused');
      const jump = async (value: string) =>
        page.locator('#eng-time').evaluate((el: HTMLInputElement, v) => {
          el.value = v;
          el.dispatchEvent(new Event('input'));
        }, value);
      await jump('5.5');
      assert.notEqual(await pixels(), paused);
      await jump(time);
      assert.equal(await pixels(), paused);
      await page.setViewportSize({ width: 360, height: 650 });
      assert.ok(
        await page.locator('#engineering').evaluate((el) => el.scrollWidth <= el.clientWidth),
      );
      await page.evaluate(() => document.querySelector('dialog').close());
      await page.evaluate(() => (window as any).undo());
      assert.deepEqual(await page.evaluate(() => (window as any).state.p.show.locked), ['锚点']);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
