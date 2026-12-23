import { launchElectron, structureAdvanced } from './headless.ts';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { blank, clip, note, track, uid } from '../domain/score.js';
import { Drafts } from '../native/storage.js';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/layout-'));
console.log('工作区验收', dir);
writeFileSync(join(dir, 'preferences.json'), JSON.stringify({ directory: dir, auto: false, railWidth: 340 }));
const drafts = new Drafts(join(dir, 'drafts'));
const file = join(dir, 'manual.rsn');

async function fixture(dense: boolean) {
  const project = { ...blank(), revision: uid(), gameVersion: '26.1.2' };
  project.name = dense ? '密集段落' : '工作区对齐';
  project.tracks.push(track('伴奏', 2));
  for (const tr of project.tracks)
    tr.clips.push(clip(20, dense ? 90000 : 160, [note(20, tr.i, 12), note(30, tr.i, 16)]));
  // 全曲模式按可用宽度适配。短间距和长间距交替，允许省略放不下的文字。
  const ticks = dense ? [0, 80, 1200, 2400, 8000, 8080, 9200, 16000, 24000] : [20, 60];
  project.marks = ticks.map((t, i) => ({ t, name: '第' + i + '段主旋律' }));
  project.lyrics = ticks.map((t, i) => [t, '第' + i + '句山谷里的回声']);
  await drafts.write({
    format: 'RSNote-prototype-1',
    schema: 1,
    project,
    view: { z: 8, cursor: dense ? 8000 : 20, scroll: 32 },
  });
  return project.id;
}
const normal = await fixture(false);
const dense = await fixture(true);
const exe = process.argv[2];
const app = await launchElectron({
  executablePath: exe,
  profile: dir,
});
try {
  const page = await app.firstWindow();
  await structureAdvanced(page);
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', async (d) => {
    errors.push(d.message());
    await d.dismiss();
  });
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir);
  const shot = (name: string) => page.screenshot({ path: join(dir, name + '.png'), scale: 'css' });
  const open = async (id: string) => {
    await page.click('#recent [data-a="recent:' + id + '"]');
    await page.waitForSelector('#grid');
  };
  await open(normal);

  const session = page.locator('#session');
  const toggleDraft = async (enabled: boolean) => {
    await page.keyboard.press('Control+,');
    const input = page.locator('#pref-draft');
    assert.equal(await input.isChecked(), !enabled);
    await input.click();
    assert.equal(await input.isChecked(), enabled);
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { state: 'hidden' });
  };
  // 状态栏只有「已保存 12:03」和「未保存」两种字，自动备份在幕后。
  const saved = async () => {
    await session.filter({ hasText: '已保存' }).waitFor();
    assert.match(await session.innerText(), /^已保存 \d{2}:\d{2}$/);
  };
  await toggleDraft(false);
  const before = await drafts.read(normal);
  await page.click('[data-a="mute:1"]');
  // 跨过 500 ms 的自动草稿防抖窗口，确认关闭后修改仍只在内存中。
  await page.waitForTimeout(900);
  assert.match(await session.innerText(), /未保存/);
  assert.equal((await drafts.read(normal)).project.revision, before.project.revision);

  // 暂停在文件选择阶段，防止按下快捷键就提前显示“已保存”。
  const saveDialog = await app.evaluateHandle(({ dialog }, filePath) => {
    let confirm: () => void;
    const ready = new Promise<void>((done) => (confirm = done));
    const pending = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('未弹出保存对话框')), 6000);
      dialog.showSaveDialog = async () => {
        clearTimeout(timeout);
        resolve();
        await ready;
        return { canceled: false, filePath };
      };
    });
    return { pending, confirm };
  }, file);
  await page.keyboard.press('Control+s');
  await saveDialog.evaluate((d) => d.pending);
  assert.equal(existsSync(file), false);
  assert.match(await session.innerText(), /未保存/);
  const start = Date.now();
  await saveDialog.evaluate((d) => d.confirm());
  await saved();
  const end = Date.now();
  const times = [];
  for (let t = Math.floor(start / 60000) * 60000; t <= end; t += 60000)
    times.push('已保存 ' + new Date(t).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  assert.ok(times.includes(await session.innerText()), '文件保存时间不在本次写入期间');
  await shot('saved');
  const manual = JSON.parse(readFileSync(file, 'utf8')).project;
  assert.equal(manual.id, normal);
  assert.equal(manual.tracks[1].mute, true);
  assert.notEqual(manual.revision, before.project.revision);
  await page.click('[data-a="mute:1"]');
  await toggleDraft(true);
  await page.waitForTimeout(900);
  assert.match(await session.innerText(), /^未保存$/);
  const after = (await drafts.read(normal)).project;
  assert.equal(after.tracks[1].mute, false);
  assert.notEqual(after.revision, before.project.revision);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).project.revision, manual.revision);

  const resize = async (width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
  };
  async function workspace(writing: boolean) {
    const area = writing ? '#grid' : '#arrange';
    await page.click('#transport [data-a=' + (writing ? 'write' : 'arrange') + ']');
    await page.waitForSelector(area);
    const layout = await page.evaluate((area) => {
      const rect = (s: string) => document.querySelector(s).getBoundingClientRect();
      const ruler = rect('#ruler');
      const field = rect(area);
      const rail = rect('.lane .rail');
      const issues: string[] = [];
      function near(name: string, a: number, b: number) {
        if (Math.abs(a - b) > 1) issues.push(name + ' ' + a + ' ≠ ' + b);
      }
      const viewport = area === '#grid' ? rect('#lower') : field;
      near('工作区顶部', viewport.top, rect('#axis').bottom);
      near('总览底部', rect('#overview').bottom, rect('#axis').top);
      near('工作区底部', viewport.bottom, rect(area === '#grid' ? '#velocity' : 'footer').top);
      near('侧栏底部', rect('.trackRows').bottom, rect('footer').top);
      near('播放头底部', rect(area + ' .headLine').bottom, field.bottom);
      near('页脚', rect('footer').bottom, innerHeight);
      near('导航起点', rect('#navigator').left, ruler.left);
      near('编辑区左侧', field.left, ruler.left);
      near('编辑区右侧', field.right, ruler.right);
      near('时间轴右边距', innerWidth - ruler.right, 8);
      if (area === '#arrange') {
        near('轨头紧接片段区', rail.right, ruler.left);
        const index = rect('#trackList .lane .rail > .index');
        const keys = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--keys'));
        near('轨号右沿对齐时间尺', index.right, ruler.left);
        near('轨号占用琴键列', index.width, keys);
        if (index.left < rect('#trackList .lane .options').right)
          issues.push('编号不应覆盖更多操作');
      } else {
        near('写音侧栏滚动条', rect('.keyboard').left - rail.right, 8);
      }
      for (const el of document.querySelectorAll('#axis .strip, .laneInner, .keyboard')) {
        const box = el.getBoundingClientRect();
        if (!box.width) continue;
        if (el.matches('.keyboard')) near('琴键右侧', box.right, ruler.left);
        else {
          near(el.className + ' 左侧', box.left, ruler.left);
          near(el.className + ' 右侧', box.right, ruler.right);
        }
      }
      // 第 20 刻同时有播放头、音符、片段、歌词和标记，且已向右滚动 32 px。
      const x = ruler.left + 20 * 8 - 32;
      for (const s of [
        '#ruler .headLine',
        area + ' .headLine',
        '.flag',
        '.lyric',
        area === '#grid' ? '[data-tick="20"]' : '.laneInner .clip',
      ])
        near(s, rect(s).left, x);
      for (const s of ['header', '#transport', '#overview', 'footer']) {
        const el = document.querySelector(s);
        if (el.scrollWidth > el.clientWidth + 1)
          issues.push(s + ' 横向溢出 ' + (el.scrollWidth - el.clientWidth));
      }
      return {
        issues,
        side: [rail.left, rail.top, ruler.left, ruler.right, ruler.top],
        x: x + 80,
        y: viewport.top + 10,
        // 卷帘画在画布上，取左上角的底色。
        color: area === '#grid'
          ? document.querySelector<HTMLCanvasElement>('#roll-canvas').getContext('2d').getImageData(3, 3, 1, 1).data.join()
          : getComputedStyle(document.querySelector('.laneInner')).backgroundColor,
      };
    }, area);
    for (const issue of new Set(layout.issues))
      errors.push(page.viewportSize().width + area + ' ' + issue);
    await page.mouse.move(layout.x, layout.y);
    const hover = page.locator('footer #hover');
    assert.match(await hover.innerText(), /00:03\.0(　| · )30 刻/);
    assert.ok(await hover.isVisible());
    await shot(page.viewportSize().width + '-' + area.slice(1));
    await page.mouse.move(10, 10);
    assert.equal(await hover.textContent(), '');
    return layout;
  }

  async function picker(theme: string) {
    await page.click('#structure-launch [data-a=engineering]');
    const format = page.locator('#eng-format');
    const initial = await format.inputValue();
    await format.click();
    await page.waitForSelector('#eng-format:open');
    const style = await format.evaluate((el) => {
      const picker = getComputedStyle(el, '::picker(select)');
      const popup = getComputedStyle(document.querySelector('#popup'));
      const surface = (s: CSSStyleDeclaration) => [
        s.backgroundColor,
        s.color,
        s.borderRadius,
        s.padding,
        s.boxShadow,
      ];
      return {
        appearance: [getComputedStyle(el).appearance, picker.appearance],
        picker: surface(picker),
        popup: surface(popup),
        height: el.querySelector('option').getBoundingClientRect().height,
      };
    });
    await shot(theme + '-picker');
    assert.deepEqual(style.appearance, ['base-select', 'base-select']);
    assert.deepEqual(style.picker, style.popup);
    assert.ok(style.height >= 30);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    assert.ok(await page.isVisible('dialog[open] #eng-format:not(:open)'));
    assert.equal(await format.inputValue(), initial);
    await page.keyboard.press('Space');
    await page.waitForSelector('#eng-format:open');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    assert.ok(await page.isVisible('dialog[open] #eng-format:not(:open)'));
    assert.notEqual(await format.inputValue(), initial);
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { state: 'hidden' });
    return style.picker;
  }
  const colors = [];
  for (const [width, height] of [
    [1020, 714],
    [2160, 1200],
  ]) {
    const theme = width === 1020 ? 'dark' : 'light';
    if (theme === 'light') await page.click('header .theme-switch');
    assert.equal(await page.getAttribute('html', 'data-theme'), theme);
    await resize(width, height);
    const write = await workspace(true);
    const arrange = await workspace(false);
    assert.deepEqual(write.side, arrange.side);
    colors.push([write.color, arrange.color, ...(await picker(theme))]);
  }
  for (const i of [0, 1, 2, 3]) assert.notEqual(colors[0][i], colors[1][i]);

  // 一次按住，向右连续拖动后原路折返。每个采样点都在松手之前。
  await page.click('#transport [data-a=write]');
  const zoom = page.locator('#zoom');
  const measure = () =>
    page.evaluate(async () => {
      await new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      );
      // 比较同一段 10 刻，避免缩放时标尺自动切换刻度间隔造成误判。
      const ticks = Array.from(document.querySelectorAll('#ruler span'));
      const tickX = (label: string) =>
        ticks.find((el) => el.textContent === label).getBoundingClientRect().left;
      const path = './roll-notes.js';
      const { noteRows, partBox } = await import(path);
      const own = noteRows().flatMap((row) => row.own);
      const tile = (t: number) => partBox(own.find((part) => part.note.t === t));
      return {
        value: document.querySelector<HTMLInputElement>('#zoom').valueAsNumber,
        ruler: (tickX('00:03.0') - tickX('00:02.0')) / 10,
        notes: (tile(30).left - tile(20).left) / 10,
        width: tile(20).width,
      };
    });
  const cdp = await page.context().newCDPSession(page);
  for (const touch of [true, false]) {
    const mode = touch ? '触摸' : '鼠标';
    const box = await zoom.boundingBox();
    const y = box.y + box.height / 2;
    const start = await zoom.evaluate(
      (el: HTMLInputElement) => (+el.value - +el.min) / (+el.max - +el.min),
    );
    const thumb = box.x + 8 + (box.width - 16) * start;
    const samples = [await measure()];
    if (touch) {
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: thumb, y }],
      });
    } else {
      await page.mouse.move(thumb, y);
      await page.mouse.down();
    }
    try {
      for (const fraction of [0.45, 0.65, 0.85, 0.55, touch ? 0.25 : 0.35]) {
        const x = box.x + box.width * fraction;
        if (touch)
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ x, y }],
          });
        else await page.mouse.move(x, y, { steps: 4 });
        samples.push(await measure());
      }
    } finally {
      if (touch) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
      } else await page.mouse.up();
    }
    const released = await measure();
    console.log(mode, '拖动', samples, '松手', released);
    const stalled = (['value', 'ruler', 'notes', 'width'] as const).filter((key) =>
      samples.some((s, i) => i > 0 && (s[key] - samples[i - 1][key]) * (i <= 3 ? 1 : -1) <= 0),
    );
    if (stalled.length) errors.push(mode + '拖动未实时双向缩放 ' + stalled.join(', '));
    if (released.value !== samples.at(-1).value) errors.push(mode + '松手后缩放值发生跳变');
    if (
      [...samples, released].some(
        (s) => Math.abs(s.ruler - s.value) > 0.1 || Math.abs(s.notes - s.value) > 0.1,
      )
    )
      errors.push(mode + '缩放时标尺或音符与滑块不一致');
  }
  await cdp.detach();

  await page.click('[data-a=home]');
  await open(dense);
  await page.click('#summary [data-a=fit]');
  await page.waitForSelector('#arrange');
  await shot('dense');
  const offset = await page
    .locator('#ruler')
    .evaluate(
      (el) =>
        el.querySelector('.headLine').getBoundingClientRect().left -
        el.getBoundingClientRect().left,
    );
  const fitWidth = await page.locator('#ruler').evaluate((el) => el.clientWidth);
  assert.ok(Math.abs(offset - 8000 * (fitWidth - 16) / 90000) < 1, '全曲未到达最小缩放');
  for (const selector of ['#ruler span', '.flag', '.lyric']) {
    const spans = await page.locator('#axis ' + selector).evaluateAll((buttons) => {
      // 只测实际可见文字，跳过图标和被裁掉的部分。
      return buttons
        .flatMap((button) => {
          if (!button.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
            return [];
          const strip = button.closest('.strip').getBoundingClientRect();
          const range = document.createRange();
          const text = document
            .createTreeWalker(button, NodeFilter.SHOW_TEXT, {
              acceptNode: (node) =>
                node.textContent.trim() && !node.parentElement.closest('svg')
                  ? NodeFilter.FILTER_ACCEPT
                  : NodeFilter.FILTER_SKIP,
            })
            .nextNode();
          if (!text) return [];
          range.selectNodeContents(text);
          const ink = range.getBoundingClientRect();
          let left = Math.max(strip.left, ink.left);
          let right = Math.min(strip.right, ink.right);
          for (let el = text.parentElement; el !== button.parentElement; el = el.parentElement) {
            if (
              getComputedStyle(el).visibility !== 'visible' ||
              getComputedStyle(el).opacity === '0'
            )
              return [];
            if (getComputedStyle(el).overflowX === 'visible') continue;
            const box = el.getBoundingClientRect();
            left = Math.max(left, box.left);
            right = Math.min(right, box.right);
          }
          return right > left ? [{ left, right }] : [];
        })
        .sort((a, b) => a.left - b.left);
    });
    if (!spans.length) errors.push(selector + ' 没有可见文字');
    const overlap = Math.max(0, ...spans.slice(1).map((s, i) => spans[i].right - s.left));
    if (overlap > 0.5) errors.push(selector + ' 文字重叠 ' + overlap.toFixed(1) + 'px');
  }
  assert.deepEqual(errors, []);
  console.log('工作区验收通过', dir);
} finally {
  await app.close();
}
