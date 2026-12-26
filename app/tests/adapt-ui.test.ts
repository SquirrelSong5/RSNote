import test from 'node:test';
import { selectIcons } from './select-icons.ts';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { launchBrowser } from './headless.ts';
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
       export const render=()=>{}, head=render, autosave=render, renderViewport=render, viewWidth=()=>800,
       chooseTrack=(r)=>window.state.focus=r, revealTrack=render, prepareMedia=render, D={};
     `,
            }));
          },
        },
      ],
    });
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({ viewport: { width: 1020, height: 714 } });
      page.setDefaultTimeout(4000);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('https://localhost/**', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<dialog></dialog><div id="toast"></div><div id="lower"></div>',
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
      const open = async (tool: 'fit' | 'health') => {
        await page.evaluate((name) => (window as any).adaptDialog(name), tool);
        assert.equal(
          await page.textContent('#dialog-title'),
          tool === 'fit' ? '整曲变速与移调' : '音乐体检',
        );
        assert.equal(await page.locator('#adapt nav').count(), 0);
        assert.equal(await page.locator('#ad-apply').count(), Number(tool === 'fit'));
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
      await open('fit');
      assert.match(await page.textContent('#ad-scope'), /全曲.*3 个音/);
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
      await page.evaluate(async () => {
        const w = window as any;
        await w.undo(true);
        if (w.state.p.bpm !== 125) throw Error('重做失败');
        await w.undo();
        w.state.p.tracks[1].mute = true;
        w.state.range = [0, 1];
        w.state.selected = [w.state.p.tracks[0].clips[0].ns[0].id];
      });
      await open('health');
      await shot('health');
      assert.match(await page.textContent('#ad-scope'), /检查了全曲 2 条音轨/);
      assert.match(
        await page.textContent('#ad-issue0'),
        /伴奏 <远>.*0:01.*静音.*力度为 0，不会响/s,
      );
      await page.click('#ad-issue0');
      assert.deepEqual(
        await page.evaluate(() => {
          const { focus, cursor, folded } = (window as any).state;
          return [focus, cursor, folded.size];
        }),
        [1, 19, 0],
      );
      assert.ok(
        await page.evaluate(() => {
          const { state } = window as any;
          return (
            state.selected[0] === state.p.tracks[1].clips[0].ns[0].id && !state.historyList.length
          );
        }),
      );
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
      await open('fit');
      await page.fill('#ad-pitch', '13');
      assert.ok(await page.isDisabled('#ad-apply'));
      await page.uncheck('#ad-sync');
      assert.ok(await page.isEnabled('#ad-apply'));
      await close();
      await open('fit');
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
      assert.ok(await page.isChecked('#ad-preserve'));
      await page.press('#ad-preserve','Space');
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
      for (const theme of ['dark', 'light']) {
        await page.evaluate((s) => (document.documentElement.style.colorScheme = s), theme);
        await page.setViewportSize({ width: 360, height: 600 });
        for (const tool of ['fit', 'health'] as const) {
          await page.setViewportSize({ width: 360, height: 600 });
          await open(tool);
          await fits();
          await shot(theme + '-' + tool + '-narrow');
          for (const toggle of await page.locator('#adapt .disclosure-toggle:visible').all()) {
            await toggle.press('Enter');
            assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
            assert.ok(await toggle.evaluate((b) => document.activeElement === b));
          }
          await settle();
          await fits();
          if (tool === 'fit') {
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
      await page.evaluate(() => {
        const { state } = window as any;
        for (const tr of state.p.tracks) for (const c of tr.clips) for (const n of c.ns) n.a = 1;
      });
      await open('health');
      assert.match(await page.textContent('#adapt'), /没发现问题/);
      await shot('healthy');
      await close();
      await page.evaluate(() => {
        const { state } = window as any;
        const base = state.p.tracks[0];
        state.p.tracks = Array.from({ length: 9 }, (_, i) => ({
          ...base,
          name: '轨道' + (i + 1),
          clips: [{ ...base.clips[0], id: 'c' + i, ns: [{ ...base.clips[0].ns[0], id: 'n' + i }] }],
        }));
        state.range = [15, 20];
      });
      await open('health');
      await fits();
      assert.match(
        await page.textContent('#ad-issue0'),
        /轨道9.*0:00.*建议听一下.*同一瞬间敲了 9 下/s,
      );
      await shot('cross-track');
      await page.click('#ad-issue0');
      assert.deepEqual(
        await page.evaluate(() => {
          const { focus, selected, cursor } = (window as any).state;
          return [focus, selected, cursor];
        }),
        [8, ['n8'], 0],
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
