import { launchElectron } from './headless.ts';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { blank, track, clip, note, uid } from '../domain/score.js';
import { Drafts } from '../native/storage.js';
import { compile } from '../scripts/compile.ts';
import { pcm } from '../cli/audio.js';
import { unzipSync } from 'fflate';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/effects-'));
console.log(dir);
compile(join(dir, '.build'));
copyFileSync('package.json', join(dir, 'package.json'));
const profile = join(dir, 'profile');
mkdirSync(profile);
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
const project = { ...blank(), revision: uid(), gameVersion: '26.1.2' };
const envelope = {
  format: 'RSNote-prototype-1',
  schema: 1,
  project,
  view: { z: 16, writing: false },
};
await new Drafts(join(profile, 'drafts')).write(envelope);
const app = await launchElectron({ source: dir, profile });
try {
  const p = await app.firstWindow();
  p.setDefaultTimeout(5000);
  const errors: string[] = [];
  p.on('pageerror', (e) => {
    console.log(e.message);
    errors.push(e.message);
  });
  p.on('dialog', async (d) => {
    console.log(d.message());
    errors.push(d.message());
    await d.dismiss();
  });
  const file = join(dir, 'saved.rsn'),
    zip = join(dir, 'stage.zip');
  await app.evaluate(
    ({ dialog }, [file, zip]) => {
      dialog.showSaveDialog = async (...args: any[]) => ({
        canceled: false,
        filePath: args.at(-1).defaultPath.endsWith('.zip') ? zip : file,
      });
    },
    [file, zip],
  );
  const key = (s: string) => p.keyboard.press(s);
  const shot = (s: string) => p.screenshot({ path: join(dir, s + '.png'), animations: 'disabled' });
  const click = (s: string) => p.click(s);
  const load = async (path: string, name: string) => {
    await p.setInputFiles('#file', path);
    await p.waitForFunction(
      (name) =>
        (window as any).s.p.name === name && !document.querySelector<HTMLElement>('#studio').inert,
      name,
    );
  };
  const snapshot = () =>
    p.evaluate(() => {
      const s = (window as any).s;
      return {
        events: s.p.stage ?? [],
        tracks: s.p.tracks,
        history: s.historyList.length,
        z: s.z,
        scroll: s.scroll,
        cursor: s.cursor,
        sel: s.sel,
      };
    });
  await p.setViewportSize({ width: 1360, height: 850 });
  await click('[data-a="recent:' + project.id + '"]');
  // A project without effects starts with the lane collapsed and no restore button on the ruler.
  await p.waitForSelector('#studio:not([hidden]) #ruler');
  assert.equal(await p.locator('.effects, .fx-restore').count(), 0);
  await click('[data-a="menu:2"]');
  await click('#popup [data-a=fxlane]');
  await p.waitForSelector('.fx-strip');
  await p.evaluate(async () => {
    const url = './session.js';
    (window as any).s = (await import(url)).state;
  });
  const strip = p.locator('.fx-strip');
  const hit = p.locator('.fx-hit').first();
  const edit = p.locator('.fx-editor:popover-open');
  const level = edit.locator('[name=level]');
  const apply = () => edit.locator('[type=submit]').click();
  const add = async (t: number) =>
    strip.click({ position: { x: t * (await snapshot()).z, y: 16 } });
  const check = async (before: any, after: any, redo = 'Control+Shift+z') => {
    assert.deepEqual((await snapshot()).events, after);
    await key('Control+z');
    assert.deepEqual((await snapshot()).events, before);
    await key(redo);
    assert.deepEqual((await snapshot()).events, after);
  };
  await add(10);
  assert.equal(await edit.locator('[name=t]').inputValue(), '10');
  await key('Escape');
  assert.equal((await snapshot()).history, 0);
  await add(10);
  await apply();
  const one = [{ t: 10, kind: 'light', level: 8 }];
  await check([], one);
  const drag = async (cancel = false) => {
    const b = await hit.boundingBox();
    await p.mouse.move(b.x + 10, b.y + 10);
    await p.mouse.down();
    await p.mouse.move(b.x + 10 + 5 * (await snapshot()).z + 2, b.y + 10, { steps: 9 });
    if (cancel) await key('Escape');
    await p.mouse.up();
  };
  await drag(true);
  assert.equal((await snapshot()).history, 1);
  await drag();
  const two = [{ ...one[0], t: 15 }];
  assert.equal((await snapshot()).history, 2);
  await check(one, two, 'Control+y');
  await hit.click();
  await level.fill('11');
  await key('Control+z');
  await key('Delete');
  assert.deepEqual((await snapshot()).events, two);
  await level.fill('12');
  await apply();
  const three = [{ ...two[0], level: 12 }];
  await check(two, three);
  await hit.click();
  await key('Delete');
  await check(three, [], 'Control+y');
  assert.deepEqual((await snapshot()).tracks, project.tracks);
  console.log('blank: create, drag, cancel, edit, delete, keyboard undo/redo passed');
  const old = {
    ...blank(),
    name: '星河序曲',
    revision: uid(),
    gameVersion: '26.1.2',
    ref: {
      name: '星河 · 原曲.wav',
      data: pcm(
        Float32Array.from(
          { length: 160000 },
          (_, i) => Math.sin(i / 14) * (0.3 + 0.22 * Math.sin(i / 3600)),
        ),
        16000,
      ).toString('base64'),
    },
    lyrics: [
      [0, '星光落在窗前'],
      [20, '微风吹过山间'],
      [42, '向远方'],
    ],
    stage: ['light', 'spark', 'note', 'pulse', 'light', 'note', 'spark'].map((kind, i) => ({
      kind,
      t: 4 + 8 * i,
      level: 5 + i,
    })),
  };
  old.tracks = Array.from({ length: 15 }, (_, i) => {
    const row = track(['旋律', '和声', '低音', '鼓组'][i] ?? '伴奏 ' + (i + 1), i % 12);
    for (let n = 0; n < 3; n++)
      row.clips.push(
        clip(
          4 + n * 24,
          22 + n * 24,
          Array.from({ length: 8 }, (_, k) =>
            note(4 + n * 24 + k * 2, row.i, 8 + ((k * 3 + i * 2) % 12)),
          ),
        ),
      );
    return row;
  });
  old.stage.push({ kind: 'spark', t: 300, level: 10 });
  const fixture = join(dir, 'legacy.rsn');
  writeFileSync(fixture, JSON.stringify({ ...envelope, project: old }));
  await load(fixture, old.name);
  assert.deepEqual((await snapshot()).events, old.stage);
  const theme = async (mode: string) =>
    p.evaluate((mode) => (document.documentElement.dataset.theme = mode), mode);
  await p.waitForSelector('#toast', { state: 'hidden' });
  for (const mode of ['dark', 'light']) {
    await theme(mode);
    await p.mouse.move(10, 5);
    await shot(mode + '-track');
    await p.locator('.fx-hit').nth(2).click();
    await p.mouse.move(10, 5);
    await shot(mode + '-editing');
    await key('Escape');
  }
  const center = async (i: number) => {
    const b = await p
      .locator('[data-r="' + i + '"] .clip')
      .first()
      .boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const a = await center(0),
    b = await center(1);
  await key('Escape');
  await p.keyboard.down('Control');
  await p.mouse.move(a.x, a.y);
  await p.mouse.down();
  await p.waitForFunction(() => (window as any).s.drag?.kind === 'box');
  await p.mouse.move(b.x + 16, b.y, { steps: 6 });
  await p.mouse.up();
  await p.keyboard.up('Control');
  assert.equal((await snapshot()).sel.length, 2);
  await hit.click();
  await key('Delete');
  await check(old.stage, old.stage.slice(1));
  await key('Control+z');
  assert.deepEqual((await snapshot()).tracks, old.tracks);
  await hit.click();
  await edit.locator('[data-new]').click();
  await apply();
  assert.equal((await snapshot()).events.length, 9);
  await hit.click();
  const list = edit.locator('[aria-label="选择特效"]');
  assert.equal(await list.locator('option').count(), 2);
  await list.selectOption('1');
  await level.fill('15');
  await apply();
  assert.equal((await snapshot()).events[1].level, 15);
  await hit.click();
  await list.selectOption('1');
  await edit.locator('[name=kind]').selectOption('light');
  await apply();
  assert.match(await edit.locator('[role=status]').innerText(), /已有灯光/);
  await key('Escape');
  await hit.click();
  await list.selectOption('1');
  const handle = await edit.locator('[data-move]').boundingBox();
  await p.mouse.move(handle.x + 10, handle.y + 10);
  await p.mouse.down();
  await p.mouse.move(handle.x + 42, handle.y + 10, { steps: 4 });
  await p.mouse.up();
  assert.equal(await edit.locator('[name=t]').inputValue(), '6');
  await apply();
  assert.equal((await snapshot()).events[1].t, 6);
  await key('Control+z');
  assert.equal((await snapshot()).events[1].t, 4);
  for (let i = 0; i < 2; i++) {
    await hit.click();
    await edit.locator('[data-new]').click();
    await apply();
  }
  await hit.click();
  assert.equal(await list.locator('option').count(), 4);
  await key('Escape');
  const saved = await snapshot();
  await key('Control+Shift+s');
  await p.waitForFunction(() =>
    document.querySelector('#session').textContent.includes('已保存'),
  );
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).project.stage, saved.events);
  const prior = await p.evaluate(() => (window as any).s.p.id);
  await p.setInputFiles('#file', file);
  await p.waitForFunction((id) => (window as any).s.p.id !== id, prior);
  assert.deepEqual((await snapshot()).events, saved.events);
  await click('.effects [data-a=stage]');
  await click('#stage [data-cmd=export]');
  await p.waitForFunction(() =>
    document.querySelector('.stage-status').textContent.includes('已导出'),
  );
  const files = unzipSync(readFileSync(zip));
  assert.ok(files['pack.mcmeta']);
  assert.match(
    Object.values(files)
      .map((data) => Buffer.from(data).toString())
      .join('\n'),
    /scoreboard players set #pulse \S+ 8/,
  );
  await key('Escape');
  await click('[data-a=play]');
  await p.waitForFunction(() => (window as any).s.cursor > 2);
  await click('[data-a=play]');
  const aligned = async () => {
    // 平移时各行先整条滑动，停下 0.12 秒内重画归位。
    await p.waitForFunction(() => {
      const rows = [...document.querySelectorAll('#ruler,#refwave,.fx-strip,.laneInner')];
      return new Set(rows.map((r) => r.getBoundingClientRect().left)).size === 1;
    });
    const data = await snapshot();
    const starts = await p
      .locator('#ruler,#refwave,.fx-strip,.laneInner')
      .evaluateAll((rows) => rows.map((r) => r.getBoundingClientRect().left));
    assert.ok(starts.every((v) => v === starts[0]));
    const x = (await p.locator('.fx-strip .headLine').boundingBox()).x;
    assert.ok(Math.abs(x - starts[0] - data.cursor * data.z + data.scroll) < 1);
  };
  await aligned();
  await strip.hover();
  await p.mouse.wheel(100, 100);
  await p.waitForFunction(
    () => (window as any).s.scroll > 0 && document.querySelector('.trackRows').scrollTop > 0,
  );
  await aligned();
  await p.keyboard.down('Control');
  await p.mouse.wheel(0, 100);
  await p.keyboard.up('Control');
  await p.waitForFunction(() => (window as any).s.z < 16);
  await aligned();
  console.log(
    'old project, Ctrl box, same-tick selection, save, reopen, stage ZIP, play, scroll and zoom passed',
  );
  await p.waitForSelector('#toast', { state: 'hidden' });
  await p.evaluate(async () => {
    const url = './timeline.js';
    const { scale, pan } = await import(url);
    pan(-10000);
    scale(4, 0);
    document.querySelector('.trackRows').scrollTop = 0;
  });
  // 连续缩放时标尺下的行最多晚 0.12 秒重画。
  await p.waitForTimeout(200);
  await hit.click();
  assert.equal(await list.locator('option').count(), 5);
  await list.selectOption('3');
  for (const mode of ['dark', 'light']) {
    await theme(mode);
    await p.mouse.move(10, 5);
    await shot(mode + '-dense');
  }
  await list.selectOption('4');
  await edit.locator('[data-remove]').click();
  assert.deepEqual(
    (await snapshot()).events,
    saved.events.filter((_, i) => i !== 4),
  );
  assert.deepEqual((await snapshot()).tracks, old.tracks);
  await key('Control+z');
  await key('End');
  await click('[data-a=play]');
  await p.waitForFunction(() => (window as any).s.cursor > 302);
  await click('[data-a=play]');
  await aligned();
  await key('Home');
  await click('[data-a=write]');
  await p.evaluate(async () => {
    const url = './timeline.js';
    (await import(url)).scale(16, 0);
  });
  await p.waitForTimeout(200);
  const firstNote = p.locator('#grid .tile[data-tick="6"]');
  await firstNote.evaluate((note) => note.scrollIntoView({block:'center'}));
  const start = await firstNote.boundingBox();
  const end = await p.locator('#grid .tile[data-tick="8"]').boundingBox();
  await p.keyboard.down('Control');
  await p.mouse.move(start.x + 5, start.y + 5);
  await p.mouse.down();
  await p.waitForFunction(() => (window as any).s.drag?.kind === 'box');
  await p.mouse.move(end.x + 5, end.y + 5, { steps: 6 });
  await p.mouse.up();
  await p.keyboard.up('Control');
  assert.equal(await p.evaluate(() => (window as any).s.selected.length), 2);
  await click('[data-fx-add]');
  await apply();
  await key('Delete');
  assert.deepEqual((await snapshot()).events, saved.events);
  assert.deepEqual((await snapshot()).tracks, old.tracks);
  assert.deepEqual(errors, []);
  console.log('dense, late playback, writing Ctrl box and keyboard deletion passed');
} finally {
  await app.close();
}
