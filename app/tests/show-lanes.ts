// Run after compile. The hidden adapter isolates Electron, clipboard, audio and native dialogs.
import { launchElectron } from './headless.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Drafts } from '../native/storage.js';
import { rehearsal } from './show-fixture.ts';
import { unzipSync } from 'fflate';

mkdirSync('test-output', { recursive: true });
const profile = mkdtempSync(resolve('test-output/show-lanes-'));
console.log(profile);
const { q, show } = rehearsal();
const project = {
  ...q,
  show,
  lyrics: [
    [0, '试排'],
    [10, '落幕'],
  ],
};
writeFileSync(
  join(profile, 'preferences.json'),
  JSON.stringify({ directory: profile, auto: false }),
);
await new Drafts(join(profile, 'drafts')).write({
  format: 'RSNote-prototype-1',
  schema: 1,
  project,
  view: { z: 16, writing: false },
});
const app = await launchElectron({ profile });
try {
  const p = await app.firstWindow();
  p.setDefaultTimeout(4500);
  const errors: string[] = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', async (d) => {
    errors.push(d.message());
    await d.dismiss();
  });
  const saved = join(profile, 'save.rsn');
  const zip = join(profile, 'visual.zip');
  await app.evaluate(
    ({ dialog }, [file, zip]) => {
      dialog.showSaveDialog = async (...args: any[]) => ({
        canceled: false,
        filePath: args.at(-1).defaultPath.endsWith('.zip') ? zip : file,
      });
    },
    [saved, zip],
  );
  await p.setViewportSize({ width: 1330, height: 850 });
  await p.click('[data-a="recent:' + q.id + '"]');
  const expand = p.locator('[data-layers]');
  await expand.waitFor();
  const shot = (name: string) =>
    p.screenshot({ path: join(process.env.RSNOTE_SHOW_SHOTS || profile, name + '.png') });
  await p.evaluate(async () => {
    const url = './session.js';
    (window as any).s = (await import(url)).state;
  });
  const snapshot = () => p.evaluate(() => (window as any).s.p.show);
  assert.equal(await p.locator('.show-lane').count(), 0);
  await p.click('[data-hide-fx]');
  await p.click('.fx-restore');
  await expand.press('Enter');
  assert.equal(await p.locator('.show-lane').count(), 6);
  await shot('expanded');
  const lane = p.locator('.show-lane').first();
  const bar = lane.locator('[data-life]');
  const move = async (selector: string, dx: number) => {
    const r = await lane.locator(selector).boundingBox();
    await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await p.mouse.down();
    await p.mouse.move(r.x + r.width / 2 + dx, r.y + r.height / 2, { steps: 6 });
    await p.mouse.up();
  };
  await move('[data-life]', 80);
  assert.deepEqual((await snapshot()).layers[0].life, [10, 90]);
  assert.equal((await snapshot()).layers[0].keys[0].t, 50);
  await move('[data-cut=b]', -40);
  assert.deepEqual((await snapshot()).layers[0].life, [10, 85]);
  await lane.locator('[data-visible]').click();
  assert.equal((await snapshot()).layers[0].hidden, true);
  await p.keyboard.press('Control+z');
  assert.equal((await snapshot()).layers[0].hidden, undefined);
  await lane.locator('[data-lock]').click();
  assert.equal(await bar.isDisabled(), true);
  await lane.locator('[data-duplicate]').click();
  assert.equal((await snapshot()).layers.length, 7);
  await p.click('[data-layer-add]');
  await p.fill('[name=moveY]', '1.5');
  await p.click('[data-key-add]');
  await shot('keyframe');
  await p.click('dialog button[type=submit]');
  assert.deepEqual((await snapshot()).layers[7].keys, [{ t: 0, move: [0, 1.5, 0] }]);
  await p.keyboard.press('Control+s');
  await p.waitForFunction(() => !(window as any).s.dirty);
  assert.deepEqual(JSON.parse(readFileSync(saved, 'utf8')).project.show, await snapshot());
  const before = await snapshot();
  await p.setInputFiles('#file', saved);
  await p.waitForFunction((id) => (window as any).s.p.id !== id, q.id);
  assert.deepEqual(await snapshot(), before);
  await p.click('.effects [data-a=stage]');
  await p.click('.stage-layers summary');
  await p.check('.stage-visual');
  await p.check('.stage-lyrics');
  await p.selectOption('.stage-seat', '移动');
  const layers = p.locator('.stage-outputs select');
  await layers.nth(0).selectOption('skip');
  await layers.nth(6).selectOption('skip');
  await layers.nth(1).selectOption('light');
  await layers.nth(2).selectOption('display');
  await shot('stage-export');
  await p.click('#stage [data-cmd=export]');
  await p.waitForFunction(() => document.querySelector('.stage-status').textContent.length > 0);
  assert.match(await p.textContent('.stage-status'), /已导出/);
  const text = Object.entries(unzipSync(readFileSync(zip)))
    .filter(([k]) => k.endsWith('.mcfunction'))
    .map(([, v]) => new TextDecoder().decode(v))
    .join('\n');
  assert.match(text, /minecraft:text_display/);
  assert.match(text, /minecraft:sea_lantern/);
  assert.match(text, /minecraft:glass/);
  assert.deepEqual(errors, []);
  console.log('layers, move, trim, keys, lock, hide, copy, undo and save passed');
} finally {
  await app.close();
}
