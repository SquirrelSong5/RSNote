import test from 'node:test';
import { selectIcons } from './select-icons.ts';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { wave } from '../domain/adapt-audio.ts';
import { blank, clip, note, track, uid } from '../domain/score.js';

// Exercise real dialog, Web Audio scheduling and history without starting the desktop shell.
test(
  '适配面板 · 入口、范围、前后试听、应用与体检定位',
  { skip: !process.env.RSNOTE_TEST_CHROME },
  async () => {
    const bundle = await build({
      stdin: {
        contents: `
    import { adaptDialog } from './ui/adapt.ts';
    import { state } from './ui/session.js';
    import { undo } from './ui/history.js';
    import { decodeRef } from './ui/audio.js';
    Object.assign(window,{adaptDialog,state,undo,decodeRef});
   `,
        resolveDir: process.cwd(),
      },
      write: false,
      bundle: true,
      plugins: [
        {
          name: 'shell',
          setup(builder) {
            builder.onLoad({ filter: /[\\/](workspace|media|projects|timeline)\.js$/ }, () => ({
              contents: `
       export const render=()=>{}, head=render, autosave=render, viewWidth=render,
       chooseTrack=(r)=>window.state.focus=r, revealTrack=render, prepareMedia=render, D={};
     `,
            }));
          },
        },
      ],
    });
    const browser = await chromium.launch({
      executablePath: process.env.RSNOTE_TEST_CHROME,
      headless: true,
    });
    try {
      const page = await browser.newPage({ viewport: { width: 1020, height: 714 } });
      page.setDefaultTimeout(4000);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('https://localhost/**', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<dialog></dialog><div id="toast"></div>',
        }),
      );
      await page.goto('https://localhost/');
      for (const file of ['ui', 'controls', 'choices', 'adapt'])
        await page.addStyleTag({ content: readFileSync('ui/' + file + '.css', 'utf8') });
      await page.addStyleTag({ content: selectIcons });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const p = { ...blank(), revision: uid() };
      p.tracks[0].clips = [clip(0, 30, [note(0, 0, 6, 0), note(20, 0, 4)])];
      const tr = { ...track('伴奏 <远>', 2), group: '弦乐' };
      tr.clips = [clip(0, 30, [note(19, 2, 8, 0)])];
      p.tracks.push(tr);
      await page.evaluate((project) => {
        const { state } = window as any;
        Object.assign(state, { p: project, range: [10, 25], cursor: 18 });
        state.folded.add('弦乐');
      }, p);
      const open = async (tab: number) => {
        await page.evaluate((i) => (window as any).adaptDialog(undefined, i), tab);
        assert.equal(
          await page.getAttribute('#adapt nav [aria-pressed=true]', 'id'),
          'ad-tab' + tab,
        );
        assert.equal(await page.locator('#adapt section:visible').count(), 1);
      };
      const close = () => page.keyboard.press('Escape');
      const shot = async (name: string) => {
        if (!process.env.RSNOTE_ADAPT_SHOTS) return;
        await page.mouse.move(0, 0);
        await page.waitForSelector('#toast', { state: 'hidden' });
        await page.screenshot({ path: process.env.RSNOTE_ADAPT_SHOTS + '/' + name + '.png' });
      };
      const fits = async () => {
        assert.ok(
          await page.evaluate(() =>
            ['dialog', '.dbody', '#adapt'].every((selector) => {
              const el = document.querySelector(selector);
              return el.scrollWidth <= el.clientWidth;
            }),
          ),
        );
      };
      await open(0);
      assert.match(await page.textContent('#ad-scope'), /全曲.*3 音/);
      assert.ok(await page.isHidden('#ad-gap'));
      await page.fill('#ad-speed', '1.4');
      await page.click('#ad-suggest');
      await page.fill('#ad-speed', '0.4');
      assert.ok(await page.isDisabled('#ad-apply'));
      await page.fill('#ad-speed', '1.25');
      assert.match(await page.textContent('#ad-diagnostics-summary'), /100.00 → 125.00/);
      for (const button of ['before', 'hear']) {
        await page.click('#ad-' + button);
        await page.click('.dfoot button:has-text("停止试听")');
        assert.equal(await page.evaluate(() => (window as any).state.p.bpm), 100);
      }
      await page.click('#ad-apply');
      assert.equal(await page.evaluate(() => (window as any).state.p.bpm), 125);
      await page.evaluate(async () => {
        const w = window as any;
        await w.undo();
        w.state.range = [10, 25];
        w.state.cursor = 18;
      });
      await open(3);
      assert.match(await page.textContent('#ad-issue0'), /伴奏 <远>.*零力度/);
      await page.click('#ad-issue0');
      assert.deepEqual(
        await page.evaluate(() => {
          const { focus, cursor, folded } = (window as any).state;
          return [focus, cursor, folded.size];
        }),
        [1, 19, 0],
      );
      await open(1);
      assert.ok(await page.isDisabled('#ad-listen'));
      await close();
      const data = wave({ data: new Float32Array(72000), sampleRate: 24000 });
      await page.evaluate(
        async (ref) => {
          const w = window as any;
          w.state.p.ref = ref;
          await w.decodeRef(ref);
        },
        {
          name: '山谷回声 · 钢琴与弦乐合奏（练习版）' + ' <A&B>'.repeat(14) + '.wav',
          data: Buffer.from(data).toString('base64'),
        },
      );
      await open(1);
      assert.match(await page.textContent('#ad-scope'), /00:01.0.*00:02.5/);
      assert.ok(await page.isDisabled('#ad-replace'));
      await page.fill('#ad-refspeed', '0.5');
      assert.match(await page.textContent('#ad-duration'), /1.5 → 3.0 秒/);
      await page.click('#ad-listen');
      await page.click('#ad-next');
      assert.ok(await page.isHidden('.dfoot button:has-text("停止试听")'));
      assert.match(await page.textContent('#ad-scope'), /00:02.5.*00:04.0/);
      await page.click('#ad-range .disclosure-toggle');
      await page.fill('#ad-end', '20');
      assert.ok(await page.isDisabled('#ad-listen'));
      assert.ok(await page.isDisabled('#ad-loop'));
      await page.fill('#ad-end', '30');
      assert.ok(await page.isEnabled('#ad-listen'));
      await page.click('#ad-tab0');
      await page.fill('#ad-pitch', '13');
      assert.ok(await page.isDisabled('#ad-apply'));
      await page.uncheck('#ad-sync');
      assert.ok(await page.isEnabled('#ad-apply'));
      await close();
      await open(0);
      assert.equal(await page.locator('dialog [data-a=dismiss]').count(), 1);
      assert.doesNotMatch(await page.textContent('#ad-metrics'), /→/);
      await shot('adapt');
      const options = page.locator('#ad-options .disclosure-toggle');
      const settle = async () =>
        page.waitForFunction(
          () =>
            !document
              .querySelector('#adapt')
              .getAnimations({ subtree: true })
              .some((a) => a.playState === 'running'),
        );
      await options.press('Enter');
      await page.waitForFunction(() => {
        const panel = document.querySelector('#ad-options-panel');
        return panel.clientHeight > 0 && panel.clientHeight < panel.firstElementChild.scrollHeight;
      });
      await options.press('Space');
      await options.press('Enter');
      await settle();
      assert.ok(
        await page
          .locator('#ad-options-panel')
          .evaluate((panel) => panel.clientHeight >= panel.firstElementChild.scrollHeight - 1),
      );
      await page.press('#ad-exact', 'ArrowRight');
      assert.ok(await page.isChecked('#ad-grid'));
      await page.press('#ad-grid', 'ArrowLeft');
      assert.ok(await page.isChecked('#ad-exact'));
      await page.press('#ad-phrases', 'Space');
      assert.ok(await page.isDisabled('#ad-gap'));
      await page.press('#ad-phrases', 'Space');
      await settle();
      await page.fill('#ad-gap', '13');
      await page.click('#ad-pause [data-step="1"]');
      assert.equal(await page.inputValue('#ad-gap'), '14');
      await page.click('#ad-pause [data-step="-1"]');
      await page.setViewportSize({ width: 1020, height: 1020 });
      await page.locator('.dbody').evaluate((el) => (el.scrollTop = 0));
      await shot('expanded');
      await page.setViewportSize({ width: 1020, height: 714 });
      await options.press('Space');
      assert.equal(await options.getAttribute('aria-expanded'), 'false');
      assert.ok(
        await page.locator('#ad-options-panel').evaluate((panel) => panel.hasAttribute('inert')),
      );
      await settle();
      assert.ok(await page.isHidden('#ad-gap'));
      await options.click();
      assert.equal(await page.inputValue('#ad-gap'), '13');
      await settle();
      await close();
      for (const [i, name] of ['adapt', 'practice', 'analysis', 'health', 'ai'].entries()) {
        if (!i) continue;
        await open(i);
        await shot(name);
        if (i === 2) {
          await page.click('#ad-analyze');
          await page.waitForSelector('#ad-guide');
          await fits();
        }
        await close();
      }
      for (const theme of ['dark', 'light']) {
        await page.evaluate((s) => (document.documentElement.style.colorScheme = s), theme);
        await page.setViewportSize({ width: 360, height: 600 });
        for (let i = 0; i < 5; i++) {
          await open(i);
          assert.equal(
            await page
              .locator('#adapt nav button')
              .evaluateAll(
                (buttons) => new Set(buttons.map((b) => b.getBoundingClientRect().top)).size,
              ),
            1,
          );
          await fits();
          if ((theme === 'dark' && i === 0) || (theme === 'light' && i === 1))
            await shot(theme + '-narrow');
          for (const toggle of await page.locator('#adapt .disclosure-toggle:visible').all()) {
            await toggle.press('Enter');
            assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
            assert.ok(await toggle.evaluate((b) => document.activeElement === b));
          }
          await settle();
          await fits();
          if (i === 0) {
            await page.setViewportSize({ width: 1020, height: 1020 });
            await page.evaluate(() =>
              document.querySelector<HTMLButtonElement>('#ad-diagnostics button').click(),
            );
            await settle();
            await page.locator('.dbody').evaluate((el) => (el.scrollTop = 0));
            await shot(theme + '-wide');
            await page.evaluate(() =>
              document.querySelector<HTMLButtonElement>('#ad-diagnostics button').click(),
            );
            for (const width of [1020, 360]) {
              await page.setViewportSize({ width, height: width === 360 ? 600 : 714 });
              await settle();
              await page.locator('.dbody').evaluate((el) => (el.scrollTop = 310));
              const geometry = () =>
                page.evaluate(() => ({
                  scroll: document.querySelector('.dbody').scrollTop,
                  buttons: ['before', 'hear', 'apply'].map((id) => {
                    const { x, y, width, height } = document
                      .querySelector('#ad-' + id)
                      .getBoundingClientRect();
                    return [x, y, width, height];
                  }),
                }));
              const initial = await geometry();
              assert.ok(initial.scroll > 0);
              const rows = { initial };
              for (const id of ['before', 'hear']) {
                await page.click('#ad-' + id);
                await page.waitForSelector('#ad-' + id + '[aria-pressed=true]');
                rows[id] = await geometry();
                assert.deepEqual(rows[id], initial);
              }
              await shot(theme + '-' + width + '-playing');
              await page.click('#ad-hear');
              assert.ok(await page.isHidden('.dfoot > button'));
              assert.deepEqual(await geometry(), initial);
              await page.click('#ad-before');
              await page.click('.dfoot > button');
              rows['stopped'] = await geometry();
              assert.deepEqual(rows['stopped'], initial);
              await page.evaluate(() => {
                const resume = AudioContext.prototype.resume;
                AudioContext.prototype.resume = async function () {
                  AudioContext.prototype.resume = resume;
                  throw Error('设备不可用');
                };
              });
              await page.click('#ad-before');
              assert.match(await page.innerText('.dfoot output'), /试听失败.*设备不可用/);
              rows['failed'] = await geometry();
              assert.deepEqual(rows['failed'], initial);
              await shot(theme + '-' + width + '-failed');
              if (process.env.RSNOTE_ADAPT_SHOTS) console.log(theme, width, JSON.stringify(rows));
            }
          }
          await close();
        }
      }
      await page.setViewportSize({ width: 360, height: 380 });
      await open(1);
      await page.fill('#ad-refspeed', '1.25');
      await page.click('#ad-listen');
      await page.click('.dfoot button:has-text("停止试听")');
      await page.click('#ad-replace');
      await page.waitForSelector('dialog[open]', { state: 'hidden' });
      assert.ok(await page.evaluate(() => (window as any).state.p.ref.proxy));
      await page.evaluate(() => (window as any).undo());
      assert.ok(!(await page.evaluate(() => (window as any).state.p.ref.proxy)));
      await open(4);
      await page.fill('#ad-answer', 'bad');
      await page.click('#ad-parse');
      assert.match(await page.textContent('.dfoot output'), /JSON/);
      await page.fill('#ad-answer', JSON.stringify({ notes: [{ t: 12, midi: 60 }] }));
      await page.click('#ad-parse');
      await fits();
      assert.ok(await page.isEnabled('#ad-write'));
      await page.click('#ad-next');
      assert.ok(await page.isHidden('#ad-guide'));
      assert.match(await page.inputValue('#ad-prompt'), /"start":25/);
      await close();
      await page.evaluate(() =>
        (window as any).adaptDialog({
          start: 2,
          end: 8,
          label: '人声',
          analysis: { bpm: 125, chords: [], notes: [{ t: 3, midi: 60 }] },
        }),
      );
      assert.match(await page.textContent('#ad-result'), /人声.*\nBPM 100 → 125/);
      assert.match(await page.textContent('#ad-scope'), /00:00.2.*00:00.8/);
      await fits();
      await page.setViewportSize({ width: 900, height: 840 });
      await shot('candidates');
      await page.click('#ad-roll button');
      assert.ok(await page.isDisabled('#ad-write'));
      await page.click('#ad-roll button');
      await page.click('#ad-write');
      assert.equal(await page.evaluate(() => (window as any).state.p.tracks.length), 3);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
