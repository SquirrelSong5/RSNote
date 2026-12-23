// Run from app/ with node tests/assistant-ui.ts. No Electron profile or OS clipboard.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchBrowser } from './headless.ts';
import { compile } from '../scripts/compile.ts';
import { skillTargets } from '../domain/skill-targets.ts';
import { icons } from '../ui/icons.ts';

const folder = mkdtempSync(join(tmpdir(), 'rsnote-assistant-'));
console.log(folder);
compile(folder);
const file = join(folder, 'ui', 'fixture.html');
const head = readFileSync('ui/index.html', 'utf8').split('</head>')[0];
writeFileSync(
  file,
  head + '</head><body><dialog></dialog><div id="popup" hidden></div><div id="toast" popover="manual" hidden></div><script type="module" src="./fixture.js"></script></body>',
);
writeFileSync(
  join(folder, 'ui', 'fixture.js'),
  `
import { assistantDialog } from './assistant.js';
import { codeBlock } from './code-block.js';
import { skillTargets } from '../domain/skill-targets.js';
const installed = new Set();
window.desktop = { skill: async (id, action, name) => {
  const root = skillTargets[id].root;
  const path = 'C:/Users/Demo/' + root + '/skills/' + name;
  if(action === 'install') installed.add(path);
  const old = id==='kiro' && name==='rsnote';
  const found = ['claude', 'cursor', 'kiro'].includes(id) || root === '.agents';
  return {path, found, status: id==='cursor'?'conflict':installed.has(path)?'installed':old?'outdated':'missing'};
}};
window.second = text => document.querySelector('.dbody').append(codeBlock(text));
assistantDialog();
`,
);
const browser = await launchBrowser(true);
try {
  const page = await browser.newPage({
    viewport: { width: 1000, height: 820 },
    reducedMotion: 'reduce',
    offline: true,
  });
  page.on('pageerror', (err) => console.error(err));
  page.setDefaultTimeout(4500);
  await page.addInitScript(() => {
    const writes: string[] = [];
    Object.assign(window, { writes });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (document.body.dataset.fail) throw Error('denied');
          writes.push(text);
        },
      },
    });
  });
  await page.goto(pathToFileURL(file).href);
  const picker = page.getByRole('group', { name: '安装内容' });
  const basic = picker.getByRole('radio', { name: '基础编曲' });
  const creative = picker.getByRole('radio', { name: '扒谱与改编' });
  assert.equal(await basic.isChecked(), true);
  assert.equal(await picker.locator('input:checked').count(), 1);
  assert.ok(await picker.evaluate((el) => el.classList.contains('segmented')));
  const choices = page.locator('#skill-target button');
  // 先只列本机有的，其余点「更多」才出来。
  await page.waitForFunction(() => document.querySelectorAll('#skill-target button:not([hidden])').length === 4);
  assert.deepEqual(await page.locator('#skill-target button:visible').allInnerTexts(), ['通用', 'Claude Code', 'Cursor', 'Kiro CLI']);
  await page.getByRole('button', { name: '更多', exact: true }).click();
  assert.ok(await page.isHidden('.skill-more'));
  assert.ok(
    await choices.evaluateAll(
      (items) => items[0].getBoundingClientRect().top === items[1].getBoundingClientRect().top,
    ),
  );
  assert.equal(await choices.count(), Object.keys(skillTargets).length);
  assert.equal(await choices.locator('svg').count(), await choices.count());
  const shot = async (name: string) =>
    page.locator('dialog').screenshot({ path: join(folder, name + '.png') });
  // Check painted pixels so broken gradients and monochrome fallbacks are caught.
  const checkColors = async () => {
    const grid = page.locator('#skill-target');
    const png = (await grid.screenshot()).toString('base64');
    const missing = await grid.evaluate(async (root, data) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + data;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      const gridRect = root.getBoundingClientRect();
      return Array.from(root.querySelectorAll('button'))
        .filter((button) => {
          const box = button.querySelector('span[aria-hidden]')!.getBoundingClientRect();
          const pixels = ctx.getImageData(
            box.x - gridRect.x,
            box.y - gridRect.y,
            box.width,
            box.height,
          ).data;
          for (let i = 0; i < pixels.length; i += 4) {
            const [r, g, b] = pixels.subarray(i, i + 3);
            if (Math.max(r, g, b) - Math.min(r, g, b) > 50) return false;
          }
          return true;
        })
        .map((button) => button.dataset.choice);
    }, png);
    assert.deepEqual(missing, []);
  };
  const select = async (id: string) => page.locator('[data-choice="' + id + '"]').click();
  const submit = page.locator('button[type=submit]');
  await select('dsh');
  await checkColors();
  await shot('agents-dark');
  for (const option of [creative, basic]) {
    await option.check();
    for (const [id, target] of Object.entries(skillTargets)) {
      await select(id);
      assert.equal(
        await page.locator('#skill-target [aria-pressed=true]').getAttribute('data-choice'),
        id,
      );
      assert.ok(
        (await page.locator('.skill-path').getAttribute('title')).endsWith(
          '/' + target.root + '/skills/' + (await option.inputValue()),
        ),
      );
      assert.equal(await submit.isDisabled(), id === 'cursor');
      if (id === 'cursor') assert.equal(await submit.innerText(), '已保留本地版');
    }
  }
  // An untouched older copy is marked in the grid and updated with one click.
  const kiro = page.locator('[data-choice="kiro"]');
  await page.waitForFunction(() => document.querySelector('[data-choice="kiro"]')!.classList.contains('skill-outdated'));
  assert.equal(await kiro.locator('span').last().evaluate((el) => getComputedStyle(el, '::after').content), '"可更新"');
  await select('kiro');
  assert.match(await page.locator('.skill-path').innerText(), /比软件里的旧，可以更新/);
  assert.equal(await submit.innerText(), '更新');
  await page.locator('dialog').evaluate((el) => (el.scrollTop = 0));
  await shot('outdated-dark');
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
  await shot('outdated-light');
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await submit.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('dialog button[type=submit]')!.textContent === '已安装');
  assert.match(await page.locator('.skill-path').innerText(), /^已装好，重新打开/);
  assert.equal(await kiro.evaluate((el) => el.classList.contains('skill-outdated')), false);
  assert.equal(await kiro.evaluate((el) => el.classList.contains('skill-installed')), true);
  await select('cursor');
  assert.match(await page.locator('.skill-path').innerText(), /没有覆盖/);
  await select('agents');
  await submit.click();
  await select('goose');
  assert.equal(await submit.innerText(), '已安装');
  await basic.press('ArrowRight');
  assert.equal(await creative.isChecked(), true);
  assert.equal(await creative.evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press('Enter');
  assert.match(await page.locator('.skill-path').getAttribute('title'), /skills\/rsnote-transcribe$/);
  assert.equal(await submit.isEnabled(), true);
  await submit.click();
  await select('agents');
  assert.equal(await submit.innerText(), '已安装');
  await creative.press('ArrowLeft');
  assert.equal(await basic.isChecked(), true);
  assert.match(await page.locator('.skill-path').getAttribute('title'), /skills\/rsnote$/);
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
  await checkColors();
  await shot('agents-light');
  const prompt = page.locator('#skill-example pre');
  const copyPrompt = page.getByRole('button', { name: '复制示例', exact: true });
  const basicPrompt = await prompt.innerText();
  assert.equal(await page.locator('.skill-caption').innerText(), '可以这样对 AI 说');
  assert.match(basicPrompt, /红石音乐.*MIDI.*副歌.*伴奏/);
  const height = () => page.locator('#skill-example').evaluate((el) => el.clientHeight);
  const initialHeight = await height();
  await copyPrompt.press('Enter');
  assert.equal(await copyPrompt.locator('path').getAttribute('d'), icons.check);
  assert.equal(await height(), initialHeight);
  await page.locator('.skill-terminal summary').click();
  const first = page.getByRole('button', { name: '复制示例命令' });
  await first.press('Enter');
  const expected =
    'rsnote doctor\nrsnote new --game 26.1.2 --template sample --out demo.rsn\nrsnote play demo.rsn';
  assert.equal(await page.locator('.skill-terminal pre').textContent(), expected);
  assert.equal(await first.locator('path').getAttribute('d'), icons.check);
  assert.equal(await first.locator('svg').evaluate((el) => getComputedStyle(el).color), 'rgb(20, 119, 65)');
  await shot('copy-light');
  await page.setViewportSize({ width: 380, height: 730 });
  await select('codex');
  await picker.getByText('扒谱与改编').click();
  assert.match(
    await page.locator('.skill-path').getAttribute('title'),
    /\.codex\/skills\/rsnote-transcribe$/,
  );
  assert.equal(await picker.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
  await picker.scrollIntoViewIfNeeded();
  await shot('agents-narrow-light');
  const scorePrompt = await prompt.innerText();
  assert.match(scorePrompt, /《我的世界》.*红石音乐.*副歌/);
  await copyPrompt.click();
  assert.equal(await copyPrompt.locator('path').getAttribute('d'), icons.check);
  assert.ok(await prompt.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shot('transcribe-prompt');
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  assert.equal(await copyPrompt.locator('svg').evaluate((el) => getComputedStyle(el).color), 'rgb(102, 217, 144)');
  await copyPrompt.locator('path[d="' + icons.copy + '"]').waitFor();
  await select('qoder');
  await creative.press('ArrowLeft');
  assert.match(await page.locator('.skill-path').getAttribute('title'), /\.qoder\/skills\/rsnote$/);
  await shot('agents-narrow-dark');
  await first.scrollIntoViewIfNeeded();
  assert.ok(await page.locator('.skill-terminal pre').evaluate((el) => el.scrollWidth > el.clientWidth));
  assert.ok(await page.locator('.dbody').evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shot('agents-narrow');
  await page.evaluate(() => (document.body.dataset.fail = 'true'));
  await first.press('Space');
  assert.equal(await first.locator('path').getAttribute('d'), icons.copy);
  const selectedText = () =>
    page
      .locator('textarea:focus')
      .evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd));
  assert.equal(await selectedText(), expected);
  await page.locator('.skill-terminal .code-block span').scrollIntoViewIfNeeded();
  await shot('copy-failure-dark');
  const sample = '  leading  <code> & text\n\n\t trailing  \n';
  await page.evaluate((text) => {
    delete document.body.dataset.fail;
    (window as any).second(text);
  }, sample);
  await page.locator('.code-block button').last().click();
  assert.deepEqual(await page.evaluate(() => (window as any).writes), [basicPrompt, expected, scorePrompt, sample]);
  assert.match(await page.locator('.skill-terminal .code-block span').first().innerText(), /复制失败/);
  // Shadow the prototype too, so the system clipboard is never used.
  await page.evaluate(
    () => Object.defineProperty(navigator, 'clipboard', { value: undefined }) && true,
  );
  await page.locator('.code-block button').last().click();
  assert.equal(await selectedText(), sample);
  console.log('assistant targets, themes, keyboard, copy, fallback and isolation OK');
} finally {
  await browser.close();
}
