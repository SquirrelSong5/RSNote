import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { build } from 'esbuild';
import { launchBrowser } from './headless.ts';
import { pcm } from '../cli/audio.js';
import { Drafts } from '../native/storage.js';

// Run from app with RSNOTE_TEST_CHROME. Only synthetic projects and audio are used.
mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync('test-output/reference-head-');
console.log(dir);
const bundle = await build({
  stdin: {
    contents: `
      import './ui/gestures.js';
      import './ui/tooltip.js';
      import { state } from './ui/session.js';
      import { render } from './ui/workspace.js';
      import { blank, clip, note, track, uid } from './domain/score.js';
      import { decodeRef } from './ui/audio.js';
      import {prepareMedia} from './ui/media.js';
      await prepareMedia();
      window.currentProject = () => state.p;
      window.session = state;
      window.render = render;
      window.setup = async (writing, count, name, trial) => {
        const p = {...blank(), revision: uid()};
        p.tracks[0].clips.push(clip(0, 50, [note(12, 0, 12),note(18, 0, 16)]));
        for(let i=1;i<count;i++) p.tracks.push(track('音轨 '+(i+1), i%12));
        if(count === 100) {
          p.tracks[1].name = '长轨名'.repeat(20);
          p.tracks[1].group = p.tracks[99].group = '弦乐';
        }
        if(name) p.ref = {name, data: window.wav};
        await decodeRef(p.ref);
        Object.assign(state,{p, writing, trial:trial ? {d:0,k:0,ids:[],counts:'',name:'试改'}:null, cursor:4, z:16});
        window.snapshot = () => JSON.stringify([state.writing,state.cursor,state.drag,state.historyList.length,p.tracks,p.shift,document.querySelector('[data-a=play]').dataset.play]);
        window.position = () => [state.cursor, state.p.shift];
        render();
        document.querySelector('.trackRows').scrollTop = 0;
      };
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: 'esm',
  write: false,
  plugins: [
    {
      name: 'skip-home',
      setup(builder) {
        // Initialize the swatches after the bundled cyclic editor imports resolve.
        builder.onLoad({ filter: /[\\/]media\.js$/ }, ({ path }) => ({
          contents: readFileSync(path, 'utf8').replace('await prepareMedia();', ''),
        }));
        builder.onLoad({ filter: /[\\/]preferences\.js$/ }, () => ({
          contents:
            'export const settings = () => {}, locateProject = settings, appVersion = settings;',
        }));
        builder.onLoad({ filter: /[\\/]projects\.js$/ }, () => ({
          contents: `
            export const home = () => {}, autosave = home, showSaveStatus = home, output = home,
              createProject = home, enter = home, recover = home, save = home,
              envelope = home, flushDraft = home, draftEnabled = home, setAutoDraft = home;
          `,
        }));
      },
    },
  ],
});
const browser = await launchBrowser();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(3500);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const html = readFileSync('ui/index.html', 'utf8');
  const body = html.split('<body>')[1].split('<script')[0];
  await page.route('**/*', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body>' + body });
    if (path === '/rsnote.svg') return route.fulfill({ path: 'ui/rsnote.svg' });
    if (path === '/test.js')
      return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text });
    return route.abort();
  });
  await page.goto('https://localhost/');
  for (const [, file] of html.matchAll(/href="([\w-]+\.css)"/g))
    await page.addStyleTag({ content: readFileSync('ui/' + file, 'utf8') });
  await page.evaluate(
    async (wav) => {
      Object.assign(window, {
        wav,
        desktop: {
          platform: 'win32',
          onUpdate() {},
          onProjects() {},
          onClose() {},
          theme() {},
          media: async () => ({ blocks: Array(24).fill(null) }),
        },
      });
      document.querySelector<HTMLElement>('#home').hidden = true;
      document.querySelector<HTMLElement>('#studio').hidden = false;
      const url = '/test.js';
      await import(url);
    },
    pcm(
      Float32Array.from(
        { length: 160000 },
        (_, i) => Math.sin(i / 12) * (0.45 + 0.3 * Math.sin(i / 1500)),
      ),
      16000,
    ).toString('base64'),
  );
  const name = '山谷来信（降五个半音 · 100 BPM 对照）<A> & "练习".wav';
  const setup = (writing: boolean, count: number, title: string, trial = false) =>
    page.evaluate((args) => (window as any).setup(...args), [writing, count, title, trial]);
  const trigger = page.getByRole('button', { name: '原曲操作', exact: true });
  const popup = page.locator('#popup');
  const overview = page.locator('.ruler').getByRole('button', { name: '叠层', exact: true });
  const drafts = new Drafts(dir);
  const savedMarks = async () => {
    const project = await page.evaluate(() => (window as any).currentProject());
    await drafts.write({ format: 'RSNote-prototype-1', schema: 1, project });
    const restored = await drafts.read(project.id);
    assert.equal(restored.backup, false);
    return restored.project.marks;
  };
  const nameMark = async (name: string) => {
    if(await page.isVisible('#new-marker')){
      await page.fill('#new-marker',name);
      await page.press('#new-marker','Enter');
      return;
    }
    await page.fill('dialog[open] #text', name);
    await page.click('dialog button[type=submit]');
  };
  const snap = () => page.evaluate(() => (window as any).snapshot());
  const shot = (file: string) => page.screenshot({ path: dir + '/' + file + '.png' });
  await page.setViewportSize({ width: 1024, height: 720 });
  await setup(false, 100, name);
  const numbers = page.locator('#trackList .rail > .index');
  assert.deepEqual((await numbers.allTextContents()).slice(0, 4), ['01', '02', '100', '03']);
  for (const row of [1, 99]) {
    const head = page.locator('[data-r="' + row + '"] .rail');
    assert.ok(await head.evaluate((el) => el.scrollWidth <= el.clientWidth));
    const index = head.locator('.index');
    assert.ok(await index.evaluate((el) => el.scrollWidth <= el.clientWidth));
  }
  await numbers.nth(2).click();
  assert.equal(await page.locator('.focused .index').textContent(), '100');
  await page.click('[data-a="fold:1"]');
  assert.deepEqual((await numbers.allTextContents()).slice(0, 2), ['01', '03']);
  await page.click('[data-a="fold:1"]');
  for (const writing of [false, true]) {
    await setup(writing, 2, '');
    assert.equal(await page.locator('.reference,#refwave').count(), 0);
    await page.setViewportSize({ width: 1024, height: 720 });
    await setup(writing, 14, '');
    assert.deepEqual(await page.locator('.ruler .rail button').allTextContents(), ['']);
    assert.equal(await page.locator('.ruler .rail button svg:visible').count(), 1);
    assert.ok(await overview.isVisible());
    assert.ok(await page.locator('[data-a="groupplus:0"]').isVisible());
    assert.equal(await page.locator('.ruler [data-a=mark],.ruler [data-a=group],.ruler [data-a=add]').count(),0);
    await shot(writing ? 'write-empty' : 'arrange-empty');
    await page.click('[data-a="menu:0"]');
    assert.equal(await popup.locator('[data-a=reference]').count(), 0);
    assert.equal(await popup.locator('[data-a=import]').count(), 1);
    await shot(writing ? 'file-write' : 'file');
    const chooser = page.waitForEvent('filechooser');
    await popup.locator('[data-a=import]').click();
    assert.ok((await chooser).isMultiple());
    await page.keyboard.press('Escape');
    for (const [width, height, theme, count, originX] of [
      [1360, 880, 'dark', 14, 310],
      [1024, 720, 'light', 16, 282],
      [2010, 980, 'light', 3, 310],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
      await setup(writing, count, name);
      const geometry = () =>
        page.evaluate(() => {
          const el = (s: string) => document.querySelector<HTMLElement>(s)!;
          const box = (s: string) => el(s).getBoundingClientRect();
          const ref = '.reference',
            tr = '#trackList .lane:not(.focused)';
          const label = el(ref + ' b');
          return {
            top: box(ref + ' .rail').top,
            height: box(ref).height,
            overflow: label.scrollWidth > label.clientWidth,
            deltas: [
              box(ref).height - box(tr).height,
              box('#refwave').left - box('#ruler').left,
              box('#refwave').top - box(ref + ' .rail').top,
              box('#refwave').bottom - box(ref + ' .rail').bottom,
              ...[' .rail', ' .instrument', ' .name b', ' .options'].map(
                (s) => box(ref + s).left - box(tr + s).left,
              ),
            ],
            fonts: [ref, tr].map((s) => getComputedStyle(el(s + ' b')).font),
          };
        });
      const g = await geometry();
      const ruler = await page.locator('#ruler').boundingBox();
      assert.equal(ruler.x, originX);
      assert.ok(
        await page.locator('.ruler .rail').evaluate((el) => el.scrollWidth <= el.clientWidth),
      );
      const button = await overview.boundingBox();
      assert.ok(button.x + button.width <= ruler.x);
      assert.equal(ruler.x + ruler.width, width - 8);
      console.log({ writing, width, ...g });
      assert.ok(g.deltas.every((d) => Math.abs(d) <= 1));
      assert.equal(g.fonts[0], g.fonts[1]);
      assert.ok(g.overflow);
      await page.locator('.reference b').hover();
      await page.locator('#hint').waitFor();
      assert.equal(await page.locator('#hint').textContent(), name);
      await page.mouse.move(5, 5);
      if (count > 10) {
        await shot((writing ? 'write' : 'arrange') + (width === 1024 ? '-narrow' : ''));
        await overview.hover();
        await page.locator('#hint').waitFor();
        assert.match(await page.textContent('#hint'), /叠层/);
        const hint = await page.locator('#hint').boundingBox();
        assert.ok(hint.x >=0 && hint.x + hint.width <= width);
        await shot('marker-' + theme + (writing ? '-write' : '-arrange'));
        await page.mouse.move(5, 5);
        const scroll = await page.locator('.trackRows').evaluate((el) => (el.scrollTop = 180));
        assert.ok(
          scroll > 0 && (await page.locator('.trackRows').evaluate((el) => el.scrollTop)) > 0,
        );
        assert.deepEqual(await geometry(), g);
      }
    }
    await page.setViewportSize({ width: 1360, height: 880 });
    await setup(writing, 14, '山谷来信.wav');
    await page.keyboard.press('m');
    await shot(writing ? 'marker-dialog-write' : 'marker-dialog-arrange');
    await nameMark('主歌');
    assert.deepEqual(await savedMarks(), [{ t: 4, name: '主歌' }]);
    await shot(writing ? 'marker-added-write' : 'marker-added-arrange');
    await page.keyboard.press('Control+z');
    assert.deepEqual(await savedMarks(), []);
    await page.keyboard.press('Control+Shift+z');
    const flag = page.locator('.flag');
    assert.equal(await flag.innerText(), '主歌');
    await flag.click({ button: 'right' });
    await popup.locator('[data-a="markname:0"]').click();
    await nameMark('副歌');
    assert.deepEqual(await savedMarks(), [{ t: 4, name: '副歌' }]);
    await flag.click({ button: 'right' });
    await popup.locator('[data-a="markdel:0"]').click();
    assert.deepEqual(await savedMarks(), []);
    await page.keyboard.press('m');
    await page.locator('#new-marker').waitFor();
    await page.keyboard.press('Escape');
    await page.keyboard.press('m');
    await nameMark('尾声');
    assert.deepEqual(await savedMarks(), [{ t: 4, name: '尾声' }]);
    await setup(writing, 14, '山谷来信.wav');
    const before = await snap();
    await trigger.focus();
    await page.keyboard.press('Space');
    await popup.waitFor();
    assert.deepEqual(await popup.locator('button').allTextContents(), ['原曲与歌词…', '分离声部']);
    await shot(writing ? 'menu-write' : 'menu');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    assert.ok(
      (await popup.isHidden()) && (await trigger.evaluate((el) => el === document.activeElement)),
    );
    await trigger.click();
    await page.locator('.reference b').click();
    assert.ok(await popup.isHidden());
    for (const [index, target] of ['#reference-editor', '#stems'].entries()) {
      if (writing) {
        await trigger.press('Enter');
        for (let i = 0; i < index; i++) await page.keyboard.press('ArrowDown');
        await page.keyboard.press(index === 1 ? 'Space' : 'Enter');
      } else {
        await trigger.click();
        await popup.locator('button').nth(index).click();
      }
      await page.locator('dialog[open] ' + target).waitFor();
      await page.keyboard.press('Escape');
      await page.locator('dialog[open]').waitFor({ state: 'hidden' });
      assert.equal(await snap(), before);
    }
    for (const area of ['.reference b', '#refwave']) {
      const box = await page.locator(area).boundingBox();
      const rightClick = () =>
        page.locator(area).click({ button: 'right', position: { x: box.width - 3, y: 12 } });
      await rightClick();
      const menu = await popup.boundingBox();
      assert.ok(menu.x >= 0 && menu.x + menu.width <= 1360 && menu.y + menu.height <= 880);
      assert.equal(await popup.locator('button').first().textContent(), '原曲与歌词…');
      await shot(
        (writing ? 'write' : 'arrange') + (area === '#refwave' ? '-wave-right' : '-head-right'),
      );
      await page.keyboard.press('Escape');
      assert.ok(await popup.isHidden());
      await rightClick();
      await page.locator('.reference b').click();
      assert.ok(await popup.isHidden());
      await rightClick();
      await popup.locator('[data-a=reference]').click();
      await page.locator('#reference-editor').waitFor();
      const input = page.locator('[data-pick=audio] + input');
      const replacement = {
        name: '新原曲.wav',
        mimeType: 'audio/wav',
        buffer: pcm(new Float32Array(16000), 16000),
      };
      await input.setInputFiles(replacement);
      await page.keyboard.press('Escape');
      assert.equal(await snap(), before);
      assert.equal(await page.innerText('.reference b'), '山谷来信.wav');
      if (area === '#refwave') {
        await rightClick();
        await popup.locator('[data-a=reference]').click();
        await input.setInputFiles(replacement);
        await page.click('dialog [type=submit]');
        await page.locator('.reference b:has-text("新原曲.wav")').waitFor();
        assert.ok(await page.locator('#refwave').isVisible());
      }
    }
    const wave = page.locator('#refwave');
    await wave.click({ position: { x: 128, y: 12 } });
    assert.deepEqual(await page.evaluate(() => (window as any).position()), [8, 0]);
    const origin = await wave.boundingBox();
    await page.mouse.move(origin.x + 128, origin.y + 12);
    await page.mouse.down();
    await page.mouse.move(origin.x + 160, origin.y + 12);
    await page.mouse.up();
    assert.deepEqual(await page.evaluate(() => (window as any).position()), [8, 2]);
    await page.click('#ruler', { button: 'right', position: { x: 192, y: 12 } });
    await popup.locator('[data-a="mark:12"]').click();
    await nameMark('间奏');
    assert.deepEqual(await savedMarks(), [{ t: 12, name: '间奏' }]);
    await page.click('#trackList .lane .rail', { button: 'right' });
    assert.ok(await popup.locator('[data-a^="instrument:"]').isVisible());
    await page.keyboard.press('Escape');
    await setup(writing, 12, name, true);
    assert.ok(await overview.isDisabled());
    assert.ok(await page.locator('[data-a="groupplus:0"]').isDisabled());
    await page.click('#refwave', { button: 'right' });
    assert.ok(await popup.isHidden());
    assert.ok(await trigger.isDisabled());
    assert.ok(await page.locator('.reference [data-a=shift]').isDisabled());
  }
  await page.setViewportSize({ width: 1024, height: 720 });
  await setup(true, 2, '');
  await page.evaluate(() => {
    const w = window as any;
    Object.assign(w.session, {
      focus: 0,
      range: null,
      loop: null,
      sel: [],
      selected: [],
      scroll: 0,
    });
    w.render();
  });
  const more = page.locator('footer [data-a=selectionOptions]');
  assert.equal(await more.count(), 0);
  const ruler = page.locator('#ruler');
  await ruler.click({ button: 'right', position: { x: 700, y: 10 } });
  await shot('ruler-fit');
  assert.equal(await popup.locator('[data-a^="adapt:"]').count(), 1);
  await popup.locator('[data-a="adapt:fit"]').click();
  await page.waitForSelector('#ad-speed');
  assert.equal(await page.locator('#ad-sync, #adapt nav').count(), 0);
  await page.keyboard.press('Escape');
  const box = await ruler.boundingBox();
  await page.mouse.move(box.x + 80, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + 10);
  await page.mouse.up();
  await page.keyboard.press('l');
  assert.deepEqual(await page.evaluate(() => (window as any).session.loop), [5, 10]);
  await page.keyboard.press('Control+l');
  assert.equal(await page.evaluate(() => (window as any).session.loop), null);
  const tiles = page.locator('#grid [data-n]');
  const first = await tiles.first().boundingBox();
  await page.keyboard.down('Control');
  await page.mouse.move(first.x - 5, first.y + 2);
  await page.mouse.down();
  await page.mouse.move(first.x + 10, first.y + 12);
  await page.mouse.up();
  await page.keyboard.up('Control');
  assert.equal(await page.locator('.tile.chosen').count(), 1);
  await more.press('Enter');
  await shot('selection-more');
  assert.equal(await popup.locator('[data-a="adapt:fit"]').count(), 0);
  assert.ok(
    await popup.evaluate((el) => {
      const b = el.getBoundingClientRect();
      return b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight;
    }),
  );
  await page.keyboard.press('Escape');
  assert.ok(await more.evaluate((el) => document.activeElement === el));
  await more.press('Space');
  await popup.locator('[data-a=trial]').click();
  await page.click('footer [data-a=pitchup]');
  await page.click('footer [data-a=before]');
  await page.click('footer [data-a=after]');
  await page.click('footer [data-a=accept]');
  const keys = () =>
    page.evaluate(() => (window as any).currentProject().tracks[0].clips[0].ns.map((n) => n.k));
  assert.deepEqual(await keys(), [13, 16]);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await keys(), [12, 16]);
  await tiles.first().click({ button: 'right' });
  assert.equal(await tiles.count(), 1);
  assert.ok(await popup.isHidden());
  await page.keyboard.press('Control+z');
  assert.deepEqual(await keys(), [12, 16]);
  await page.evaluate(() => {
    const w = window as any,
      state = w.session;
    const tr = state.p.tracks[1];
    tr.group = '折叠组';
    tr.mute = true;
    tr.clips = [
      {
        ...state.p.tracks[0].clips[0],
        id: 'clipB',
        ns: [{ ...state.p.tracks[0].clips[0].ns[1], id: 'noteB', a: 0 }],
      },
    ];
    state.folded.add(tr.group);
    state.writing = false;
    state.sel = [state.p.tracks[0].clips[0].id];
    state.range = [1, 2];
    w.render();
  });
  const clips = page.locator('.laneInner [data-id]');
  await clips.first().click({ button: 'right' });
  assert.equal(await popup.locator('[data-a="adapt:fit"]').count(), 0);
  await shot('clip-menu');
  await page.keyboard.press('Escape');
  await page.locator('footer [data-a="adapt:health"]').press('Enter');
  await page.waitForSelector('#ad-issue0');
  await shot('project-health');
  await page.press('#ad-issue0', 'Enter');
  assert.deepEqual(
    await page.evaluate(() => {
      const { focus, cursor, sel, folded, p } = (window as any).session;
      return [focus, cursor, sel, folded.has('折叠组'), p.tracks[1].mute];
    }),
    [1, 18, ['clipB'], false, true],
  );
  await shot('located-clip');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
