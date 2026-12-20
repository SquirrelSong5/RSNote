import { launchElectron, structureAdvanced } from './headless.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Drafts } from '../native/storage.js';
import { blank, clip, note, uid } from '../domain/score.js';
import { unzipSync, strFromU8 } from 'fflate';

mkdirSync('test-output', { recursive: true });
const profile = mkdtempSync(resolve('test-output/intro-'));
console.log(profile);
const project = { ...blank(), name: '片头音色测试', revision: uid(), gameVersion: '26.1.2' };
project.tracks[0].clips.push(
  clip(0, 20, [note(0, 0, 6), note(4, 1, 8), note(8, 0, 10), note(12, 2, 12)]),
);
writeFileSync(
  join(profile, 'preferences.json'),
  JSON.stringify({ directory: profile, auto: false }),
);
const doc = { format: 'RSNote-prototype-1', schema: 1, project, view: { z: 16, writing: false } };
writeFileSync(join(profile, 'intro.rsn'), JSON.stringify(doc));
await new Drafts(join(profile, 'drafts')).write(doc);
const app = await launchElectron({ profile });
try {
  const p = await app.firstWindow();
  await structureAdvanced(p);
  p.setDefaultTimeout(8000);
  const errors: string[] = [];
  p.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  await p.setViewportSize({ width: 1330, height: 850 });
  await p.click('[data-a="recent:' + project.id + '"]');
  await p.click('[data-a="engineering"]');
  const defaultFormat = await p.inputValue('#eng-format');
  assert.notEqual(defaultFormat, 'intro');
  const readProject = () => p.evaluate(async () => {
    const path = './session.js';
    return JSON.stringify((await import(path)).state.p);
  });
  const original = await readProject();
  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = async () => ({ canceled: true, filePath: '' });
  });
  await p.selectOption('#eng-format', 'intro');
  await p.click('#eng-export');
  await p.waitForFunction(() => document.querySelector('#eng-msg')?.textContent.includes('已取消片头导出'));
  assert.equal(await readProject(), original);
  for (const range of ['vanilla', 'extended', 'heads']) {
    await p.click('#eng-range label:has(input[value=' + range + '])');
    const dest = join(profile, range + '.zip');
    await app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
    }, dest);
    await p.selectOption('#eng-format', 'intro');
    await p.click('#eng-export');
    await p.waitForFunction(
      () => !document.querySelector<HTMLButtonElement>('#eng-export').disabled,
    );
    assert.match(await p.innerText('#eng-msg'), /已导出片头 · 3 台/);
    const files = unzipSync(readFileSync(dest));
    const manifest = JSON.parse(strFromU8(files['intro.json']));
    assert.equal(manifest.range, range);
    assert.equal(manifest.stations.length, 3);
    assert.ok(files['intro.nbt'] && files['intro.txt']);
    await p.screenshot({ path: join(profile, range + '.png') });
  }
  await p.keyboard.press('Escape');
  await p.click('[data-a="engineering"]');
  assert.equal(await p.inputValue('#eng-format'), defaultFormat);
  assert.equal(await readProject(), original);
  assert.deepEqual(errors, []);
} finally {
  await app.close();
}
