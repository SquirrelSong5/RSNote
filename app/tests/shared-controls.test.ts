import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { launchBrowser } from './headless.ts';
import { blank } from '../domain/score.js';

test('公共按钮、键盘菜单与创作工具下拉', { skip: !process.env.RSNOTE_TEST_CHROME }, async () => {
  const bundle = await build({
    stdin: {
      contents: `
        import { btn, ic, pop, tool } from './ui/dom.js';
        import { state } from './ui/session.js';
        import { stemsDialog } from './ui/stems.ts';
        import { cueRows, bindCues } from './ui/cues.ts';
        import { communityDialog } from './ui/community.ts';
        Object.assign(window, {state, stemsDialog, cueRows, bindCues, communityDialog});
        const row = document.querySelector('.btn-row');
        row.innerHTML = tool('add', '添加音轨', {icon:'plus'}) +
          tool('mark', '', {icon:'flag', hint:'标记', pressed:true}) +
          btn('mute', 'M', '静音', 'ms', false, false);
        row.querySelector('button').onclick = () => pop(10, 50, [
          ['one', '第一项'], null, ['two', '禁用', '', true], ['three', '第三项']
        ]);
      `,
      resolveDir: process.cwd(),
    },
    write: false,
    bundle: true,
    plugins: [
      {
        name: 'isolated-dialogs',
        setup(builder) {
          builder.onLoad(
            { filter: /[\\/](history|projects|audio|showcase|media)\.js$|[\\/]ui[\\/]adapt\.ts$/ },
            () => ({
              contents: `
            export const pause=()=>{}, preview=pause, replaceBank=pause, output=pause,
              audition=pause, stopShowcase=pause, enter=pause, adaptDialog=pause,
              ctx={}, cueBuffer=()=>new Promise(()=>{}), audioRef={duration:30,sampleRate:44100},
              update=(_,fn)=>fn(), curr=()=>({i:0}), D={blocks:Array(64).fill(['',''])};
          `,
            }),
          );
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
        body: '<div class="btn-row"></div><div id="popup" hidden></div><dialog></dialog><div id="toast" popover="manual" hidden></div>',
      }),
    );
    await page.goto('https://localhost/');
    for (const file of ['ui', 'choices', 'stems', 'cues', 'community'])
      await page.addStyleTag({ content: readFileSync('ui/' + file + '.css', 'utf8') });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.evaluate((p) => {
      const w = window as any;
      w.state.p = p;
      w.desktop = {
        community: async () => ({ items: [] }),
      };
    }, blank());
    await page.hover('[data-a=add]');
    assert.deepEqual(
      await page.evaluate(() => {
        const b = document.querySelector('.tool-btn');
        const s = getComputedStyle(b);
        const icon = document.querySelector('.icon-btn').getBoundingClientRect();
        return [
          s.paddingLeft,
          s.paddingRight,
          s.gap,
          b.getBoundingClientRect().height,
          icon.width,
          icon.height,
        ];
      }),
      ['8px', '8px', '5px', 31, 31, 31],
    );
    assert.equal(await page.getAttribute('[data-a=mark]', 'aria-label'), '标记');
    assert.equal(await page.getAttribute('.ms', 'aria-label'), '静音');
    await page.evaluate(() => {
      const row = document.querySelector<HTMLElement>('.btn-row');
      row.style.cssText = '--tool-pad:6px;--tool-gap:4px;--icon-width:25px';
    });
    const spacing = () =>
      page.evaluate(() => {
        const b = document.querySelector('.tool-btn');
        const text = document.createRange();
        text.selectNodeContents(b.lastChild);
        const label = text.getBoundingClientRect();
        const icon = b.querySelector('svg').getBoundingClientRect();
        const rect = b.getBoundingClientRect();
        return [
          icon.left - rect.left,
          label.left - icon.right,
          rect.right - label.right,
          document.querySelector('.icon-btn').getBoundingClientRect().width,
        ].map(Math.round);
      });
    assert.deepEqual(await spacing(), [6, 4, 6, 25]);
    await page.mouse.move(500, 300);
    assert.deepEqual(await spacing(), [6, 4, 6, 25]);
    await page.click('[data-a=add]');
    await page.keyboard.press('ArrowDown');
    assert.ok(await page.isVisible('[data-a=three]:focus'));
    await page.keyboard.press('Escape');
    assert.ok(await page.isVisible('[data-a=add]:focus'));

    await page.evaluate(() => {
      const w = window as any;
      w.state.p.ref = { name: '测试' };
      w.stemsDialog();
    });
    await page.focus('[data-stem=bass]');
    await page.keyboard.press('Space');
    assert.deepEqual(await page.locator('#stems [aria-pressed=true]').allTextContents(), [
      '低音',
    ]);
    await page.hover('[data-stem=melody]');
    for (const theme of ['light', 'dark']) {
      const [active, hovered] = await page.evaluate((theme) => {
        document.documentElement.style.colorScheme = theme;
        return ['bass', 'melody'].map(
          (key) =>
            getComputedStyle(document.querySelector('[data-stem=' + key + ']')).backgroundColor,
        );
      }, theme);
      assert.notEqual(active, hovered);
    }
    await page.keyboard.press('Escape');

    await page.evaluate(() => delete (window as any).state.p.ref);
    await page.evaluate(() => {
      const w = window as any;
      w.state.p.cues = [
        { kind: 'effect', name: '<测试>'.repeat(40), duration: 1, t: 2, volume: 1, ogg: 'T2dnUw==', sha256: '0'.repeat(64) },
      ];
      const box = document.createElement('div');
      box.id = 'cues';
      document.body.append(box);
      box.innerHTML = w.cueRows('', (t: number) => t, '');
      w.bindCues(box);
    });
    // 点片段开一个小弹层，里面只有音量、类型和删除。
    await page.focus('.cue-clip');
    await page.keyboard.press('Enter');
    assert.ok(await page.isVisible('.cue-editor input:focus'));
    assert.deepEqual(await page.locator('.cue-editor [aria-pressed=true]').allTextContents(), ['音效']);
    assert.ok(await page.locator('.cue-editor').evaluate((el) => el.scrollWidth <= el.clientWidth));
    await page.locator('.cue-editor input').fill('40');
    assert.equal(await page.evaluate(() => (window as any).state.p.cues[0].volume), 0.4);
    await page.waitForSelector('.cue-editor', { state: 'detached' });
    await page.focus('.cue-clip');
    await page.keyboard.press('Enter');
    await page.click('.cue-editor [data-kind=vocal]');
    assert.equal(await page.evaluate(() => (window as any).state.p.cues[0].kind), 'vocal');
    await page.focus('.cue-clip');
    await page.keyboard.press('Enter');
    await page.click('.cue-editor [data-remove]');
    assert.equal(await page.evaluate(() => (window as any).state.p.cues?.length ?? 0), 0);
    await page.keyboard.press('Escape');

    await page.evaluate(() => (window as any).communityDialog());
    await page.click('[data-work=new]');
    assert.ok(await page.isVisible('.community [name=title]:focus'));
    await page.click('[data-work=back]');
    assert.ok(await page.isVisible('[data-work=new]'));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

// Use the shipped cascade, including the workspace overrides loaded after ui.css.
test('深浅主题的按钮、列表、输入和弹层共用圆角，悬停与选择不改变形状',
  { skip: !process.env.RSNOTE_TEST_CHROME }, async () => {
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage();
      await page.setContent(`
        <div id="studio"><div id="transport"><div class="switch views"><button class="on">写音</button></div></div></div>
        <div id="popup"><button>打开</button></div>
        <dialog open>
          <input type="search"><input type="number"><textarea></textarea><select><option>自动</option></select>
          <div class="choices"><button>版本</button></div>
          <div id="brush-menu"><div class="brush-option"><button class="tone">竖琴</button></div></div>
          <div class="segmented"><button aria-pressed="true">原版</button></div>
          <div class="disclosure"><button class="disclosure-toggle">明细</button></div>
          <div id="eng-list"><button>材料</button></div>
          <div id="adapt"><button class="health-row">定位</button></div>
          <input type="checkbox">
        </dialog>
        <div id="onboarding-panel"><div class="guide-directory"><button>练习</button></div></div>
      `);
      for (const [, file] of readFileSync('ui/index.html', 'utf8').matchAll(/href="([\w-]+\.css)"/g))
        await page.addStyleTag({ content: readFileSync('ui/' + file, 'utf8') });
      const check = async () => {
        const mismatch = await page.evaluate(() => {
          const bad: string[] = [];
          const verify = (selector: string, expected: string, pseudo?: string) => {
            for (const element of document.querySelectorAll(selector)) {
              const radius = getComputedStyle(element, pseudo).borderRadius;
              if (radius !== expected) bad.push(element.outerHTML.slice(0, 60) + ' ' + radius);
            }
          };
          verify('button, input:not([type=checkbox]), textarea, select, option, .brush-option, .disclosure', '4px');
          verify('dialog, #popup, .segmented, .switch, #onboarding-panel', '8px');
          verify('select', '8px', '::picker(select)');
          verify('input[type=checkbox]', '12px');
          verify('input[type=checkbox]', '50%', '::before');
          return bad;
        });
        assert.deepEqual(mismatch, []);
      };
      for (const theme of ['light', 'dark']) {
        await page.evaluate(t => document.documentElement.dataset.theme = t, theme);
        await check();
        await page.locator('.tone').hover();
        await page.locator('.tone').focus();
        await page.locator('.tone').evaluate(el => el.classList.add('on'));
        await check();
        await page.locator('.tone').evaluate(el => el.classList.remove('on'));
        await page.mouse.move(0, 0);
      }
    } finally {
      await browser.close();
    }
  });
