// Run from app with node tests/sample-overview-ui.ts. Hidden Electron, temporary profile.
// The timbre dialog leads with the current sound; details stay folded.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { blank, clip, keyFor, note, track, uid } from '../domain/score.js';
import { voices } from '../domain/catalog.js';
import { Drafts } from '../native/storage.js';
import { makeSample } from '../native/samples.ts';
import { pcm } from '../cli/audio.js';
import { launchElectron, structureAdvanced } from './headless.ts';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/sample-overview-'));
writeFileSync(join(dir, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
const slots = voices.slice(0, 8).map((v) => v.id);
const samples = [];
for (const [s, id] of slots.entries())
  for (const root of [48, 60, 72])
    samples.push(await makeSample({
      id, root, file: `${id}-${root}.wav`, source: '本机 TimGM6mb.sf2', license: 'GPL-2.0',
      bytes: pcm(Float32Array.from({ length: 2400 }, (_, j) => 0.2 * Math.sin(j * (0.03 + s * 0.01))), 24000),
    }));
const project = { ...blank(), name: '潮汐', revision: uid(), gameVersion: '26.1.2', samples };
project.tracks = [
  { ...track('弦乐', 0), clips: [clip(0, 40, [0, 8, 16].map((t) => note(t, 0, keyFor(60 + t / 4, 0))))] },
  { ...track('弦乐和声', 0), clips: [clip(0, 40, [0, 16].map((t) => note(t, 0, keyFor(55, 0))))] },
  { ...track('低音', 1), clips: [clip(0, 40, [note(0, 1, keyFor(43, 1))])] },
];
await new Drafts(join(dir, 'drafts')).write({ format: 'RSNote-prototype-1', schema: 1, project, view: { z: 25, writing: true } });

const app = await launchElectron({ profile: dir });
try {
  const page = await app.firstWindow();
  await structureAdvanced(page);
  await page.context().setOffline(true);
  page.setDefaultTimeout(9000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.click(`[data-a="recent:${project.id}"]`);
  await page.waitForSelector('#grid');
  await page.click('[data-a=brush]');
  await page.click('dialog [data-a=samples]');
  await page.waitForSelector('#samples');
  assert.equal(await page.innerText('.sample-tools strong'), '8 种乐器换了声音');
  assert.match(await page.innerText('#sample-usage'), /2 条轨道 · 5 个音符 · 「弦乐」、「弦乐和声」/);
  assert.match(await page.innerText('#sample-origin'), /TimGM6mb/);
  assert.ok(await page.isHidden('#sample-root'), 'root and file details stay folded');
  assert.ok(await page.isHidden('#sample-articulation'), 'layer fields stay folded');
  for (const hidden of ['#sample-public', '[data-op=download]', '[data-op=cache]', '#sample-credit'])
    assert.ok(await page.isHidden(hidden), hidden + ' stays in the public catalog fold');
  // 公共目录先选推荐钢琴 Meta Piano。
  assert.match(await page.innerText('#sample-category'), /Meta Piano/);
  await page.screenshot({ path: join(dir, 'samples-first.png') });
  await page.click('#sample-detail .disclosure-toggle');
  await page.waitForSelector('#sample-root', { state: 'visible' });
  await page.screenshot({ path: join(dir, 'samples-detail.png') });
  await page.keyboard.press('Escape');
  await page.click('[data-a=engineering]');
  await page.waitForSelector('#eng-target');
  assert.equal(await page.locator('text=声音明细').count(), 0);
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(dir, 'structure.png') });
  assert.deepEqual(errors, []);
  console.log('sample overview ok', dir);
} finally {
  await app.close();
}
