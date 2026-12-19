import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { launchBrowser } from './headless.ts';
import { readFileSync } from 'node:fs';
import { blank, track, clip, note } from '../domain/score.js';
import { selectIcons } from './select-icons.ts';

test(
  '公共控件 · 设置、选段、分组和动态展开',
  { skip: !process.env.RSNOTE_TEST_CHROME },
  async () => {
    const bundle = await build({
      stdin: {
        contents: `
 import {settings} from './ui/preferences.js';
 import {groupDialog,trackRows,toggleGroup} from './ui/groups.js';
 import {selectRange} from './ui/selection.js';
 import {state} from './ui/session.js';
 import {disclosure,bindDisclosures,setExpanded} from './ui/disclosure.ts';
 import {modal} from './ui/dom.js';
 Object.assign(window,{settings,groupDialog,trackRows,toggleGroup,selectRange,state,disclosure,bindDisclosures,setExpanded,modal});
 `,
        resolveDir: process.cwd(),
      },
      bundle: true,
      write: false,
      plugins: [
        {
          name: 'isolated',
          setup(builder) {
            builder.onLoad({ filter: /[\\/](workspace|audio|history|projects)\.js$/ }, () => ({
              contents: `
 export const save=()=>{}, draftEnabled=()=>true,setAutoDraft=()=>{},preview=()=>{},render=()=>{},chooseTrack=()=>{},update=()=>{},snap=()=>{};
 `,
            }));
          },
        },
      ],
    });
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({
        viewport: { width: 680, height: 790 },
        reducedMotion: 'reduce',
      });
      page.setDefaultTimeout(3500);
      await page.route('https://localhost/**', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><dialog></dialog><button hidden id="settings"></button>',
        }),
      );
      await page.goto('https://localhost/');
      for (const file of ['ui', 'studio', 'controls', 'choices', 'window', 'preferences'])
        await page.addStyleTag({ content: readFileSync('ui/' + file + '.css', 'utf8') });
      await page.addStyleTag({ content: selectIcons });
      await page.evaluate(() => {
        (window as any).desktop = {
          theme() {},
          onUpdate() {},
          platform: 'win32',
          preferences: async () => ({
            directory: '合成工程',
            auto: false,
            update: { current: 'test', phase: 'idle' },
          }),
        };
      });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const p = blank();
      p.tracks[0].name = '主旋律';
      p.tracks[0].clips = [clip(0, 20, [note(0, 0, 6)])];
      p.tracks.push(
        { ...track('伴奏', 2), clips: [clip(0, 20, [note(4, 2, 9)])] },
        track('空白轨', 1),
      );
      await page.evaluate((p) => {
        const w = window as any;
        Object.assign(w.state, { p, range: [0, 10] });
        w.settings();
      }, p);
      const shot = async (name: string) => {
        if (process.env.RSNOTE_ADAPT_SHOTS)
          await page.screenshot({ path: process.env.RSNOTE_ADAPT_SHOTS + '/' + name + '.png' });
      };
      const fits = async () =>
        assert.ok(await page.locator('.dbody').evaluate((e) => e.scrollWidth <= e.clientWidth));
      const draft = page.locator('#pref-draft');
      assert.match(await page.ariaSnapshot(), /switch "自动备份未保存的修改（推荐开启）" \[checked\]/);
      await draft.press('Space');
      assert.ok(!(await draft.isChecked()));
      assert.equal(
        await draft.evaluate((e) => getComputedStyle(e, '::before').transitionDuration),
        '0s',
      );
      await shot('settings');
      await page.click('[data-look=light]');
      await page.setViewportSize({ width: 360, height: 620 });
      await fits();
      await shot('settings-light');
      await page.keyboard.press('Escape');
      await page.evaluate(() => (window as any).selectRange());
      await page.check('[data-range-track="0"]');
      assert.ok(await page.isDisabled('[data-range-track="2"]'));
      assert.equal(
        await page.locator('[data-range-track="2"]').evaluate((e) => getComputedStyle(e).opacity),
        '0',
      );
      await page.press('[data-range-track="0"]', 'Tab');
      assert.match(await page.ariaSnapshot(), /checkbox "主旋律.*\[checked\]/);
      await fits();
      await shot('range-light');
      await page.click('#range-kind');
      await page.waitForSelector('#range-kind:open');
      const options = page.locator('#range-kind option');
      const first = await options.first().boundingBox();
      const second = await options.nth(1).boundingBox();
      assert.equal(second.y - (first.y + first.height), 4);
      assert.ok(first.height >= 31 && second.height >= 31);
      await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2);
      await page.waitForSelector('#range-kind option:checked + option:hover');
      await shot('range-picker-light');
      await page.mouse.click(second.x + second.width / 2, second.y + second.height / 2);
      assert.equal(await page.inputValue('#range-kind'), 'clips');
      await page.keyboard.press('Escape');
      await page.evaluate(() => {
        document.documentElement.dataset.theme = 'dark';
        (window as any).groupDialog();
      });
      await page.check('.members input[value="1"]');
      await page.press('.members input[value="0"]', 'Space');
      assert.equal(await page.locator('.members input:checked').count(), 1);
      await shot('members');
      assert.deepEqual(
        await page.evaluate(() => {
          const w = window as any;
          w.state.p.tracks[1].group = '合成分组';
          const draw = () => {
            const list = document.createElement('div');
            list.innerHTML = w.trackRows(
              (head: string) => head,
              () => '<div class="member"></div>',
            );
            return [
              list.querySelector('button').ariaExpanded,
              list.querySelectorAll('.member').length,
            ];
          };
          const before = draw();
          w.toggleGroup(1);
          return [before, draw()];
        }),
        [
          ['true', 3],
          ['false', 2],
        ],
      );
      await page.evaluate(() => {
        const w = window as any;
        w.modal(
          '动态高度',
          w.disclosure(
            'sample',
            '设置',
            '<input aria-label="名称"><label class="choice-row"><input type="checkbox">部分选中</label>',
          ),
        );
        const group = document.querySelector('#sample');
        w.bindDisclosures(group);
        group.querySelector<HTMLInputElement>('input[type=checkbox]').indeterminate = true;
      });
      await page.press('.disclosure-toggle', 'Space');
      assert.match(await page.ariaSnapshot(), /checkbox "部分选中" \[checked=mixed\]/);
      await page.evaluate(() => {
        const group = document.querySelector('#sample');
        const body = group.querySelector('.disclosure-body');
        body.append('动态内容'.repeat(90));
      });
      assert.ok(
        await page
          .locator('.control-fold')
          .evaluate((e) => e.clientHeight >= e.querySelector('.disclosure-body').clientHeight),
      );
      await page.evaluate(() => {
        const group = document.querySelector('#sample');
        group.querySelector('input').focus();
        (window as any).setExpanded(group, false);
      });
      assert.ok(
        await page.locator('.disclosure-toggle').evaluate((el) => document.activeElement === el),
      );
      assert.ok(await page.isHidden('.control-fold'));
    } finally {
      await browser.close();
    }
  },
);
