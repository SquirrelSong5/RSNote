import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launchElectron } from './headless.ts';
import { pcm } from '../cli/audio.js';
import { blank, track, clip, note, uid } from '../domain/score.js';
import { Drafts } from '../native/storage.js';
import { compile } from '../scripts/compile.ts';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/timeline-grid-'));
console.log(dir);
compile(join(dir, '.build'));
copyFileSync('package.json', join(dir, 'package.json'));
const profile = join(dir, 'profile');
mkdirSync(profile);
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
const project = {
  ...blank(),
  revision: uid(),
  gameVersion: '26.1.2',
  name: '星河序曲',
  bpm: 113,
  origin: 3,
  marks: [
    { t: 6, name: '前奏' },
    { t: 32, name: '主歌' },
  ],
  lyrics: [
    [6, '星光落在窗前'],
    [32, '微风吹过山间'],
  ],
  ref: {
    name: '星河 · 原曲.wav',
    data: pcm(
      Float32Array.from(
        { length: 64000 },
        (_, i) => Math.sin(i / 14) * (0.3 + 0.22 * Math.sin(i / 3600)),
      ),
      16000,
    ).toString('base64'),
  },
  tracks: Array.from({ length: 16 }, (_, i) => {
    const row = track(['旋律', '和声', '低音'][i] ?? '伴奏 ' + i, i % 12);
    row.clips.push(
      clip(
        6,
        28,
        Array.from({ length: 9 }, (_, k) => note(6 + 2 * k, row.i, 7 + k)),
      ),
    );
    return row;
  }),
  stage: ['light', 'spark', 'note', 'light', 'spark', 'note', 'pulse', 'pulse', 'light'].map(
    (kind, i) => ({ kind, t: [6, 14, 14, 24, 24, 24, 24, 32, 58][i], level: 5 + i }),
  ),
};
await new Drafts(join(profile, 'drafts')).write({
  format: 'RSNote-prototype-1',
  schema: 1,
  project,
  view: { z: 16, writing: false },
});
const app = await launchElectron({ source: dir, profile });
try {
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(5000);
  await page.click('[data-a="recent:' + project.id + '"]');
  await page.waitForSelector('#refwave');
  await page.waitForSelector('#toast', { state: 'hidden' });
  await page.evaluate(async () => {
    const session = './session.js',
      workspace = './workspace.js';
    const { state: s } = await import(session);
    Object.assign(window, {
      s,
      render: (await import(workspace)).render,
      tracks: s.p.tracks,
      events: s.p.stage,
    });
  });
  const shot = (key: string) =>
    page.screenshot({ path: join(dir, key + '.png'), animations: 'disabled' });
  const setup = async (
    width: number,
    height: number,
    writing: boolean,
    count: number,
    beat: boolean,
    empty = false,
  ) => {
    await page.setViewportSize({ width, height });
    await page.evaluate(
      ({ writing, count, beat, empty }) => {
        const { s, render, tracks, events } = window as any;
        document.documentElement.dataset.theme = beat ? 'dark' : 'light';
        Object.assign(s, { writing, beat, z: 16, scroll: 0, cursor: 6 });
        s.p.tracks = tracks.slice(0, count);
        s.p.stage = empty ? [] : events;
        render();
      },
      { writing, count, beat, empty },
    );
    await page.mouse.move(10, 5);
  };
  const measure = async (key: string) => {
    await shot(key);
    const data = await page.evaluate(() => {
      const { s } = window as any;
      const box = (selector: string) => {
        const r = document.querySelector(selector)?.getBoundingClientRect();
        return r && [r.left, r.top, r.width, r.height];
      };
      const area = s.writing ? '#grid' : '#arrange';
      const fields = ['#refwave', '.fx-strip', area, '.labels:has(.lyric)', '.labels:has(.flag)'];
      // 写音页的卷帘网格画在画布上，只比较它上下的几行。
      const grids = fields.filter((selector) => selector !== '#grid').map((selector) => {
        const strip = document.querySelector(selector)!;
        const frame = strip.getBoundingClientRect();
        return Array.from(strip.querySelectorAll('.line,.tick-grid'), (line) => {
          const style = getComputedStyle(line);
          const rect = line.getBoundingClientRect();
          if (
            style.pointerEvents !== 'none' ||
            Math.abs(rect.top - frame.top) > 0.05 ||
            Math.abs(rect.bottom - frame.bottom) > 0.05
          )
            throw Error(selector + ' incorrect bounds');
          return [rect.left, rect.width, style.background];
        });
      });
      const stack = Array.from(document.querySelectorAll('.fx-stack'), (column) => {
        const hits = Array.from(column.querySelectorAll('.fx-hit'), (button) => {
          const r = button.getBoundingClientRect();
          for (const y of [r.top + 2, r.bottom - 2]) {
            if (document.elementFromPoint(r.left + r.width / 2, y) !== button)
              throw Error('missed event');
          }
          return [r.left, r.top, r.width, r.height];
        });
        return hits;
      });
      return {
        z: s.z,
        scroll: s.scroll,
        rows: ['.reference', '.effects', '.trackRows .lane'].map(box),
        icons: ['.reference', '.effects', '.trackRows .lane'].map((k) => box(k + ' .instrument')),
        strips: fields.map(box),
        stack,
        grids,
      };
    });
    console.log(
      key,
      data.z,
      data.scroll,
      data.rows.map((row) => row[3]),
      data.grids[0].length,
    );
    writeFileSync(join(dir, key + '.json'), JSON.stringify(data, null, 2));
    const { rows, icons, strips, stack, grids } = data;
    const headings = await page.locator('#axis .ruler, #axis .tr:has(.labels), #axis .fx-compact, #trackList .aux')
      .evaluateAll(els => els.map(el => el.getBoundingClientRect().height));
    assert.ok(headings.length >= 3 && headings.every(h => h === 32), String(headings));
    // 固定行最低 54，音轨窄时可以更矮；放得下时三者同高。
    const fixed = Math.max(54, rows[2][3]);
    assert.ok(rows[2][3] >= 38);
    assert.ok(rows.slice(0, 2).every((r, i) => Math.abs(r[3] - (key === 'empty' && i === 1 ? 32 : fixed)) < 0.1));
    assert.ok(icons.every((r) => r[0] === icons[2][0]));
    assert.ok(strips.every((r) => r[0] === strips[2][0] && r[2] === strips[2][2]));
    assert.ok(grids[0].length);
    for (const grid of grids) assert.deepEqual(grid, grids[0]);
    for (const column of stack) {
      assert.ok(Math.abs(column[0][1] - strips[1][1]) < 0.1);
      assert.ok(Math.abs(column.at(-1)[1] + column.at(-1)[3] - strips[1][1] - strips[1][3]) < 0.1);
      assert.ok(column.every((r) => r[3] >= 20));
    }
    return data;
  };
  await setup(1360, 880, false, 3, true);
  const full = await measure('arrange');
  assert.deepEqual(
    full.stack.map((c) => c.length),
    [1, 2, 4, 1, 1],
  );
  const [x, y] = full.stack[2][2];
  await page.mouse.click(x + 10, y + 6);
  const editor = page.locator('.fx-editor:popover-open');
  assert.equal(await editor.locator('[name=kind]').inputValue(), 'note');
  await shot('selected');
  await page.keyboard.press('Escape');
  await page.mouse.move(x + 10, y + 6);
  await page.mouse.down();
  await page.mouse.move(x + 10 + 4 * full.z, y + 6, { steps: 6 });
  const ghost = await page.locator('.fx-ghost').boundingBox();
  assert.equal(ghost.x, x + 4 * full.z);
  assert.ok(Math.abs(ghost.y - y) < 0.1 && Math.abs(ghost.height - full.stack[2][2][3]) < 0.1);
  await shot('drag');
  await page.mouse.up();
  assert.equal(
    await page.evaluate(() => (window as any).s.p.stage.find((e) => e.level === 10).t),
    28,
  );
  await page.keyboard.press('Control+z');
  await page.waitForSelector('#toast', { state: 'hidden' });
  const zoomPan = async (key: string) => {
    await page.locator('.fx-strip').hover();
    await page.mouse.wheel(76, 0);
    await page.waitForFunction(() => (window as any).s.scroll > 0);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    await page.waitForFunction(() => (window as any).s.z > 16);
    await page.mouse.move(10, 5);
    await measure(key);
  };
  await zoomPan('arrange-zoom');
  await setup(1024, 720, true, 16, false);
  const narrow = await measure('write');
  assert.deepEqual(
    narrow.stack.map((c) => c.length),
    [1, 2, 1, 1],
  );
  await page.locator('.fx-hit[data-kind=group]').click();
  assert.equal(await editor.locator('[aria-label="选择特效"] option').count(), 4);
  await page.keyboard.press('Escape');
  await zoomPan('write-zoom');
  await setup(1024, 720, false, 16, true, true);
  await measure('empty');
  await page.evaluate(() => {
    const { s, render } = window as any;
    s.p.tracks[0].group = '前奏';
    render();
  });
  const group = page.locator('.group-rail').first();
  const fill = () => group.evaluate(el => getComputedStyle(el).backgroundColor);
  const idle = await fill();
  await group.locator('span').hover();
  const background = await fill();
  assert.notEqual(background, idle);
  for (const target of ['button:nth-child(2)', 'button:nth-child(3)']) {
    await group.locator(target).hover();
    assert.equal(await fill(), background);
  }
  const more = group.locator('button:nth-child(3)');
  await more.click();
  const popup = page.locator('#popup');
  const width = async () => (await popup.boundingBox()).width;
  assert.ok(await width() < 145);
  assert.equal(await popup.locator('kbd').count(), 0);
  await page.keyboard.press('Escape');
  assert.ok(await more.evaluate(el => el === document.activeElement));
  assert.equal(await group.locator('button:first-child').getAttribute('aria-expanded'), 'true');
  await page.click('[data-a="menu:0"]');
  assert.ok(await popup.locator('kbd').count());
  await page.keyboard.press('ArrowLeft');
  const helpWidth = await width();
  await page.keyboard.press('ArrowLeft');
  assert.notEqual(await width(), helpWidth);
  await page.keyboard.press('ArrowRight');
  assert.equal(await width(), helpWidth);
  await page.keyboard.press('Escape');
  const wrapped = await page.evaluate(async () => {
    const path = './dom.js';
    const { pop } = await import(path);
    pop(innerWidth - 1, innerHeight - 1, [['test', '长菜单项'.repeat(45), 'Ctrl+Shift+Z']]);
    const button = document.querySelector<HTMLElement>('#popup button');
    const bounds = button.getBoundingClientRect();
    return button.scrollHeight <= button.clientHeight && button.scrollWidth <= button.clientWidth &&
      bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight;
  });
  assert.ok(wrapped);
  await page.evaluate(() => delete (window as any).s.p.tracks[0].group);
  await page.keyboard.press('Escape');
  await setup(1024, 720, false, 4, false);
  await measure('arrange-light');
  await page.evaluate(() => {
    const { s, render } = window as any;
    s.p.tracks[1].group = s.p.tracks[2].group = '节奏';
    // Keep the event inside the final few pixels even as the sidebar width changes.
    s.z=(document.querySelector('#ruler').clientWidth - 4)/47;
    s.p.stage = [{ t: 47, kind: 'pulse', level: 6 }];
    render();
  });
  const edge = await measure('grouped');
  const pin = await page.locator('.fx-pin').boundingBox();
  assert.ok(Math.abs(pin.x - edge.strips[1][0] - 47 * edge.z)<.02);
  assert.ok(edge.stack[0][0][0] < pin.x);
  await page.locator('.fx-hit').click();
  assert.equal(await editor.locator('[name=t]').inputValue(), '47');
  await page.keyboard.press('Escape');
  await setup(1360, 880, true, 6, true);
  await measure('write-dark');
  await page.evaluate(() => {
    const { s, render } = window as any;
    s.z = 1.5;
    s.p.stage = Array.from({ length: 4096 }, (_, t) => ({ kind: 'light', level: 8, t }));
    render();
  });
  await measure('dense');
  await page.evaluate(() => {
    const { s, render } = window as any;
    s.p.ref = null;
    s.p.stage = [];
    render();
  });
  const h = await page
    .locator('.effects,.trackRows .lane')
    .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
  assert.equal(h[0], 32);
  assert.ok(h.slice(1).every((n) => n === 38));
  assert.deepEqual(errors, []);
} finally {
  await app.close();
}
