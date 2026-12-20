import test from 'node:test';
import { fullScore, blockEvents } from './full-score.ts';
import { selectIcons } from './select-icons.ts';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { blank, clip, note, track, uid } from '../domain/score.js';
import { buildCircuit, writeLitematic, writeStructures } from '../domain/circuit.ts';
import {
  buildSheet,
  laneIndex,
  gzip,
  noteIndex,
  planJSON,
  planManifest,
  structures,
} from '../ui/engineering-data.ts';
import { projection, spatial, loadTextures } from '../ui/engineering-view.ts';
import { player } from '../ui/engineering-player.ts';
import { decodeZones } from '../ui/sample-bank.ts';

function example() {
  const q = { ...blank(), gameVersion: '26.1.2' };
  q.tracks[0].name = '=1,"轨道"';
  q.tracks[0].clips.push(
    clip(0, 150, [
      note(0, 2, 1),
      { ...note(10, 1, 24), tail: { kind: 'repeat', ticks: 7, step: 2 } },
      note(10, 3, 12),
      note(140, 0, 0),
    ]),
  );
  return q;
}
test('选区按乐谱绝对刻分组，同刻不漏，右端不含，模式与电路一致', () => {
  const q = example(),
    opts = { start: 10, end: 16 };
  const { notes, groups } = noteIndex(buildCircuit(q, opts).blocks);
  assert.deepEqual(
    notes.map((n) => n.t),
    [10, 10, 12, 14],
  );
  assert.equal(groups.get(10).length, 2);
  assert.equal(noteIndex(buildCircuit(q, { ...opts, mode: 'natural' }).blocks).notes.length, 2);
});
test('蓝图 JSON 保留选区前导空白和实际分线，不夹带工程媒体', () => {
  const q = { ...example(), revision: uid(), samples: [{ id: 'harp', ogg: 'private' }] };
  const opts = {
    start: 6,
    routing: 'instrument',
    layout: 'snake',
    width: 16,
    mode: 'natural',
  } as const;
  const plan = buildCircuit(q, opts);
  const json = JSON.parse(new TextDecoder().decode(planJSON(planManifest(plan, q, opts))));
  assert.equal(json.format, 'rsnote-plan');
  assert.equal(json.schema, 1);
  assert.equal(json.gameVersion, q.gameVersion);
  assert.equal(json.revision, q.revision);
  assert.deepEqual(json.trackNames, [q.tracks[0].name]);
  assert.deepEqual([json.origin, json.width, json.mode], [6, 16, 'natural']);
  assert.deepEqual(json.lanes, plan.lanes);
  assert.deepEqual(json.blocks, plan.blocks);
  assert.deepEqual(json.start, plan.start);
  assert.ok(!('samples' in json || 'tracks' in json));
});
test('建造 CSV 转义用户数据', () => {
  const q = example(),
    plan = buildCircuit(q);
  const rows = new TextDecoder().decode(buildSheet(plan, q, false)).split('\r\n');
  assert.equal(rows.length, plan.blocks.length + 1);
  assert.ok(rows.some((s) => s.includes('"\'=1,""轨道"""') && s.endsWith('"24"')));
  assert.equal(
    new TextDecoder().decode(buildSheet(plan, q, true)).split('\r\n').length,
    Object.keys(plan.materials).length + 1,
  );
});
test('投影、单结构和多分片 NBT 均可解压还原，ZIP 内带偏移表', async () => {
  const q = example(),
    short = buildCircuit(q, { end: 16 }),
    all = buildCircuit(q);
  const raw = writeLitematic(short);
  assert.deepEqual(new Uint8Array(gunzipSync(await gzip(raw))), raw);
  const single = writeStructures(short),
    one = await structures(single);
  assert.equal(one.ext, 'nbt');
  assert.deepEqual(new Uint8Array(gunzipSync(one.data)), single[0].bytes);
  const tiles = writeStructures(all);
  const many = await structures(tiles, async (files) => {
    const offsets = new TextDecoder().decode(files['offsets.csv']);
    for (const { name, x, y, z, bytes } of tiles) {
      assert.ok(offsets.includes([name + '.nbt', x, y, z].map((v) => '"' + v + '"').join(',')));
      assert.deepEqual(new Uint8Array(gunzipSync(files[name + '.nbt'])), bytes);
    }
    return new Uint8Array([80, 75]);
  });
  assert.equal(many.ext, 'zip');
  assert.equal(many.data[1], 75);
});
test('四种分线的轨道定位覆盖共享线路、和弦和蛇形折返', () => {
  const q = example();
  const bass = track('低音', 7);
  bass.clips = [clip(0, 150, [note(10, 7, 10), note(138, 7, 1)])];
  q.tracks.push(bass);
  for (const tr of q.tracks) tr.group = '合奏';
  for (const routing of ['track', 'compact', 'instrument', 'group'] as const) {
    const plan = buildCircuit(q, { layout: 'snake', width: 13, routing });
    assert.equal(
      plan.issues.some((b) => b.level === 'error'),
      false,
    );
    const { notes } = noteIndex(plan.blocks);
    const { lanes, line } = laneIndex(plan, notes);
    assert.ok(lanes.length > 1);
    assert.equal(
      lanes.some((l) => l.tracks.length > 1),
      ['compact', 'group'].includes(routing),
    );
    lanes.forEach((lane, i) => {
      const hits = notes.filter((b) => line(b) === i);
      assert.equal(hits.length, lane.hits);
      for (const r of lane.tracks)
        assert.equal(
          lane.first.get(r),
          hits.find((b) => b.r === r),
        );
    });
  }
});
test('支撑与底鼓都用石头时，仅更换支撑和导电块', () => {
  const q = example();
  q.tracks[0].clips[0].ns.push(note(25, 7, 5));
  const a = buildCircuit(q),
    b = buildCircuit(q, { support: 'bricks' });
  const { notes } = noteIndex(a.blocks);
  const { isBase } = laneIndex(a, notes);
  assert.equal(a.blocks.filter(isBase).length, notes.length);
  assert.equal(b.materials.stone, 1);
  assert.ok(b.materials.bricks > 0);
  assert.deepEqual(
    b.blocks,
    a.blocks.map((block) =>
      block.id === 'stone' && !isBase(block) ? { ...block, id: 'bricks' } : block,
    ),
  );
});
test('正交相机平移可逆，空间声像随旋转反向，音量随距离减小', () => {
  for (const angle of [0, 0.5, Math.PI, 4.4]) {
    const p = projection(angle, 0.68);
    const [x, z] = p.ground(...(p.project(12, 0, -4).slice(0, 2) as [number, number]));
    assert.ok(Math.abs(x - 12) + Math.abs(z + 4) < 1e-7);
  }
  const a = { x: 0, y: 0, z: 0 },
    b = { ...a, x: 16 };
  assert.ok(spatial(b, a, 0).gain < spatial(a, a, 0).gain);
  assert.equal(spatial(b, a, 0).pan, -spatial(b, a, Math.PI).pan);
});
test('仅请求工程版本和裸 ID，贴面复用、解码失败及无缓存可辨识', async () => {
  const ids = ['stone', 'note_block', 'sand'];
  let decodes = 0;
  const { images, missing } = await loadTextures(
    '1.21',
    ids,
    async (game, keys) => {
      assert.equal(game, '1.21');
      assert.deepEqual(keys, ids);
      return { stone: ['s', 's', 's'], note_block: ['a', 'b', 'bad'] };
    },
    async (url) => {
      decodes++;
      if (url === 'bad') throw Error();
      return url;
    },
  );
  assert.deepEqual(images.get('stone'), ['s', 's', 's']);
  assert.deepEqual(images.get('note_block'), ['a', 'b', null]);
  assert.deepEqual(missing.sort(), ['note_block', 'sand']);
  assert.equal(decodes, 4);
  assert.deepEqual(
    (
      await loadTextures(
        '1.21',
        ids,
        async () => {
          throw Error();
        },
        async (url) => url,
      )
    ).missing,
    ids,
  );
});
test('空间试听按音频时钟安排同刻音，停止时取消已排队音源', async () => {
  const calls = [],
    stopped = [];
  const node = () => ({
    connect(next) {
      return next;
    },
    disconnect() {},
  });
  const ctx = {
    currentTime: 10,
    resume: async () => {},
    createGain: () => ({ ...node(), gain: {} }),
    createStereoPanner: () => ({ ...node(), pan: {} }),
    createBufferSource: () => ({
      ...node(),
      playbackRate: {},
      start(t) {
        calls.push(t);
      },
      stop() {
        stopped.push(1);
      },
    }),
  };
  const p = player(
    ctx as unknown as AudioContext,
    async () => [],
    () => ({ pan: 0, gain: 1 }),
    () => {},
    () => {},
    assert.fail,
  );
  const notes = noteIndex(buildCircuit(example()).blocks).notes;
  await p.start(notes, 10, 141);
  p.stop();
  assert.deepEqual(calls, [10.025, 10.025]);
  assert.equal(stopped.length, 2);
  const pending = p.start(notes, 10, 141);
  p.stop();
  await pending;
  assert.equal(calls.length, 2);
});

