// Run from app with node tests/recording-editor.ts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { blank, clip, midi, note, uid } from '../domain/score.js';
import { validate } from '../domain/validate.js';
import type { Sample } from '../domain/samples.ts';
import { encodeMono } from '../native/samples.ts';
import { Drafts } from '../native/storage.js';
import { compile } from '../scripts/compile.ts';
import { launchElectron, structureAdvanced } from './headless.ts';
import { grabEdge } from './roll-helpers.ts';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/recording-editor-'));
console.log(dir);
const profile = join(dir, 'profile');
mkdirSync(profile);
compile(join(dir, '.build'));
copyFileSync('package.json', join(dir, 'package.json'));
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));

const samples = await Promise.all([12, 13].map(async (k): Promise<Sample> => {
  const raw = await encodeMono(Float32Array.from({ length: 12800 }, (_, i) => Math.sin(i / k) * 0.1), 16000);
  return {
    id: 'harp', root: midi(k, 0), name: '合成测试夹具', file: 'fixture.ogg',
    source: '测试来源', license: '测试', original: raw.toString('base64'),
    ogg: raw.toString('base64'), sha256: createHash('sha256').update(raw).digest('hex'),
    layer: { articulation: 'pizz', velocity: [0.4, 0.6], source: '测试来源' },
    recordedDurationMs: 800,
  };
}));
const timed = await encodeMono(Float32Array.from({ length: 6400 }, (_, i) => Math.sin(i / 14) * 0.1), 16000);
samples.push({
  ...samples[0], file: 'timed.ogg',
  original: timed.toString('base64'), ogg: timed.toString('base64'),
  sha256: createHash('sha256').update(timed).digest('hex'),
  layer: {
    ...samples[0].layer,
    durationMs: [300, 300],
    source: '测试来源 · 录音详情换行测试：以较长的来源说明检查窄屏展开时文件名、力度、适用谱面时值和来源可以完整阅读。',
  },
  recordedDurationMs: 400,
});
for (const articulation of ['pizzicato', 'staccato', 'sustain', 'custom breath']) {
  samples.push({ ...samples[0], layer: { ...samples[0].layer, articulation } });
}
const project = { ...blank(), revision: uid(), gameVersion: '1.21.5', samples };
const written = [note(2, 0, 12), note(6, 0, 13)];
project.tracks[0].clips.push(clip(0, 16, written));
await new Drafts(join(profile, 'drafts')).write({
  format: 'RSNote-prototype-1', schema: 1, project, view: { z: 16, writing: true },
});

