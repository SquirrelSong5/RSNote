import { launchElectron } from './headless.ts';
import { grabEdge } from './roll-helpers.ts';
import assert from 'node:assert/strict';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  appendFileSync,
  existsSync,
  readFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { compile } from '../scripts/compile.ts';
import { blank, track, clip, note, uid } from '../domain/score.js';
import { Drafts } from '../native/storage.js';
import { pcm } from '../cli/audio.js';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/keys-'));
console.log(dir);
const profile = join(dir, 'profile');
mkdirSync(profile);
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
const project = {
  ...blank(),
  gameVersion: '26.1.2',
  revision: uid(),
  name: '测试工程',
  stage: [{ t: 39, kind: 'light', level: 7 }],
};
const row = track('测试轨', 1);
row.clips.push(clip(4, 22, [note(6, 1, 15), note(16, 1, 10)]), clip(48, 56, [note(50, 1, 10)]));
const other = track('第二轨', 1);
other.clips.push(clip(30, 36, [note(32, 1, 11)]));
project.tracks = [row, other];
await new Drafts(join(profile, 'drafts')).write({
  format: 'RSNote-prototype-1',
  schema: 1,
  project,
  view: { z: 18, writing: true },
});
const build = process.argv[2] ? resolve(process.argv[2]) : dir;
if (build === dir) {
  copyFileSync('package.json', join(dir, 'package.json'));
  compile(join(dir, '.build'));
}
const log = (...values: unknown[]) => {
  console.log(...values);
  appendFileSync(join(dir, 'evidence.jsonl'), JSON.stringify(values) + '\n');
};
const app = await launchElectron({ source: build, profile });
try {
  const p = await app.firstWindow();
  p.setDefaultTimeout(3500);
  await p.context().setOffline(true);
  await p.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', async (d) => {
    errors.push(d.message());
    await d.dismiss();
  });
  await app.evaluate(
    ({ dialog }, paths) => {
      let i = 0;
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: paths[i++] });
    },
    [join(dir, 'one.rsn'), join(dir, 'two.rsn')],
  );
  const press = (k: string) => p.keyboard.press(k);
  const click = (a: string) => p.click('[data-a="' + a + '"]');
  await click('recent:' + project.id);
  await p.waitForSelector('#grid');
  await p.waitForSelector('#toast', { state: 'hidden' });
  await p.evaluate(async () => {
    for (const event of ['copy', 'cut', 'paste'])
      document.addEventListener(event, (e) => {
        e.preventDefault();
        throw Error('unexpected native clipboard event');
      });
    const session = './session.js',
      audio = './audio.js';
    Object.assign(window, {
      auditState: (await import(session)).state,
      audio: await import(audio),
    });
  });
  const inspect = () =>
    p.evaluate(() => {
      const s = (window as any).auditState,
        q = s.p;
      return {
        history: s.historyList.length,
        future: s.future.length,
        label: s.historyList.at(-1)?.label,
        notes: s.selected.length,
        clips: s.sel.length,
        cursor: s.cursor,
        z: s.z,
        loop: s.loop,
        playing: (window as any).audio.playing,
        data: {
          tracks: q.tracks,
          marks: q.marks,
          stage: q.stage ?? [],
          ref: q.ref?.name ?? !!q.ref,
          shift: q.shift,
        },
      };
    });
  const shot = (name: string) => p.screenshot({ path: join(dir, name + '.png') });
  const drag = async (selector: string, dx: number, ratio = 0.5) => {
    const r = await p.locator(selector).first().boundingBox();
    const x = r.x + r.width * ratio,
      y = r.y + r.height / 2;
    await p.mouse.move(x, y);
    await p.mouse.down();
    await p.mouse.move(x + dx, y, { steps: 10 });
    await p.mouse.up();
  };
  const cycle = async (name: string, edit: () => Promise<unknown>, restore = false) => {
    const before = await inspect();
    await edit();
    const after = await inspect();
    log(name, before.history, after.history, after.label);
    assert.equal(after.history, before.history + 1, name);
    assert.equal(after.future, 0);
    assert.notDeepEqual(after.data, before.data);
    await shot(name);
    for (const key of ['Control+Shift+z', 'Control+y']) {
      for (const [k, target] of [
        ['Control+z', before],
        [key, after],
      ] as const) {
        await press(k);
        await p.waitForFunction(
          (h) => (window as any).auditState.historyList.length === h,
          target.history,
        );
        await p.waitForFunction(
          (ref) => !!(window as any).auditState.p.ref === ref,
          !!target.data.ref,
        );
        const result = await inspect();
        assert.deepEqual(result.data, target.data, name + k);
        assert.equal(result.future, k === 'Control+z' ? 1 : 0);
      }
    }
    appendFileSync(
      join(dir, 'states.jsonl'),
      JSON.stringify({
        name,
        before,
        after,
        passed: ['Ctrl+Z', 'Ctrl+Shift+Z', 'Ctrl+Z', 'Ctrl+Y'],
      }) + '\n',
    );
    if (restore) await press('Control+z');
    return after;
  };
  const grid = await p.locator('#grid').boundingBox();
  const stretch = async (tick: number, dx: number) => {
    const from = await grabEdge(p, await p.locator('[data-tick="' + tick + '"]').getAttribute('data-n'));
    await p.mouse.move(from.x + dx, from.y, { steps: 10 });
    await p.mouse.up();
  };
  const z = (await inspect()).z;
  const keys = p.locator('.pkey');
  const start = await p.locator('[data-midi="60"]').boundingBox();
  const end = await p.locator('[data-midi="64"]').boundingBox();
  const before = await inspect();
  assert.equal(await keys.count(), 128);
  assert.equal(await p.locator('.pkey span:visible').count(), 11);
  await p.mouse.move(start.x + 8, start.y + start.height / 2);
  await p.mouse.down();
  await p.mouse.move(end.x + 8, end.y + end.height / 2, { steps: 12 });
  assert.equal(await p.locator('.pkey.pressed').getAttribute('data-midi'), '64');
  await p.mouse.up();
  assert.equal(await p.locator('.pkey.pressed').count(), 0);
  await p.focus('[data-midi="60"]');
  await press('ArrowUp');
  assert.equal(await p.locator('.pkey:focus').getAttribute('data-midi'), '61');
  await press('Enter');
  assert.deepEqual(await inspect(), before);
  const stroke = async () => {
    await p.mouse.move(grid.x + z * 8.5, start.y + start.height / 2);
    await p.mouse.down();
    await p.mouse.move(grid.x + z * 11.5, end.y + end.height / 2, { steps: 8 });
    assert.equal((await inspect()).data.tracks[0].clips[0].ns.length, before.data.tracks[0].clips[0].ns.length + 1);
  };
  await stroke();
  await press('Escape');
  await p.mouse.up();
  assert.deepEqual(await inspect(), before);
  const placed = await cycle('glide', async () => {
    await stroke();
    await p.mouse.up();
  }, true);
  assert.deepEqual(placed.data.tracks[0].clips[0].ns.map(n => n.t).sort((a,b) => a-b), [6,11,16]);
  await cycle('write', () => p.mouse.click(grid.x + z * 10.5, grid.y + grid.height / 2));
  await cycle('move', () => drag('[data-tick="10"]', z * 2, 0.3));
  await cycle('duration', () => stretch(12, z * 3));
  await cycle('delete', async () => {
    await p.click('[data-tick="12"]');
    await press('Delete');
  });
  await cycle('voice', async () => {
    await click('brush');
    await p.click('#brush-menu [data-voice="2"]');
    await p.focus('[data-a=brush]');
  });
  const locate = async (t: number) => p.click('#ruler', { position: { x: t * z, y: 16 } });
  if (build === dir) {
    await press('Control+a');
    assert.equal((await inspect()).notes, 3);
    await press('Shift+Delete');
    assert.equal((await inspect()).history, 5);
    await press('Escape');
    assert.equal((await inspect()).notes, 0);
    await p.click('[data-tick="6"]');
    await press('Control+c');
    await locate(8);
    const pasted = await cycle('note-paste', () => press('Control+v'), true);
    assert.ok(pasted.data.tracks[0].clips[0].ns.some((n) => n.t === 8));
    await p.click('[data-tick="6"]');
    await cycle('note-duplicate', () => press('Control+d'), true);
    await p.click('[data-tick="6"]');
    await cycle('note-cut', () => press('Control+x'), true);
    await locate(26);
    await cycle('paste-in-gap', () => press('Control+v'), true);
    await locate(6);
    const old = await inspect();
    await press('Control+v');
    assert.deepEqual(await inspect(), old);
    await p.evaluate(() =>
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'm', isComposing: true, bubbles: true }),
      ),
    );
    assert.equal(await p.locator('dialog[open]').count(), 0);
  }
  await click('arrange');
  const first = '.lane[data-r="0"] .clip';
  await p.locator(first).first().hover();
  assert.equal(await p.locator('.move-range').count(), 2);
  await p.keyboard.down('Shift');
  assert.equal(await p.locator('.move-range').count(), 1);
  await p.keyboard.up('Shift');
  assert.equal(await p.locator('.move-range').count(), 2);
  const shifted = await cycle('track-drag', () => drag(first, 2 * z), true);
  assert.deepEqual(shifted.data.tracks[0].clips.map(c => c.a), [6, 50]);
  await cycle('clip-drag', async () => {
    await p.keyboard.down('Shift');
    await drag(first, 2 * z);
    await p.keyboard.up('Shift');
  });
  await p.click('#ruler', { position: { x: 12 * z, y: 16 } });
  await p
    .locator(first)
    .first()
    .click({ position: { x: z * 3, y: 12 } });
  log('split position', (await inspect()).cursor, (await inspect()).clips);
  await cycle('split', () => press(build === dir ? 'Control+k' : 's'), true);
  await press('Escape');
  await p
    .locator(first)
    .first()
    .click({ position: { x: z * 9, y: 12 } });
  await cycle('duplicate', () => press('Control+d'), true);
  await p
    .locator(first)
    .first()
    .click({ modifiers: ['Shift'] });
  if (!(await inspect()).clips)
    await p
      .locator(first)
      .first()
      .click({ modifiers: ['Shift'] });
  const deleted = await cycle('shift-delete', () => press('Shift+Delete'), true);
  if (build === dir) {
    assert.equal(deleted.data.tracks[0].clips[0].a, 30);
    assert.deepEqual(deleted.data.tracks[1], other);
    assert.deepEqual(deleted.data.stage, project.stage);
    await press('Control+a');
    assert.equal((await inspect()).clips, 3);
    const all = await inspect();
    await press('Shift+Delete');
    assert.deepEqual(await inspect(), all);
    await press('Escape');
    await p
      .locator(first)
      .first()
      .click({ modifiers: ['Shift'] });
    await p
      .locator(first)
      .nth(1)
      .click({ modifiers: ['Shift'] });
    const gaps = await inspect();
    assert.equal(gaps.clips, 2);
    await press('Shift+Delete');
    assert.deepEqual(await inspect(), gaps);
    await press('Escape');
    await p
      .locator(first)
      .first()
      .click({ modifiers: ['Shift'] });
    await press('Control+c');
    await locate(10);
    const occupied = await inspect();
    await press('Control+v');
    assert.deepEqual(await inspect(), occupied);
    await locate(26);
    await cycle('clip-paste', () => press('Control+v'), true);
    await p
      .locator(first)
      .first()
      .click({ modifiers: ['Shift'] });
    if (!(await inspect()).clips)
      await p
        .locator(first)
        .first()
        .click({ modifiers: ['Shift'] });
    await cycle('clip-cut', () => press('Control+x'), true);
    await cycle('marker', async () => {
      await press('m');
      await p.fill('#new-marker', '段落');
      await press('Enter');
      await p.waitForSelector('#new-marker', { state: 'hidden' });
    });
  }
  await cycle('reference', async () => {
    await click('menu:0');
    const file = p.waitForEvent('filechooser');
    await p.click('#popup [data-a=import]');
    await (
      await file
    ).setFiles({
      name: 'test.wav',
      mimeType: 'audio/wav',
      buffer: pcm(
        Float32Array.from({ length: 64000 }, (_, i) => 0.2 * Math.sin(i / 12)),
        32000,
      ),
    });
    await p.waitForSelector('#refwave');
  });
  await cycle('align', () => drag('#refwave', z * 2, 0.15));
  if (build === dir) {
    await cycle('fx-add', async () => {
      await p.click('[data-fx-add]');
      await p.click('.fx-editor button[type=submit]');
      await p.waitForSelector('.fx-editor', { state: 'hidden' });
    });
  }
  if (await p.locator('[data-a=stage]').count()) {
    await cycle('stage', async () => {
      await click('stage');
      await p.fill('.stage-t', '43');
      await p.click('#stage [data-cmd=add]');
      const a = await inspect();
      await press('Control+z');
      assert.deepEqual(await inspect(), a);
      await press('Escape');
    });
  } else log('legacy stage entry absent');
  await press('Control+n');
  await p.waitForSelector('#new-name');
  await p.focus('#new-name');
  const prior = await inspect();
  await p.keyboard.type('abc');
  const val = await p.inputValue('#new-name');
  await press('Control+z');
  assert.notEqual(await p.inputValue('#new-name'), val);
  await press('Control+y');
  assert.equal(await p.inputValue('#new-name'), val);
  assert.deepEqual(await inspect(), prior);
  log('input', val, await p.inputValue('#new-name'));
  await press('Escape');
  await p.waitForSelector('dialog', { state: 'hidden' });
  // Closing the dialog may restore focus to a field, where global shortcuts are disabled.
  await p.focus('[data-a="menu:0"]');
  log('focus', await p.evaluate(() => document.activeElement.tagName));
  const file = p.waitForEvent('filechooser');
  await press('Control+o');
  await (await file).setFiles([]);
  log('open dialog');
  await press('Escape');
  for (const key of [
    'Control+a',
    'Control+Shift+a',
    'Control+k',
    'Control+e',
    ...(build === dir ? [] : ['m']),
    'Escape',
    'Control+l',
    'Control+l',
    'Home',
    'End',
    'Home',
    'ArrowRight',
    'ArrowLeft',
    'l',
    'l',
    '=',
    '-',
    'Space',
    'Space',
  ]) {
    const a = await inspect();
    await press(key);
    if (key === 'Space') await p.waitForTimeout(130);
    const { data, ...b } = await inspect();
    assert.deepEqual(data, a.data);
    if (build === dir) {
      if (key === 'Control+Shift+a') assert.equal(b.clips, 0);
      if (key === 'Home') assert.equal(b.cursor, 0);
      if (key === 'End') assert.equal(b.cursor, 56);
      if (key === 'Control+l' || key === 'l') assert.deepEqual(b.loop, a.loop ? null : [0, 56]);
      if (key === 'Space') assert.equal(b.playing, !a.playing);
      if (key === 'ArrowRight') assert.equal(b.cursor, a.cursor + 1);
      if (key === 'ArrowLeft') assert.equal(b.cursor, a.cursor - 1);
      if (key === '=') assert.ok(b.z > a.z);
      if (key === '-') assert.ok(b.z < a.z);
    }
    log(key, b);
  }
  for (const [i, key] of ['Control+s', 'Control+s', 'Control+Shift+s'].entries()) {
    await press(key);
    await p.waitForTimeout(400);
    const files = ['one.rsn', 'two.rsn']
      .filter((f) => existsSync(join(dir, f)))
      .map((f) => [f, readFileSync(join(dir, f)).length]);
    log(i, key, files);
    if (build === dir) assert.equal(files.length, i === 2 ? 2 : 1);
  }
  assert.deepEqual(errors, []);
  log('OK');
} finally {
  await app.close();
}