test('结构试听按底座选录音，原谱和头颅按键选音，无调录音仍叠加底座调音', async () => {
  const played: number[][] = [];
  const node = {connect(next) { return next; }, disconnect() {}};
  const ctx = {
    resume: async () => {},
    decodeAudioData: async (data: ArrayBuffer) => ({ root: new Uint8Array(data)[0] }),
    createGain: () => ({ ...node, gain: {} }),
    createStereoPanner: () => ({ ...node, pan: {} }),
    createBufferSource: () => ({
      ...node, playbackRate: { value: 0 }, stop() {},
      start() { played.push([this.buffer.root, this.playbackRate.value]); },
    }),
  } as unknown as AudioContext;
  const q = { ...blank(), gameVersion: '1.21.5' };
  q.tracks[0].clips.push(clip(0, 4, [note(0, 0, 15)]));
  const block = (range: 'vanilla' | 'heads') => noteIndex(buildCircuit(q, { range }).blocks).notes[0];
  let original = false;
  const bank = async (unpitched: boolean) => [await decodeZones(ctx, [60,72].map(root => ({
    id: 'harp', root, unpitched, ogg: Buffer.from([root]).toString('base64'),
  })), 0)];
  let buffers = await bank(false);
  const p = player(ctx, async () => buffers, () => ({pan:0,gain:1}), () => {}, () => {}, assert.fail, () => original);
  await p.preview(block('vanilla'));
  original = true;
  await p.preview(block('vanilla'));
  original = false;
  await p.preview(block('heads'));
  buffers = await bank(true);
  await p.preview(block('vanilla'));
  const neutral = block('vanilla');
  neutral.sound.clicks = 12;
  await p.preview(neutral);
  await p.preview(block('heads'));
  p.stop();
  assert.deepEqual(played, [[60,2**(9/12)], [72,2**(-3/12)], [72,2**(-3/12)], [60,2**(3/12)], [60,1], [72,1]]);
});

