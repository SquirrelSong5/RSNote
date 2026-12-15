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
        import { samplesDialog } from './ui/samples.ts';
        import { stemsDialog } from './ui/stems.ts';
        import { stageDialog } from './ui/stage.ts';
        import { cuesDialog } from './ui/cues.ts';
        import { communityDialog } from './ui/community.ts';
        Object.assign(window, {state, samplesDialog, stemsDialog, stageDialog, cuesDialog, communityDialog});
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
              ctx={}, cueBuffer=pause, audioRef={duration:30,sampleRate:44100},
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
        body: '<div class="btn-row"></div><div id="popup" hidden></div><dialog></dialog>',
      }),
    );
    await page.goto('https://localhost/');
    for (const file of ['ui', 'choices', 'samples', 'stems', 'stage', 'cues', 'community'])
      await page.addStyleTag({ content: readFileSync('ui/' + file + '.css', 'utf8') });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.evaluate((p) => {
      const w = window as any;
      w.state.p = p;
      w.desktop = {
        community: async () => ({ items: [] }),
        sample: async (operation, payload) => {
          if (operation === 'status') return {};
          w.sampleOperation = operation;
          w.request = payload;
          throw Error('test');
        },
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

    await page.evaluate(() => (window as any).samplesDialog());
    assert.ok(await page.isDisabled('[data-op=install]'));
    await page.click('[data-op=choose][data-index="1"]');
    assert.ok(await page.isVisible('[data-index="1"][aria-pressed=true]:focus'));
    await page.click('#sample-public');
    await page.waitForSelector('#sample-public:open');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => (window as any).request), undefined);
    await page.click('[data-op=download]');
    assert.equal(await page.evaluate(() => (window as any).sampleOperation), 'instrument');
    assert.equal(
      await page.evaluate(() => (window as any).request.key),
      await page.inputValue('#sample-public'),
    );
    await page.keyboard.press('Escape');

    await page.evaluate(() => {
      const w = window as any;
      w.state.p.ref = { name: '测试' };
      w.stemsDialog();
    });
    await page.focus('[data-stem=bass]');
    await page.keyboard.press('Space');
    assert.deepEqual(await page.locator('#stems [aria-pressed=true]').allTextContents(), [
      '低频 · 贝斯',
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

    await page.evaluate(() => {
      const w = window as any;
      delete w.state.p.ref;
      w.stageDialog();
    });
    await page.click('[data-cmd=add]');
    assert.equal(await page.inputValue('.stage-list'), '0');
    await page.click('.stage-list');
    await page.waitForSelector('.stage-list:open');
    assert.deepEqual(
      await page.evaluate(() => {
        const select = document.querySelector('.stage-list');
        const picker = getComputedStyle(select, '::picker(select)');
        return [
          getComputedStyle(select).appearance,
          picker.appearance,
          picker.backgroundColor ===
            getComputedStyle(document.querySelector('#popup')).backgroundColor,
        ];
      }),
      ['base-select', 'base-select', true],
    );
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Escape');
    assert.equal(await page.inputValue('.stage-list'), '0');
    await page.keyboard.press('Space');
    await page.waitForSelector('.stage-list:open');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    assert.ok(await page.isDisabled('[data-cmd=remove]'));
    await page.keyboard.press('Tab');
    assert.ok(await page.isVisible('.stage-cell:focus'));
    await page.keyboard.press('Escape');

    await page.evaluate(() => {
      const w = window as any;
      w.state.p.cues = [
        { kind: 'effect', name: '<测试>'.repeat(40), duration: 1, t: 2, volume: 1 },
      ];
      w.cuesDialog();
    });
    assert.equal(await page.inputValue('#cue-list'), '1');
    await page.selectOption('#cue-list', '0');
    assert.equal(await page.inputValue('#cue-kind'), 'effect');
    assert.equal(await page.locator('#cue-list option').count(), 2);
    assert.ok(
      await page.evaluate(() => {
        const el = document.querySelector('.dbody');
        return el.scrollWidth <= el.clientWidth;
      }),
    );
    assert.ok(await page.isVisible('#cue-list:focus'));
    await page.selectOption('#cue-list', '1');
    assert.ok(await page.isVisible('#cue-browse'));
    await page.click('dialog [type=submit]');
    assert.ok(await page.isVisible('#cue-browse:focus'));
    assert.match(await page.textContent('#cue-editor output'), /64 MiB/);
    const file = {
      name: '长文件名'.repeat(22) + '.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.from([1]),
    };
    await page.setInputFiles('#cue-file', file);
    assert.equal(await page.textContent('#cue-browse'), file.name);
    assert.equal(await page.textContent('#cue-editor output'), '');
    await page.keyboard.press('Escape');

    await page.evaluate(() => (window as any).communityDialog());
    await page.selectOption('.community select', 'stars');
    await page.click('[data-community=remote]');
    await page.click('[data-community=connect]');
    assert.equal(await page.inputValue('.community select'), '');
    assert.equal(await page.locator('.community select option').count(), 3);
    assert.ok(await page.isVisible('[data-community=remote][aria-pressed=true]'));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