const app = await launchElectron({ source: dir, profile });
try {
  const page = await app.firstWindow();
  await structureAdvanced(page);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', async dialog => { errors.push(dialog.message()); await dialog.dismiss(); });
  page.setDefaultTimeout(6000);
  const shot = (name: string) => page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 800, height: 720 });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  const click = (id: string) => page.click('[data-a="' + id + '"]');
  await click('recent:' + project.id);
  const score = () => page.evaluate(async () => {
    const entry = './session.js';
    return (await import(entry)).state.p.tracks[0].clips[0].ns.map(({ articulation, a }) => [articulation ?? null, a]);
  });
  const selection = async (ids = written.map(n => n.id)) => page.evaluate(async ids => {
    const session = './session.js', workspace = './workspace.js';
    (await import(session)).state.selected = ids;
    (await import(workspace)).render();
  }, ids);
  // 界面不再选录音层：旧工程和命令行写入的奏法照样保留、撤销和导出。
  const articulate = (value?: string) => page.evaluate(async value => {
    const history = './history.js', session = './session.js';
    const { state } = await import(session);
    (await import(history)).update('奏法测试夹具', () => {
      for (const n of state.p.tracks[0].clips[0].ns) {
        n.a = .5;
        if (value) n.articulation = value;
        else delete n.articulation;
      }
    });
  }, value);
  await selection();
  assert.equal(await page.locator('footer [data-a=recording]').count(), 0);
  await articulate('pizz');
  assert.deepEqual(await score(), [['pizz', .5], ['pizz', .5]]);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await score(), written.map(n => [null, n.a]));
  await page.keyboard.press('Control+Shift+z');
  assert.deepEqual(await score(), [['pizz', .5], ['pizz', .5]]);
  await selection([]);
  const { x, y } = await grabEdge(page, written[0].id);
  await page.mouse.move(x + 32, y, { steps: 4 });
  await page.mouse.up();
  assert.deepEqual(await page.evaluate(async () => {
    const path = './session.js';
    return (await import(path)).state.p.tracks[0].clips[0].ns[0].tail;
  }), { kind: 'recording', ticks: 3 });
  await page.keyboard.press('Control+z');

  await click('engineering');
  assert.ok(await page.isChecked('#eng-range input[value=vanilla]'));
  assert.equal(await page.inputValue('#eng-format'), 'bundle');
  await page.click('#eng-range label:has(input[value=recordings])');
  assert.equal(await page.locator('#eng-detail').count(),0);
  assert.ok(await page.isHidden('#eng-closeup'));
  await page.click('#eng-range label:has(input[value=hybrid])');
  assert.ok(await page.isHidden('#eng-closeup'));
  await page.click('#eng-range label:has(input[value=recording-heads])');
  assert.ok(await page.isVisible('#eng-closeup'));
  await page.evaluate(() => {
    const started = [];
    Object.assign(window, { recordingStarts: started });
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      started.push({ rate: this.playbackRate.value, duration: this.buffer?.duration, args });
      return Reflect.apply(start, this, args);
    };
  });
  await page.click('#eng-closeup');
  assert.match(await page.innerText('#eng-info'), /原样 · 拨弦 · 谱面自然尾音 · 录音 800 毫秒/);
  await page.waitForFunction(() => (window as any).recordingStarts.length === 1);
  const [playback] = await page.evaluate(() => (window as any).recordingStarts);
  assert.equal(playback.rate, 1);
  assert.equal(playback.args.length, 1);
  assert.ok(Math.abs(playback.duration - .8) < .01);
  assert.equal(await page.locator('#eng-recording-details').count(),0);
  assert.doesNotMatch(await page.innerText('.eng-sound'), /fixture\.ogg|声音明细|测试来源/);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await shot('structure-dark');
  const file = join(dir, 'plan.json');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, file);
  await page.selectOption('#eng-format', 'json');
  await page.click('#eng-export');
  await page.locator('#eng-msg').filter({ hasText: '已导出' }).waitFor();
  const plan = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(plan.sounds.soundMode, 'recordings');
  assert.equal(plan.materials.player_head, 2);
  assert.deepEqual(plan.sounds.events.map(event => event.recording.sha256), samples.slice(0, 2).map(sample => sample.sha256));
  await page.click('#eng-apply');
  await page.keyboard.press('Escape');
  await click('engineering');
  assert.ok(await page.isChecked('#eng-range input[value=recording-heads]'));
  await page.keyboard.press('Escape');
  const saved = join(dir, 'recording.rsn');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, saved);
  await page.keyboard.press('Control+Shift+s');
  await page.evaluate(() => (window.desktop as any).preferences('get'));
  const reopened = validate(JSON.parse(readFileSync(saved, 'utf8'))).project;
  assert.equal(reopened.buildSoundMode, 'recordings');
  assert.deepEqual(reopened.tracks[0].clips[0].ns.map(n => [n.articulation, n.a]), [['pizz', .5], ['pizz', .5]]);
  await selection();
  await articulate();
  assert.deepEqual(await score(), [[null, .5], [null, .5]]);

  await page.evaluate(async extra => {
    const session = './session.js', history = './history.js';
    const { state } = await import(session);
    (await import(history)).update('底座冲突测试夹具', () => {
      const c = state.p.tracks[0].clips[0];
      c.b = 40;
      for (const n of c.ns) n.articulation = 'pizz';
      c.ns.push(...extra);
    });
  }, [
    { ...note(10, 0, 12), a: .5, articulation: 'pizz', tail: { kind: 'recording', ticks: 3 } },
    ...Array.from({ length: 14 }, (_, j) => note(20 + j, j + 1, 12)),
  ]);
  await click('engineering');
  await page.click('#eng-range label:has(input[value=recordings])');
  assert.ok(await page.isHidden('#eng-closeup'));
  assert.ok(await page.isDisabled('#eng-export'));
  await page.locator('#engineering').evaluate(el => { el.scrollTop = 0; });
  await shot('base-conflict');
  assert.equal(await page.locator('#eng-issues .eng-error').count(),1);
  await page.locator('#eng-issues button').filter({ hasText: /没有空闲的底座方块放这段录音.*回到乐谱/ }).click();
  await page.waitForSelector('#engineering', { state: 'detached' });
  await click('engineering');
  await page.click('#eng-range label:has(input[value=hybrid])');
  assert.ok(await page.isVisible('#eng-closeup'));
  assert.ok(await page.isEnabled('#eng-export'));
  await page.locator('#engineering').evaluate(el => { el.scrollTop = 0; });
  await shot('base-conflict-resolved');
  assert.equal(await page.locator('#eng-issues .eng-error').count(),0);
  assert.deepEqual(errors, []);
} finally {
  await app.close();
}
