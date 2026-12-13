import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';
import { pcm } from '../cli/audio.js';
import { writeMidi, writeNbs } from '../domain/codecs.js';
import { blank, uid } from '../domain/score.js';

const profile = mkdtempSync(join(tmpdir(), 'rsnote-reference-'));
const app = await _electron.launch({ args: ['.', '--user-data-dir=' + profile] });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  const errors: string[] = [],
    alerts: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let approve = true;
  page.on('dialog', async (d) => {
    if (d.type() === 'alert') alerts.push(d.message());
    if (approve) await d.accept();
    else await d.dismiss();
  });
  const wave = (name: string, seconds: number) => ({
    name,
    mimeType: 'audio/wav',
    buffer: pcm(
      Float32Array.from({ length: 16000 * seconds }, (_, i) => Math.sin(i / 10) * 0.25),
      16000,
    ),
  });
  const file = (name: string, data: string | Uint8Array) => ({
    name,
    mimeType: '',
    buffer: Buffer.from(data),
  });
  const song = wave('山谷.WAV', 1),
    other = wave('小溪.wav', 2);
  const lrc = file('第一版.LRC', '[00:00.10]晚风'),
    second = file('第二版.lrc', '[00:00.20]星光');
  type Input = ReturnType<typeof wave>;
  async function drop(target: string, ...files: Input[]) {
    await page.locator(target).evaluate(
      (el, input) => {
        const dataTransfer = new DataTransfer();
        for (const { name, type, data } of input) {
          const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
          dataTransfer.items.add(new File([bytes], name, { type }));
        }
        for (const event of ['dragover', 'drop'])
          el.dispatchEvent(new DragEvent(event, { bubbles: true, cancelable: true, dataTransfer }));
      },
      files.map((f) => ({ name: f.name, type: f.mimeType, data: f.buffer.toString('base64') })),
    );
    await page.waitForSelector('#studio:not([inert])', { state: 'attached' });
  }
  async function pick(button: string, ...files: Input[]) {
    const chooser = page.waitForEvent('filechooser');
    await page.click(button);
    await (await chooser).setFiles(files);
  }
  async function snapshot() {
    return page.evaluate(async () => {
      const load = (name: string) => import('./' + name + '.js');
      const { state } = await load('session');
      const { audioRef, peaks } = await load('audio');
      return {
        name: state.p.ref?.name,
        lyrics: state.p.lyrics,
        shift: state.p.shift,
        mode: state.mode,
        duration: audioRef?.duration,
        peaks: peaks?.length,
        history: state.historyList.length,
        id: state.p.id,
      };
    });
  }
  const submit = 'dialog [type=submit]';
  const open = async () => {
    await page.click('[data-a="menu:0"]');
    await page.click('#popup [data-a=reference]');
    await page.waitForSelector('#reference-editor');
    assert.equal(await page.innerText('#dialog-title'), '原曲与歌词');
    assert.ok(await page.isDisabled(submit));
  };
  async function apply() {
    await page.click(submit);
    await page.waitForSelector('dialog[open]', { state: 'hidden' });
  }
  await page.waitForSelector('#entries [data-a=import]');
  await pick('#entries [data-a=import]', song);
  assert.equal(await page.inputValue('#new-name'), '山谷');
  await page.keyboard.press('Escape');
  await drop('#home', lrc);
  assert.equal(await page.inputValue('#new-name'), '第一版');
  await page.keyboard.press('Escape');
  await drop('#home', file('损坏.wav', 'bad'), lrc);
  assert.match(alerts.shift() ?? '', /无法导入/);
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await drop('#home', lrc, song);
  assert.equal(await page.inputValue('#new-name'), '山谷');
  await page.click('#game [data-choice="26.1.2"]');
  if (await page.isVisible('#offline')) await page.check('#offline');
  await apply();
  await page.waitForSelector('#refwave');
  assert.equal(await page.innerText('.lyric'), '晚风');
  await page.click('[data-a=shift]');
  await page.fill('#offset', '3');
  await apply();
  const original = await snapshot();
  assert.equal(original.duration, 1);
  assert.equal(original.shift, 3);
  await open();
  assert.match(await page.innerText('#reference-audio'), /保留.*山谷/);
  await drop('dialog', other, second);
  assert.match(await page.innerText('#reference-lrc'), /替换.*晚风.*第二版/);
  await page.click('[data-reset=audio]');
  assert.match(await page.innerText('#reference-audio'), /保留/);
  await pick('[data-pick=audio]', other);
  await apply();
  const replacement = await snapshot();
  assert.equal(replacement.duration, 2);
  assert.equal(replacement.peaks, 200);
  assert.equal(replacement.shift, 0);
  assert.equal(replacement.mode, 'ref');
  assert.equal(replacement.history, original.history + 1);
  assert.equal(await page.innerText('.lyric'), '星光');
  await page.click('[data-a=undo]');
  await page.waitForSelector('.lyric:has-text("晚风")');
  assert.deepEqual(await snapshot(), original);
  await open();
  await drop('dialog', song, other);
  assert.ok(await page.isDisabled(submit));
  await pick('#reference-browse', second, file('损坏.wav', 'bad'));
  await page.click(submit);
  await page.waitForSelector('#reference-editor [role=status]:has-text("无法导入")');
  await page.keyboard.press('Escape');
  assert.deepEqual(await snapshot(), original);

  const project = { ...blank(), revision: uid(), name: '其他工程' };
  const rsn = file('另一份.rsn', JSON.stringify({ format: 'RSNote-prototype-1', project }));
  const notes = [{ i: 0, t: 1, k: 12, r: 0, a: 1 }];
  const mid = file('乐谱.mid', writeMidi(notes, project));
  for (const pair of [
    [song, other],
    [lrc, second],
    [song, file('坏.lrc', 'bad')],
    [rsn, second],
    [mid, song],
    [song, second, lrc],
  ]) {
    await drop('#studio', ...pair);
    assert.match(alerts.shift() ?? '', /无法导入/);
    assert.deepEqual(await snapshot(), original);
  }
  approve = false;
  await drop('#studio', other, second);
  assert.deepEqual(await snapshot(), original);
  approve = true;
  await page.click('[data-a=play]');
  await page.waitForSelector('[data-play=true]');
  await drop('#studio', other, second);
  await page.waitForSelector('[data-play=false]');
  assert.deepEqual(await snapshot(), replacement);
  await page.click('[data-a="mode:mix"]');
  await open();
  await pick('[data-pick=lrc]', lrc);
  await apply();
  assert.deepEqual(await snapshot(), {
    ...replacement,
    mode: 'mix',
    lyrics: original.lyrics,
    history: replacement.history + 1,
  });
  await drop('#studio', song);
  assert.equal((await snapshot()).duration, 1);
  assert.equal(await page.innerText('.lyric'), '晚风');
  await page.click('[data-a="menu:0"]');
  await pick('#popup [data-a=import]', second);
  await page.waitForSelector('.lyric:has-text("星光")');
  assert.equal((await snapshot()).duration, 1);
  for (const score of [mid, file('乐谱.nbs', writeNbs(notes, project))]) {
    await drop('#studio', score);
    await page.waitForSelector('#mapping');
    await page.keyboard.press('Escape');
  }
  await drop('#studio', rsn);
  assert.notEqual((await snapshot()).id, original.id);
  assert.equal((await snapshot()).duration, undefined);
  await page.click('[data-a="menu:0"]');
  await pick('#popup [data-a=import]', second, other);
  await page.waitForSelector('#refwave');
  assert.equal((await snapshot()).duration, 2);
  assert.equal(await page.innerText('.lyric'), '星光');
  await page.click('[data-a=undo]');
  await page.waitForSelector('#refwave', { state: 'hidden' });
  const empty = await snapshot();
  assert.deepEqual(empty.lyrics, []);
  assert.equal(empty.mode, 'rs');
  assert.equal(empty.duration, undefined);
  assert.equal(empty.peaks, undefined);
  await page.click('[data-a=redo]');
  await page.waitForSelector('#refwave');
  assert.equal((await snapshot()).duration, 2);
  assert.equal(await page.innerText('.lyric'), '星光');
  assert.deepEqual([...alerts, ...errors], []);
  console.log('原曲与歌词导入、拖放、撤销与试听校验通过');
} finally {
  await app.close();
}
