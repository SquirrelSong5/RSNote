import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { pcm } from '../cli/audio.js';

// Run from app with RSNOTE_TEST_CHROME. Only synthetic projects and audio are used.
mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync('test-output/reference-head-');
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
      window.setup = async (writing, count, name, trial) => {
        const p = {...blank(), revision: uid()};
        p.tracks[0].clips.push(clip(0, 50, [note(12, 0, 12),note(18, 0, 16)]));
        for(let i=1;i<count;i++) p.tracks.push(track('音轨 '+(i+1), i%12));
        if(name) p.ref = {name, data: window.wav};
        await decodeRef(p.ref);
        Object.assign(state,{p, writing, trial:trial ? {d:0,k:0,ids:[],counts:'',name:'试改'}:null, cursor:4, z:16});
        window.snapshot = () => JSON.stringify([state.writing,state.cursor,state.drag,state.historyList.length,p.tracks,p.shift,document.querySelector('[data-a=play]').dataset.play]);
        window.position = () => [state.cursor, state.p.shift];
        render();
        document.querySelector('.trackRows').scrollTop = 0;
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
        { length: 160000 },
        (_, i) => Math.sin(i / 12) * (0.45 + 0.3 * Math.sin(i / 1500)),
      ),
      16000,
    ).toString('base64'),
  );
  const name = '山谷来信（降五个半音 · 100 BPM 对照）<A> & "练习".wav';
  const setup = (writing: boolean, count: number, title: string, trial = false) =>
    page.evaluate((args) => (window as any).setup(...args), [writing, count, title, trial]);
  const trigger = page.getByRole('button', { name: '原曲操作', exact: true });
  const popup = page.locator('#popup');
  const snap = () => page.evaluate(() => (window as any).snapshot());
  const shot = (file: string) => page.screenshot({ path: dir + '/' + file + '.png' });
  for (const writing of [false, true]) {
    await setup(writing, 2, '');
    assert.equal(await page.locator('.reference,#refwave').count(), 0);
    await page.setViewportSize({ width: 1024, height: 720 });
    await setup(writing, 14, '');
    assert.deepEqual(await page.locator('.ruler .rail button').allTextContents(), [
      '新建分组',
      '添加音轨',
    ]);
    assert.equal(await page.locator('.ruler .rail button svg:visible').count(), 2);
    await shot(writing ? 'write-empty' : 'arrange-empty');
    await page.click('[data-a="menu:0"]');
    assert.equal(await popup.locator('[data-a=reference]').count(), 1);
    await shot(writing ? 'file-write' : 'file');
    await popup.locator('[data-a=reference]').click();
    await page.locator('dialog[open] #reference-editor').waitFor();
    await page.keyboard.press('Escape');
    for (const [width, height, theme, count] of [
      [1360, 880, 'dark', 14],
      [1024, 720, 'light', 16],
      [2010, 980, 'light', 3],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
      await setup(writing, count, name);
      const geometry = () =>
        page.evaluate(() => {
          const el = (s: string) => document.querySelector<HTMLElement>(s)!;
          const box = (s: string) => el(s).getBoundingClientRect();
          const ref = '.reference',
            tr = '#trackList .lane:not(.focused)';
          const label = el(ref + ' b');
          return {
            top: box(ref + ' .rail').top,
            height: box(ref).height,
            overflow: label.scrollWidth > label.clientWidth,
            deltas: [
              box(ref).height - box(tr).height,
              box('#refwave').left - box('#ruler').left,
              box('#refwave').top - box(ref + ' .rail').top,
              box('#refwave').bottom - box(ref + ' .rail').bottom,
              ...[' .rail', ' .instrument', ' .name b', ' .options'].map(
                (s) => box(ref + s).left - box(tr + s).left,
              ),
            ],
            fonts: [ref, tr].map((s) => getComputedStyle(el(s + ' b')).font),
          };
        });
      const g = await geometry();
      console.log({ writing, width, ...g });
      assert.ok(g.deltas.every((d) => Math.abs(d) <= 1));
      assert.equal(g.fonts[0], g.fonts[1]);
      assert.ok(g.overflow);
      await page.locator('.reference b').hover();
      await page.locator('#hint').waitFor();
      assert.equal(await page.locator('#hint').textContent(), name);
      await page.mouse.move(5, 5);
      if (count > 10) {
        await shot((writing ? 'write' : 'arrange') + (width === 1024 ? '-narrow' : ''));
        const scroll = await page.locator('.trackRows').evaluate((el) => (el.scrollTop = 180));
        assert.ok(
          scroll > 0 && (await page.locator('.trackRows').evaluate((el) => el.scrollTop)) > 0,
        );
        assert.deepEqual(await geometry(), g);
      }
    }
    await page.setViewportSize({ width: 1360, height: 880 });
    await setup(writing, 14, '山谷来信.wav');
    const before = await snap();
    await trigger.focus();
    await page.keyboard.press('Space');
    await popup.waitFor();
    assert.deepEqual(await popup.locator('button').allTextContents(), [
      '原曲与歌词…',
      '分离声部',
      '原曲练习',
      '辅助扒谱',
    ]);
    await shot(writing ? 'menu-write' : 'menu');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    assert.ok(
      (await popup.isHidden()) && (await trigger.evaluate((el) => el === document.activeElement)),
    );
    await trigger.click();
    await page.locator('.reference b').click();
    assert.ok(await popup.isHidden());
    for (const [index, target] of [
      '#reference-editor',
      '#stems',
      '#ad-tab1[aria-pressed=true]',
      '#ad-tab2[aria-pressed=true]',
    ].entries()) {
      if (writing) {
        await trigger.press('Enter');
        for (let i = 0; i < index; i++) await page.keyboard.press('ArrowDown');
        await page.keyboard.press(index === 1 ? 'Space' : 'Enter');
      } else {
        await trigger.click();
        await popup.locator('button').nth(index).click();
      }
      await page.locator('dialog[open] ' + target).waitFor();
      await page.keyboard.press('Escape');
      await page.locator('dialog[open]').waitFor({ state: 'hidden' });
      assert.equal(await snap(), before);
    }
    for (const area of ['.reference b', '#refwave']) {
      const box = await page.locator(area).boundingBox();
      const rightClick = () =>
        page.locator(area).click({ button: 'right', position: { x: box.width - 3, y: 12 } });
      await rightClick();
      const menu = await popup.boundingBox();
      assert.ok(menu.x >= 0 && menu.x + menu.width <= 1360 && menu.y + menu.height <= 880);
      assert.equal(await popup.locator('button').first().textContent(), '原曲与歌词…');
      await shot(
        (writing ? 'write' : 'arrange') + (area === '#refwave' ? '-wave-right' : '-head-right'),
      );
      await page.keyboard.press('Escape');
      assert.ok(await popup.isHidden());
      await rightClick();
      await page.locator('.reference b').click();
      assert.ok(await popup.isHidden());
      await rightClick();
      await popup.locator('[data-a=reference]').click();
      await page.locator('#reference-editor').waitFor();
      const input = page.locator('[data-pick=audio] + input');
      const replacement = {
        name: '新原曲.wav',
        mimeType: 'audio/wav',
        buffer: pcm(new Float32Array(16000), 16000),
      };
      await input.setInputFiles(replacement);
      await page.keyboard.press('Escape');
      assert.equal(await snap(), before);
      assert.equal(await page.innerText('.reference b'), '山谷来信.wav');
      if (area === '#refwave') {
        await rightClick();
        await popup.locator('[data-a=reference]').click();
        await input.setInputFiles(replacement);
        await page.click('dialog [type=submit]');
        await page.locator('.reference b:has-text("新原曲.wav")').waitFor();
        assert.ok(await page.locator('#refwave').isVisible());
      }
    }
    const wave = page.locator('#refwave');
    await wave.click({ position: { x: 128, y: 12 } });
    assert.deepEqual(await page.evaluate(() => (window as any).position()), [8, 0]);
    const origin = await wave.boundingBox();
    await page.mouse.move(origin.x + 128, origin.y + 12);
    await page.mouse.down();
    await page.mouse.move(origin.x + 160, origin.y + 12);
    await page.mouse.up();
    assert.deepEqual(await page.evaluate(() => (window as any).position()), [8, 2]);
    await page.click('#ruler', { button: 'right' });
    assert.ok(await popup.locator('[data-a^="mark:"]').isVisible());
    await page.keyboard.press('Escape');
    await page.click('#trackList .lane .rail', { button: 'right' });
    assert.ok(await popup.locator('[data-a^="instrument:"]').isVisible());
    await page.keyboard.press('Escape');
    await setup(writing, 12, name, true);
    await page.click('#refwave', { button: 'right' });
    assert.ok(await popup.isHidden());
    assert.ok(await trigger.isDisabled());
    assert.ok(await page.locator('.reference [data-a=shift]').isDisabled());
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
