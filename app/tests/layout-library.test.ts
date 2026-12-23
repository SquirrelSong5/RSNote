import { selectIcons } from './select-icons.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { blank, track, clip, note, uid } from '../domain/score.js';
import { exampleLayout } from '../domain/layout-rule.ts';
import { buildCircuit } from '../domain/circuit.ts';
import { laneIndex, noteIndex, planJSON, planManifest } from '../ui/engineering-data.ts';
import { layoutLibrary } from '../native/layout-library.ts';
import { serialize } from '../native/storage.js';

function song(n: number) {
  return {
    ...blank(),
    revision: uid(),
    gameVersion: '26.1.2',
    name: 'private-song',
    tracks: Array.from({ length: n }, (_, i) => ({
      ...track('private-voice-' + (i + n), i),
      clips: [clip(0, 32, [note(i, i, 7), note(18 + i, i, 9)])],
    })),
  };
}
function isolated(t: import('node:test').TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-library-')),
    old = process.env.RSNOTE_PROFILE;
  process.env.RSNOTE_PROFILE = dir;
  t.after(() => {
    if (old === undefined) delete process.env.RSNOTE_PROFILE;
    else process.env.RSNOTE_PROFILE = old;
    rmSync(dir, { recursive: true, force: true });
  });
  const path = (name: string) => join(dir, name);
  function cli(args: string[], fail = false) {
    const proc = spawnSync(process.execPath, [resolve('cli/main.js'), ...args, '--json'], {
      windowsHide: true,
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        HOME: dir,
        USERPROFILE: dir,
        APPDATA: dir,
        LOCALAPPDATA: dir,
        RSNOTE_PROFILE: dir,
      },
    });
    assert.equal(proc.status, fail ? 1 : 0, proc.stderr + proc.stdout);
    return JSON.parse(fail ? proc.stderr : proc.stdout);
  }
  return { dir, path, cli };
}
test('布局库不跨目录、不隐式覆盖，冲突与损坏均保留原数据', (t) => {
  const { path } = isolated(t),
    rule = exampleLayout();
  const save = (name: string) => layoutLibrary({ action: 'save', name, rule });
  for (const name of ['', '..', '../a', 'c:\\rsnote', 'a/b', 'a:stream', '..／escape', '--json'])
    assert.throws(() => save(name));
  const { revision } = save('Test');
  assert.throws(() => save('Ｔｅｓｔ'));
  assert.throws(() => save(' TEST '));
  const db = path('layouts-v1.json'),
    before = readFileSync(db, 'utf8');
  assert.throws(() =>
    layoutLibrary({
      action: 'replace',
      name: 'Test',
      revision,
      rule: { ...rule, private: 'bad' } as any,
    }),
  );
  writeFileSync(db + '.lock', 'busy');
  assert.throws(() => save('second'));
  assert.equal(readFileSync(db, 'utf8'), before);
  rmSync(db + '.lock');
  save('second');
  assert.throws(() => layoutLibrary({ action: 'delete', name: 'Test', revision }));
  assert.throws(() =>
    layoutLibrary({
      action: 'rename',
      name: 'Test',
      target: 'second',
      revision: layoutLibrary({ action: 'list' }).revision,
    }),
  );
  writeFileSync(db, '{bad');
  assert.throws(() => save('third'));
  assert.equal(readFileSync(db, 'utf8'), '{bad');
});
test('两首合成曲离线跨进程复用、显式映射、快照独立、四向命中与清单一致', (t) => {
  const { cli, path } = isolated(t);
  const lib = (...args: string[]) => cli(['layout', 'library', ...args]);
  for (const n of [2, 4])
    writeFileSync(path(n + '.rsn'), serialize({ format: 'RSNote-prototype-1', project: song(n) }));
  const rule = exampleLayout();
  layoutLibrary({ action: 'save', name: '本地', rule });
  assert.deepEqual(lib('list').names, ['本地']);
  lib('save-as', '本地', '副本');
  lib('rename', '副本', '新名');
  lib('export', '新名', 'rule.json');
  cli(['layout', 'library', 'export', '本地', 'rule.json'], true);
  lib('import', '导入', 'rule.json');
  const apply = (song: string, rule: string, out: string, fail = false) =>
    cli(['layout', 'apply', song, '--rule', rule, '--out', out], fail);
  apply('2.rsn', 'rule.json', 'old.rsn');
  const old = readFileSync(path('old.rsn'), 'utf8');
  lib('map', '新名', '[[3],"*"]', 'mapped.json');
  apply('4.rsn', 'mapped.json', 'new.rsn');
  const mapped = JSON.parse(readFileSync(path('mapped.json'), 'utf8'));
  assert.deepEqual(
    mapped.zones.map((z) => z.tracks),
    [[3], '*'],
  );
  lib('replace', '本地', 'mapped.json', lib('list').revision);
  for (const name of lib('list').names) lib('delete', name);
  assert.equal(layoutLibrary({ action: 'list' }).entries.length, 0);
  assert.equal(readFileSync(path('old.rsn'), 'utf8'), old);
  assert.deepEqual(cli(['layout', 'read', 'old.rsn']), rule);
  assert.doesNotMatch(JSON.stringify(mapped), /private|rsn"|Users|clips|sample/);
  writeFileSync(
    path('bad.json'),
    JSON.stringify({ ...rule, reserved: [{ x: 0, z: 0, width: 48, depth: 48 }] }),
  );
  apply('2.rsn', 'bad.json', 'broken.rsn', true);
  assert.ok(!existsSync(path('broken.rsn')));
  for (const facing of ['east', 'south', 'west', 'north'] as const) {
    const q = JSON.parse(readFileSync(path('new.rsn'), 'utf8')).project;
    q.buildRule.facing = facing;
    const plan = buildCircuit(q);
    assert.equal(
      plan.issues.filter((i) => i.level === 'error').length,
      0,
      JSON.stringify(plan.issues),
    );
    const { notes } = noteIndex(plan.blocks),
      index = laneIndex(plan, notes);
    assert.equal(notes.length, 8);
    for (const b of notes) {
      const lane = index.lanes[index.line(b)];
      assert.equal(lane.z, b.r === 3 ? 2 : 18);
      assert.equal(lane.first.get(b.r).r, b.r);
      assert.ok(index.isBase({ ...b, y: b.y - 1 }));
    }
    const ui = JSON.parse(
      new TextDecoder().decode(planJSON(planManifest(plan, q, { mode: 'full' }))),
    );
    const filename = facing + '.rsn';
    writeFileSync(path(filename), serialize({ format: 'RSNote-prototype-1', project: q }));
    cli(['build', 'plan', filename, '--out', facing + '.json']);
    assert.deepEqual(JSON.parse(readFileSync(path(facing + '.json'), 'utf8')), ui);
  }
});

test(
  '布局库 · 无头真实结构编辑器、切歌、核对、应用和撤销',
  { skip: !process.env.RSNOTE_TEST_CHROME },
  async (t) => {
    const { cli, path } = isolated(t);
    const { build } = await import('esbuild');
    const { launchBrowser, structureAdvanced } = await import('./headless.ts');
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
            const outsideNotationShell = () => { throw Error('Unexpected notation call in layout library test'); };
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
      const page = await browser.newPage({ viewport: { width: 1020, height: 720 } });
      await structureAdvanced(page);
      page.setDefaultTimeout(4000);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('https://localhost/**', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<!DOCTYPE html><dialog></dialog><div id="toast" popover="manual"></div>',
        }),
      );
      await page.exposeFunction('library', layoutLibrary);
      await page.goto('https://localhost/');
      for (const file of ['ui', 'controls', 'choices', 'studio', 'engineering', 'layout-editor'])
        await page.addStyleTag({ content: readFileSync('ui/' + file + '.css', 'utf8') });
      await page.addStyleTag({ content: selectIcons });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });

      async function open(n: number) {
        await page.evaluate((project) => {
          const w = window as any;
          w.state.p = project;
          w.desktop = { textures: async () => ({}), layoutLibrary: w.library };
          w.engineering();
        }, song(n));
        await page.click('#eng-library');
        await page.waitForSelector('#spatial-editor canvas');
        if (n === 2) {
          const spatial = (action: string) => page.click('[data-spatial="' + action + '"]');
          await page.selectOption('#spatial-selected', 'upper');
          assert.match(await page.textContent('.spatial-properties'), /模块高度 · Y = 3/);
          assert.equal(await page.getByLabel('摆放层').inputValue(), '2');
          await page.waitForFunction(() => {
            const canvas = document.querySelector<HTMLCanvasElement>('#spatial-editor canvas');
            if (!canvas.width || !canvas.height) return false;
            return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((v, i) => i % 4 === 3 && v > 180);
          }).catch(error => { throw Error(error.message + '\n' + errors.join('\n')); });
          if (process.env.RSNOTE_LAYOUT_SHOTS)
            await page.screenshot({ path: join(process.env.RSNOTE_LAYOUT_SHOTS, 'spatial-editor.png') });
          const footer = page.locator('#spatial-editor footer');
          for (const dimensions of [{ width: 1020, height: 720 }, { width: 520, height: 670 }]) {
            await page.setViewportSize(dimensions);
            const bounds = await footer.boundingBox();
            const boundsDialog = await page.locator('#spatial-editor').boundingBox();
            assert.ok(bounds.y + bounds.height <= boundsDialog.y + boundsDialog.height + 1);
            for (const action of ['check', 'apply']) {
              const button = footer.locator('[data-spatial=' + action + ']');
              const boundsButton = await button.boundingBox();
              assert.ok(boundsButton.y + boundsButton.height <= boundsDialog.y + boundsDialog.height,
                action + ' must fit at ' + dimensions.width + 'px');
              await button.click({ trial: true });
            }
            if (dimensions.width === 520) {
              await spatial('fit');
              await page.locator('.spatial-work').evaluate(el => {
                el.scrollTop = el.scrollHeight;
                if (!el.scrollTop) throw Error('内容区域不可滚动');
                el.scrollTop = 0;
              });
              if (process.env.RSNOTE_LAYOUT_SHOTS)
                await page.screenshot({ path: join(process.env.RSNOTE_LAYOUT_SHOTS, 'spatial-editor-narrow.png') });
            }
          }
          await page.setViewportSize({ width: 1020, height: 720 });
          await spatial('higher');
          assert.match(await page.textContent('.spatial-diagnostics'), /同高/);
          await spatial('lower');
          assert.doesNotMatch(await page.textContent('.spatial-diagnostics'), /同高/);
          await spatial('copy');
          assert.match(await page.textContent('.spatial-properties'), /模块高度 · Y = 7/);
          await spatial('remove');
          await spatial('blank');
          assert.match(await page.textContent('.spatial-diagnostics'), /需要一个启动按钮/);
          await page.selectOption('#spatial-kind', 'start');
          await spatial('place');
          await page.keyboard.press('Enter');
          assert.match(await page.textContent('.spatial-properties'), /启动按钮/);
          await page.selectOption('#spatial-kind', 'rise');
          await spatial('append');
          assert.match(await page.textContent('.spatial-properties'), /上行阶梯/);
          await page.selectOption('#spatial-kind', 'note');
          await spatial('append');
          assert.match(await page.textContent('.spatial-properties'), /模块高度 · Y = 3/);
          await page.fill('#spatial-name', '立体样稿');
          await spatial('save');
          await page.waitForSelector('#spatial-library option[value=立体样稿]', { state: 'attached' });
          await spatial('example');
          await page.selectOption('#spatial-library', '立体样稿');
          assert.match(await page.textContent('.spatial-diagnostics'), /1 个音符端/);
        }
        await page.click('[data-spatial=legacy]');
        await page.waitForSelector('#ly-map svg');
      }
      const action = (id: string) => page.click('[data-op="' + id + '"]');
      const project = () => page.evaluate(() => (window as any).state.p);
      const shot = async (id: string) => {
        if (process.env.RSNOTE_LAYOUT_SHOTS)
          await page.screenshot({ path: join(process.env.RSNOTE_LAYOUT_SHOTS, id + '.png') });
      };
      await open(2);
      await page.locator('[value=south]').locator('..').click();
      await page.fill('#ly-name', '离线');
      await action('save');
      await page.waitForSelector('#ly-list option[value=离线]', { state: 'attached' });
      assert.equal(cli(['layout', 'library', 'show', '离线']).facing, 'south');
      await action('export');
      assert.deepEqual(await page.evaluate(() => (window as any).exported), exampleWithFacing());
      function exampleWithFacing() {
        return { ...exampleLayout(), facing: 'south' };
      }
      await page.setInputFiles('#ly-file', {
        name: 'layout.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(exampleWithFacing())),
      });
      await page.waitForFunction(() =>
        document.querySelector('#ly-status').textContent.includes('已导入'),
      );
      await page.fill('#ly-name', '副本');
      await action('copy');
      await page.waitForSelector('#ly-list option[value=副本]', { state: 'attached' });
      await page.fill('#ly-name', '改名');
      await action('rename');
      await page.waitForSelector('#ly-list option[value=改名]', { state: 'attached' })
        .catch(async error => { throw Error(error.message + '\n' + await page.textContent('#ly-status')); });
      await action('delete');
      await action('delete');
      await page.waitForSelector('#ly-list option[value=改名]', { state: 'detached' });
      assert.deepEqual(cli(['layout', 'library', 'list']).names, ['立体样稿', '离线']);
      await action('cancel');
      await page.keyboard.press('Escape');
      await page.waitForSelector('#engineering', { state: 'detached' });
      await open(4);
      await page.selectOption('#ly-list', '离线');
      await action('load');
      const endpoint = page.locator('[data-end="0"]');
      const pt = await endpoint.boundingBox();
      await page.mouse.move(pt.x + pt.width / 2, pt.y + pt.height / 2);
      await page.mouse.down();
      await page.mouse.move(pt.x + pt.width / 2, pt.y + pt.height / 2 + 20);
      await page.mouse.up();
      assert.ok(Number(await page.inputValue('[data-field="to:0"]')) > 24);
      await page.fill('#ly-ids', '5');
      await page.check('#ly-check');
      assert.ok(await page.isDisabled('[data-op=apply]'));
      assert.equal((await project()).buildRule, undefined);
      await page.fill('#ly-ids', '4');
      await page.fill('[data-field="width"]', '64');
      await page.fill('[data-field="to:0"]', '26');
      await page.fill('[data-field="z:0"]', '0');
      await page.fill('[data-field="x:0"]', '0');
      await page.check('#ly-check');
      assert.ok(await page.isDisabled('[data-op=apply]'));
      assert.match(await page.textContent('#ly-issues'), /预留/);
      await shot('conflict');
      await page.fill('[data-field="x:0"]', '44');
      assert.equal(await page.isChecked('#ly-check'), false);
      await page.selectOption('#ly-route', 'group');
      await page.check('#ly-check');
      assert.ok(await page.isEnabled('[data-op=apply]'), await page.textContent('#ly-issues'));
      await shot('desktop');
      await page.setViewportSize({ width: 360, height: 640 });
      for (const theme of ['light', 'dark']) {
        await page.evaluate((theme) => (document.documentElement.style.colorScheme = theme), theme);
        await page.locator('#layout-editor').evaluate((e) => (e.scrollTop = 0));
        await shot('narrow-' + theme);
        assert.ok(
          await page.locator('#layout-editor').evaluate((e) => e.scrollWidth <= e.clientWidth),
        );
      }
      await action('apply');
      await page.waitForSelector('#layout-editor', { state: 'detached' });
      const saved = await project();
      assert.equal(saved.buildRule.facing, 'south');
      assert.deepEqual(saved.buildRule.zones[0].tracks, [3]);
      await page.setViewportSize({ width: 1020, height: 714 });
      await page.selectOption('#eng-format', 'json');
      await page.click('#eng-export');
      writeFileSync(path('ui.rsn'), serialize({ format: 'RSNote-prototype-1', project: saved }));
      cli(['build', 'plan', 'ui.rsn', '--out', 'plan.json']);
      assert.deepEqual(
        await page.evaluate(() => (window as any).exported),
        JSON.parse(readFileSync(path('plan.json'), 'utf8')),
      );
      await page.click('#eng-library');
      await page.click('[data-spatial=legacy]');
      await action('reset');
      await action('reset');
      await page.waitForSelector('#layout-editor', { state: 'detached' });
      assert.equal((await project()).buildRule, undefined);
      await page.keyboard.press('Escape');
      await page.evaluate(() => (window as any).undo());
      assert.deepEqual((await project()).buildRule, saved.buildRule);
      await page.evaluate(() => (window as any).undo());
      assert.equal((await project()).buildRule, undefined);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
