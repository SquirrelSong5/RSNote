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
  '变速和移调、音乐体检 · 前后试听、应用与定位',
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
       export const render=()=>{}, head=render, autosave=render, viewWidth=()=>800,
       renderViewport=render, chooseTrack=(r)=>window.state.focus=r, revealTrack=render, prepareMedia=render, D={};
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
          body: '<div id="lower"></div><dialog></dialog><div id="toast" popover="manual"></div>',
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
          tool === 'fit' ? '变速和移调' : '音乐体检',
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
      await page.fill('#ad-speed', '0.4');
      assert.ok(await page.isDisabled('#ad-apply'));
      await page.fill('#ad-speed', '1.25');
      for (const button of ['before', 'hear']) {
        await page.click('#ad-' + button);
        await page.waitForSelector('#ad-' + button + '[aria-pressed=true]');
        await page.click('#ad-' + button);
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
      assert.match(
        await page.textContent('#ad-issue0'),
        /力度为 0，不会响.*伴奏 <远>.*0:01/s,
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
      await shot('adapt');
      await close();
      for (const theme of ['dark', 'light']) {
        await page.evaluate((s) => (document.documentElement.style.colorScheme = s), theme);
        await page.setViewportSize({ width: 360, height: 600 });
        for (const tool of ['fit', 'health'] as const) {
          await page.setViewportSize({ width: 360, height: 600 });
          await open(tool);
          await fits();
          await shot(theme + '-' + tool + '-narrow');
          if (tool === 'fit') {
            for (const width of [1020, 360]) {
              await page.setViewportSize({ width, height: width === 360 ? 600 : 714 });
              const geometry = () =>
                page.evaluate(() => ({
                  buttons: ['before', 'hear', 'apply'].map((id) => {
                    const { x, y, width, height } = document
                      .querySelector('#ad-' + id)
                      .getBoundingClientRect();
                    return [x, y, width, height];
                  }),
                }));
              // 改一下数值会清掉上一次的出错提示。
              await page.locator('#ad-speed').dispatchEvent('input');
              const initial = await geometry();
              const rows = { initial };
              for (const id of ['before', 'hear']) {
                await page.click('#ad-' + id);
                await page.waitForSelector('#ad-' + id + '[aria-pressed=true]');
                rows[id] = await geometry();
                assert.deepEqual(rows[id], initial);
              }
              await shot(theme + '-' + width + '-playing');
              await page.click('#ad-hear');
              assert.deepEqual(await geometry(), initial);
              await page.click('#ad-before');
              await page.waitForSelector('#ad-before[aria-pressed=true]');
              await page.click('#ad-before');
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
              // 出错时多一行字，弹窗会变高，按钮的左右位置和大小不变。
              const sizes = (g: typeof initial) => g.buttons.map(([x, , w, h]) => [x, w, h]);
              assert.deepEqual(sizes(rows['failed']), sizes(initial));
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
        /同一瞬间敲了 9 下.*轨道9.*0:00/s,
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