// Real dialog and editor history. Keep the desktop bridge and assets local to the page.
test(
  '结构预览、材质降级、定位、错误拦截与撤销',
  { skip: !process.env.RSNOTE_TEST_CHROME },
  async () => {
    const { build } = await import('esbuild');
    const { launchBrowser, structureAdvanced } = await import('./headless.ts');
    const { readFileSync } = await import('node:fs');
    const bundle = await build({
      stdin: {
        contents: `
        import { engineering } from './ui/engineering.ts';
        import { state } from './ui/session.js';
        import { undo } from './ui/history.js';
        Object.assign(window, { engineering, state, undo });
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
            export const render=()=>{}, head=render, autosave=render, viewWidth=render,
              revealTrack=render, prepareMedia=render, createProject=render, chooseTrack=render,
              changeView=render, D={};
            const outsideNotationShell = () => { throw Error('Unexpected notation call in structure test'); };
            export const drumKey=outsideNotationShell, renderViewport=outsideNotationShell,
              gridX=outsideNotationShell, x=outsideNotationShell, scrollTime=outsideNotationShell,
              tickAt=outsideNotationShell;
            export const output=(name, data)=>window.exported=JSON.parse(new TextDecoder().decode(data));
          `,
            }));
          },
        },
      ],
    });
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({ viewport: { width: 1020, height: 714 } });
      await structureAdvanced(page);
      page.setDefaultTimeout(4000);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('https://localhost/**', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<!DOCTYPE html><dialog></dialog><div id="toast"></div>',
        }),
      );
      await page.goto('https://localhost/');
      for (const file of ['ui', 'controls', 'choices', 'studio', 'engineering'])
        await page.addStyleTag({ content: readFileSync('ui/' + file + '.css', 'utf8') });
      await page.addStyleTag({ content: selectIcons });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const p = { ...example(), revision: uid() };
      const bass = track('低音', 7);
      bass.clips = [clip(0, 150, [note(4, 7, 12)])];
      p.tracks.push(bass);
      await page.evaluate((project) => {
        const w = window as any;
        w.state.p = project;
        const tile = document.createElement('canvas');
        tile.width = tile.height = 16;
        tile.getContext('2d').fillRect(0, 0, 16, 16);
        const face = tile.toDataURL();
        w.desktop = {
          textures: async (version: string, ids: string[]) =>
            version === project.gameVersion
              ? Object.fromEntries(
                  ids.filter((id) => id !== 'glowstone').map((id) => [id, [face, face, face]]),
                )
              : {},
        };
        w.engineering();
      }, p);
      assert.equal(await page.inputValue('#eng-layout'), 'snake');
      assert.equal(await page.inputValue('#eng-width'), '48');
      assert.equal(await page.inputValue('#eng-routing'), 'track');
      assert.equal(await page.getAttribute('#eng-support', 'value'), 'stone');
      assert.equal(await page.locator('[data-panel]').count(), 2);
      const issues = page.locator('#eng-issues');
      const shot = async (name: string) => {
        const dir = process.env.RSNOTE_ISSUE_SHOTS;
        if (dir) await page.screenshot({ path: `${dir}/${name}.png` });
      };
      assert.equal(await issues.boundingBox(), null);
      assert.equal(await page.locator('details#eng-issues, #eng-issues summary').count(), 0);
      await page.waitForSelector('#eng-list [data-block=stone] img');
      await shot('empty');
      await page.setViewportSize({ width: 360, height: 620 });
      await page.press('#eng-space', 'Space');
      assert.ok(await page.isChecked('#eng-space'));
      await page.press('#eng-space', 'Space');
      await page.locator('.eng-play').evaluate((el) => el.scrollIntoView({ block: 'center' }));
      assert.ok(
        await page.locator('#engineering').evaluate((el) => el.scrollWidth <= el.clientWidth),
      );
      await shot('phone');
      await page.setViewportSize({ width: 1020, height: 714 });
      assert.equal(await page.textContent('#eng-list [data-block=glowstone]'), '缺图');
      await page.click('#eng-list [data-block=stone]');
      await page.click('#eng-support');
      await page.waitForSelector('[data-support=stone] img');
      assert.equal(await page.locator('#support-menu :is(details, summary)').count(), 0);
      assert.match(await page.textContent('#support-limits-summary'), /保留音色底座/);
      const limits = page.locator('#support-limits .disclosure-toggle');
      assert.equal(await limits.getAttribute('aria-expanded'), 'false');
      await limits.press('Enter');
      await page.waitForSelector('#support-limits-panel');
      await limits.press('Space');
      assert.equal(await limits.getAttribute('aria-expanded'), 'false');
      await page.waitForSelector('#support-limits-panel', { state: 'hidden' });
      assert.equal(await page.locator('[data-support=poplar_log]').count(), 0);
      await page.setViewportSize({ width: 390, height: 670 });
      await page.selectOption('#support-menu select', '混凝土');
      assert.equal(await page.locator('[data-support]:visible').count(), 16);
      await page.click('[data-support=orange_concrete]');
      await limits.click();
      assert.equal(await limits.getAttribute('aria-expanded'), 'true');
      assert.equal(await page.textContent('#support-limits strong'), '替换限制');
      await page.waitForFunction(
        () => !document.querySelector('#support-limits').getAnimations({ subtree: true }).length,
      );
      await shot('support');
      assert.match(await page.textContent('.support-foot strong'), /橙色混凝土/);
      assert.ok(
        await page.locator('#support-menu').evaluate((e) => e.scrollWidth <= e.clientWidth),
      );
      await page.keyboard.press('Escape');
      assert.equal(await page.getAttribute('#eng-support', 'value'), 'stone');
      await page.setViewportSize({ width: 1020, height: 714 });
      await page.click('#eng-support');
      await page.fill('#support-menu input', '红砖');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      assert.equal(await page.getAttribute('[data-support=bricks]', 'aria-pressed'), 'true');
      await page.click('#support-apply');
      assert.match(await page.textContent('#eng-info'), /红砖块/);
      await page.click('#eng-list [data-block=stone]');
      assert.ok(await page.isHidden('#eng-support'));
      await page.click('[data-panel=notes]');
      await page.waitForSelector('#eng-list [data-block=stone] img');
      assert.equal(await page.locator('#eng-list [data-block=note_block] img').count(), 8);
      assert.equal(
        await page.locator('#eng-list [data-block=glowstone]').first().textContent(),
        '缺图',
      );
      await page.selectOption('#eng-routing', 'instrument');
      assert.match(await page.textContent('#eng-lanes'), /底鼓/);
      await page.selectOption('#eng-format', 'json');
      await page.click('#eng-export');
      const exported = await page.evaluate(() => (window as any).exported);
      assert.deepEqual(
        exported.trackNames,
        p.tracks.map((t) => t.name),
      );
      assert.deepEqual(
        [exported.routing, exported.support, exported.width],
        ['instrument', 'bricks', 48],
      );
      await page.selectOption('#eng-routing', 'group');
      assert.equal(await page.locator('#eng-lanes button').count(), 2);
      await page.selectOption('#eng-routing', 'compact');
      await page.selectOption('#eng-layer', '1');
      await page.click('#eng-lanes [data-track="1"]');
      assert.match(await page.textContent('#eng-info'), /低音/);
      assert.equal(await page.inputValue('#eng-layer'), 'all');
      assert.equal(await page.inputValue('#eng-time'), '4');
      await page.fill('#eng-width', '0');
      await page.press('#eng-width', 'Tab');
      assert.ok(await issues.isVisible());
      assert.match(await issues.innerText(), /^错误 · 布线宽度/);
      await shot('error');
      assert.ok(await page.isDisabled('#eng-export'));
      assert.ok(await page.isDisabled('#eng-apply'));
      await page.fill('#eng-width', '7');
      await page.press('#eng-width', 'Tab');
      const warning = '警告 · 请保持整条线路在模拟距离内，沿线跟随试听，远处的音符可能听不到。';
      assert.deepEqual(await issues.locator('p').allInnerTexts(), [
        '警告 · 折返至少需要 9 格宽，已改用直线。',
        warning,
      ]);
      await shot('multiple');
      await page.setViewportSize({ width: 900, height: 540 });
      const layers = await page.locator('.eng-layers').boundingBox();
      const hints = await issues.boundingBox();
      const tabs = await page.locator('.eng-tabs').boundingBox();
      assert.ok(layers.y + layers.height <= hints.y && hints.y + hints.height <= tabs.y);
      assert.ok(tabs.y + tabs.height < 540);
      assert.ok((await page.locator('#eng-list').boundingBox()).height >= 54);
      await shot('narrow');
      // Force overflow independently of the number of warnings generated by this score.
      await issues.evaluate((el) => {
        const item = el.lastElementChild;
        for (let i = 0; i < 6; i++) el.append(item.cloneNode(true));
        el.lastElementChild.append(' · ' + 'long_message_'.repeat(5));
      });
      assert.ok(
        await issues.evaluate(
          (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight > el.clientHeight,
        ),
      );
      assert.deepEqual(await page.locator('.eng-layers').boundingBox(), layers);
      assert.ok((await page.locator('#eng-list').boundingBox()).height >= 54);
      await issues.press('End');
      await page.waitForFunction(() => {
        const el = document.querySelector('#eng-issues');
        return el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      });
      await shot('narrow-end');
      await page.click('[data-panel=materials]');
      await page.selectOption('#eng-layer', '1');
      await page.selectOption('#eng-layer', 'all');
      await page.setViewportSize({ width: 1020, height: 714 });
      await page.selectOption('#eng-layout', 'straight');
      assert.equal(await issues.innerText(), warning);
      assert.equal(await issues.evaluate((el) => el.scrollTop), 0);
      await shot('single');
      assert.ok(await page.isHidden('#eng-width'));
      const settings = () =>
        page.evaluate(() => {
          const p = (window as any).state.p;
          return [p.buildRouting, p.buildSupport, p.buildLayout, p.buildWidth];
        });
      const before = await settings();
      assert.ok(before.every((x) => x == null));
      await page.click('#eng-apply');
      assert.deepEqual(await settings(), ['compact', 'bricks', 'straight', 7]);
      await page.keyboard.press('Escape');
      await page.waitForSelector('#engineering', { state: 'detached' });
      await page.evaluate(() => (window as any).engineering());
      assert.equal(await page.getAttribute('#eng-support', 'value'), 'bricks');
      assert.equal(await page.inputValue('#eng-routing'), 'compact');
      await page.keyboard.press('Escape');
      await page.evaluate(() => (window as any).undo());
      assert.deepEqual(await settings(), before);
      await page.evaluate(() => (window as any).undo(true));
      assert.deepEqual(await settings(), ['compact', 'bricks', 'straight', 7]);
      // The same editor opens the whole audible score directly, even for a large legacy song.
      const { project, expected } = fullScore();
      await page.evaluate((song) => {
        const w = window as any;
        w.state.p = song;
        w.state.range = null;
        w.exported = null;
        w.engineering();
      }, project);
      assert.equal(await page.inputValue('#eng-mode'), 'full');
      assert.match(await page.textContent('#eng-count'), /838 次触发/);
      assert.doesNotMatch(await page.innerText('dialog[open]'), /音符盒上限|保护轨|材料预算/);
      await page.selectOption('#eng-format', 'json');
      await page.click('#eng-export');
      await page.waitForFunction(() => !!(window as any).exported);
      const manifest = await page.evaluate(() => (window as any).exported);
      assert.deepEqual(
        blockEvents(manifest.blocks),
        expected.map(({ id, t, r, i, k }) => [id, t, r, i, k]),
      );
      assert.deepEqual(await page.evaluate(() => (window as any).state.p), project);
      await shot('full-score');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
