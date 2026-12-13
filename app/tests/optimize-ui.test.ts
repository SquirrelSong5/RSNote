import test from 'node:test';
import { selectIcons } from './select-icons.ts';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { blank, clip, note, track, uid } from '../domain/score.js';

// Exercise real dialog, Web Audio scheduling and history without starting the desktop shell.
test(
  '预算对话框 · A/B、重新比较、应用、撤销',
  { skip: !process.env.RSNOTE_TEST_CHROME },
  async () => {
    const bundle = await build({
      stdin: {
        contents: `
    import { optimizeDialog } from './ui/optimize.ts';
    import { state } from './ui/session.js';
    import { undo } from './ui/history.js';
    Object.assign(window,{optimizeDialog,state,undo});
   `,
        resolveDir: process.cwd(),
      },
      write: false,
      bundle: true,
      plugins: [
        {
          name: 'shell',
          setup(builder) {
            builder.onLoad({ filter: /[\\/]engineering\.ts$/ }, () => ({
              contents: `export function engineering(){
                  const {buildWidth,buildRouting,buildLayout,buildSupport} = window.state.p;
                  window.entered = [buildWidth,buildRouting,buildLayout,buildSupport];
                }`,
            }));
            builder.onLoad({ filter: /[\\/](workspace|media|projects|timeline)\.js$/ }, () => ({
              contents: `
       export const render=()=>{}, head=render, autosave=render, viewWidth=render,
       revealTrack=render, prepareMedia=render, D={};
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
      for (const file of ['ui', 'controls', 'choices', 'optimize'])
        await page.addStyleTag({ content: readFileSync('ui/' + file + '.css', 'utf8') });
      await page.addStyleTag({ content: selectIcons });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const p = { ...blank(), revision: uid(), buildWidth: 38 };
      p.tracks[0].clips = [clip(0, 10, [note(0, 1, 5)])];
      const tr = track('伴奏', 2);
      tr.clips = [clip(0, 10, [note(0, 2, 6), note(1, 2, 7), note(2, 2, 8, 0)])];
      p.tracks.push(tr);
      const silent = track('静音', 3);
      silent.mute = true;
      silent.clips = [clip(0, 10, [note(0, 3, 4)])];
      p.tracks.push(silent);
      await page.evaluate((project) => {
        const w = window as any;
        w.state.p = project;
        w.hits = 0;
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function (...args) {
          w.hits++;
          return start.apply(this, args);
        };
        w.optimizeDialog();
      }, p);
      assert.equal(await page.inputValue('#op-width'), '38');
      assert.ok(await page.isHidden('#op-width'));
      assert.match(await page.textContent('#op-settings'), /按音轨.*折返.*38.*石头/);
      assert.match(
        await page.textContent('#op-estimate'),
        /已选 · 完整.*音符盒 3.*中继器.*红石粉/s,
      );
      assert.match(await page.textContent('#op-scope'), /第 3 轨.*零力度 1 音/);
      assert.equal(await page.isDisabled('#op-apply'), false);
      assert.match(await page.textContent('#op-cost'), /不删音/);
      assert.equal(await page.locator('thead th').count(), 7);
      assert.equal(await page.locator('dialog [data-a="dismiss"]').count(), 1);
      await page.click('tr:has(input[value="simple"]) td:nth-child(2)');
      await page.keyboard.press('ArrowDown');
      assert.ok(await page.isChecked('input[value="minimal"]'));
      assert.equal(await page.textContent('tr:has(input[value="full"]) label span'), '推荐');
      assert.match(await page.textContent('#op-cost'), /删 2 音/);
      assert.match(await page.textContent('#op-estimate'), /已选 · 极简.*音符盒 1/s);
      await page.click('#optimize .disclosure-toggle');
      await page.selectOption('#op-routing', 'group');
      assert.ok(await page.isDisabled('#op-apply'));
      assert.equal(await page.textContent('#op-estimate'), '');
      await page.click('#op-restore');
      assert.equal(await page.inputValue('#op-routing'), 'track');
      await page.selectOption('#op-routing', 'instrument');
      await page.selectOption('#op-layout', 'straight');
      await page.selectOption('#op-support', 'bricks');
      await page.fill('#op-width', '27');
      await page.click('#op-run');
      assert.match(await page.textContent('#op-estimate'), /红砖块 [1-9]/);
      await page.check('#op-build');
      await page.click('#op-apply');
      await page.waitForFunction(() => (window as any).entered);
      assert.deepEqual(await page.evaluate(() => (window as any).entered), [
        27,
        'instrument',
        'straight',
        'bricks',
      ]);
      assert.deepEqual(await page.evaluate(() => (window as any).state.p.tracks), p.tracks);
      await page.evaluate(async () => {
        await (window as any).undo();
        (window as any).optimizeDialog();
      });
      assert.equal(await page.inputValue('#op-width'), '38');
      assert.match(await page.textContent('#op-settings'), /按音轨.*折返.*38.*石头/);
      const before = await page.locator('#op-run').boundingBox();
      await page.fill('#op-blocks', '0');
      assert.deepEqual(await page.locator('#op-run').boundingBox(), before);
      await page.click('#op-run');
      assert.ok(await page.isDisabled('#op-apply'));
      await page.fill('#op-blocks', '1');
      await page.click('#op-run');
      for (const side of ['a', 'b']) {
        await page.click('#op-' + side);
        await page.waitForFunction(
          (s) => document.querySelector('output').textContent.includes(s),
          side.toUpperCase(),
        );
        await page.click('#op-stop');
        assert.ok(await page.isDisabled('#op-stop'));
        assert.equal(await page.textContent('output'), '');
      }
      assert.equal(await page.evaluate(() => (window as any).hits), 4);
      await page.click('#op-apply');
      assert.equal(
        await page.evaluate(() => (window as any).state.p.tracks[1].clips[0].ns.length),
        1,
      );
      await page.evaluate(() => (window as any).undo());
      assert.deepEqual(await page.evaluate(() => (window as any).state.p.tracks), p.tracks);
      // A narrow width falls back in every plan. A distant accompaniment
      // triggers a separate distance warning only in the plans retaining it.
      await page.evaluate(
        (late) => {
          const w = window as any;
          w.state.p.tracks[1].clips.push(late);
          w.optimizeDialog();
        },
        clip(120, 135, [{ ...note(120, 2, 4), tail: { kind: 'repeat', ticks: 6, step: 2 } }]),
      );
      await page.click('#optimize .disclosure-toggle');
      await page.fill('#op-width', '8');
      await page.click('#op-run');
      assert.match(await page.textContent('#op-warnings'), /直线/);
      const warning = await page
        .locator('#op-warnings div')
        .filter({ hasText: '模拟距离' })
        .innerText();
      assert.match(warning, /完整/);
      assert.doesNotMatch(warning, /极简/);
      await page.check('input[value="balanced"]');
      assert.equal(await page.textContent('#op-cost'), '不删音，取消 1 处延音');
      for (const scheme of ['light', 'dark']) {
        const ratios = await page.evaluate((theme) => {
          document.documentElement.style.colorScheme = theme;
          const ctx = document.createElement('canvas').getContext('2d');
          const light = (colors: string[]) => {
            for (const color of colors) {
              ctx.fillStyle = color;
              ctx.fillRect(0, 0, 1, 1);
            }
            return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)).reduce(
              (sum, byte, i) => {
                const x = byte / 255;
                return (
                  sum +
                  [0.2126, 0.7152, 0.0722][i] *
                    (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
                );
              },
              0,
            );
          };
          return Array.from(document.querySelectorAll('.op-cost'), (el) => {
            const style = getComputedStyle(el);
            if (style.opacity !== '1') return 0;
            const bg = [
              getComputedStyle(el.closest('dialog')).backgroundColor,
              getComputedStyle(el.closest('tr')).backgroundColor,
            ];
            const a = light(bg),
              b = light([...bg, style.color]);
            return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          });
        }, scheme);
        assert.equal(ratios.length, 4);
        assert.ok(Math.min(...ratios) >= 4.5, scheme + ' ' + ratios.join(', '));
      }
      await page.keyboard.press('Escape');
      const score = { ...blank(), revision: uid() };
      score.tracks[0].clips = [
        clip(
          0,
          1400,
          Array.from({ length: 194 }, (_, i) => note(i * 7, 1, i % 25)),
        ),
      ];
      const backing = track('伴奏', 2);
      backing.clips = [
        clip(
          0,
          1400,
          Array.from({ length: 1363 }, (_, i) => note(i, 2, i % 25)),
        ),
      ];
      score.tracks.push(backing);
      await page.evaluate((project) => {
        const w = window as any;
        document.querySelector<HTMLElement>('#toast').hidden = true;
        w.state.p = project;
        w.state.focus = 0;
        w.optimizeDialog();
      }, score);
      const capture = async (name: string) => {
        if (process.env.RSNOTE_BUDGET_SHOTS)
          await page.screenshot({ path: process.env.RSNOTE_BUDGET_SHOTS + '/' + name + '.png' });
        assert.ok(
          await page.evaluate(() =>
            ['dialog', '.dbody', '#optimize'].every((sel) => {
              const el = document.querySelector(sel);
              return el.scrollWidth <= el.clientWidth;
            }),
          ),
          name,
        );
      };
      assert.match(await page.innerText('#op-equal'), /均衡、简化/);
      await page.setViewportSize({ width: 1060, height: 770 });
      await capture('dark');
      await page.check('input[value="minimal"]');
      assert.match(await page.textContent('#op-cost'), /1363/);
      await page.evaluate(() => (document.documentElement.style.colorScheme = 'light'));
      await capture('light');
      await page.evaluate(() =>
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async (data: string) => {
              (window as any).copied = JSON.parse(data);
            },
          },
        }),
      );
      await page.click('#op-copy');
      assert.equal(await page.evaluate(() => (window as any).copied.selected), 'minimal');

      await page.check('input[value="balanced"]');
      await page.click('#op-structure button');
      await capture('expanded');
      await page.setViewportSize({ width: 960, height: 650 });
      await capture('small');
      await page.click('#op-recommend');
      assert.match(await page.innerText('#op-settings'), /128 格/);
      await page.setViewportSize({ width: 420, height: 610 });
      await page.click('#op-structure button');
      await page.evaluate(() => {
        document.querySelector('#op-track option[value="2"]').textContent = '超长音轨'.repeat(40);
      });
      await page.selectOption('#op-track', '2');
      await page.fill('#op-blocks', '9999999');
      await page.click('#op-run');
      await capture('narrow');
      assert.ok(
        await page
          .locator('#op-track selectedcontent')
          .evaluate((el) => el.scrollWidth > el.clientWidth),
      );
      await page.fill('#op-blocks', '0');
      await page.click('#op-run');
      assert.ok(await page.isDisabled('#op-apply'));
      assert.match(await page.textContent('#op-result'), /1363/);
      await capture('over');
      await page.locator('#op-b').scrollIntoViewIfNeeded();
      assert.ok(
        await page
          .locator('#op-apply')
          .evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight),
      );
      await page.keyboard.press('Escape');
      await page.evaluate(() => {
        const w = window as any;
        for (const track of w.state.p.tracks) track.clips = [];
        w.optimizeDialog();
      });
      assert.ok(await page.isDisabled('#op-apply'));
      assert.match(await page.textContent('#op-estimate'), /未生成电路/);
      await capture('empty');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
