import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answerAsk, launchElectron, pickVersion } from './headless.ts';
import { pcm } from '../cli/audio.js';
import { writeMidi, writeNbs } from '../domain/codecs.js';
import { blank, clip, note, uid } from '../domain/score.js';

const profile = mkdtempSync(join(tmpdir(), 'rsnote-reference-'));
console.log(profile);
writeFileSync(
  join(profile, 'preferences.json'),
  JSON.stringify({ directory: profile, auto: false }),
);
const app = await launchElectron({ profile });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  const errors: string[] = [],
    alerts: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', async (d) => {
    alerts.push(d.message());
    await d.dismiss();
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
    await page.waitForSelector('#studio:not([inert]), dialog.ask[open]', { state: 'attached' });
  }
  /** 会换掉已有的原曲或歌词时，软件先问一句。 */
  async function replace(files: Input[], text: RegExp, answer = true) {
    await drop('#studio', ...files);
    await answerAsk(page, text, answer);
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
        bpm: state.p.bpm,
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
  const shot = async (name: string) => {
    await page.screenshot({ path: join(profile, name + '.png') });
  };
  const submit = 'dialog [type=submit]';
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
  await answerAsk(page, /这个文件打不开/);
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await drop('#home', lrc, song);
  assert.equal(await page.inputValue('#new-name'), '山谷');
  assert.equal(await page.innerText('#dialog-title'), '还原「山谷」');
  assert.equal(await page.inputValue('#version-pick'), '');
  assert.ok(await page.isDisabled(submit));
  await pickVersion(page);
  assert.match(await page.inputValue('#version-pick'), /26\.1\.2/);
  if (await page.isVisible('#offline')) await page.check('#offline');
  await page.click(submit);
  // A recording without a score hands over to an AI assistant.
  await page.waitForSelector('dialog[open] #transcribe-card');
  assert.match(await page.innerText('#transcribe-prompt pre'), /「山谷」.*红石音乐.*副歌/);
  // An example, not an order: same wording as the install panel.
  assert.match(await page.innerText('#transcribe-card'), /提示词示例\s*比如，你可以这样跟 AI 说/);
  assert.doesNotMatch(await page.innerText('#transcribe-card'), /发给 AI/);
  assert.equal(await page.inputValue('#transcribe-target'), 'agents');
  await page.waitForSelector('dialog[open] [type=submit]:has-text("安装")');
  await page.click(submit);
  await page.waitForSelector('#transcribe-status:has-text("已装好")');
  assert.equal(await page.innerText(submit), '已安装');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { state: 'hidden' });
  await page.waitForSelector('#refwave');
  assert.equal(await page.innerText('.lyric'), '晚风');
  // 拖波形对齐，轨头写出晚了多少。
  const wavebox = await page.locator('#refwave').boundingBox();
  const zoom = Number(await page.inputValue('#zoom'));
  await page.mouse.move(wavebox.x + 40, wavebox.y + wavebox.height / 2);
  await page.mouse.down();
  await page.mouse.move(wavebox.x + 40 + zoom * 3, wavebox.y + wavebox.height / 2, { steps: 5 });
  await page.mouse.up();
  assert.equal(await page.innerText('.reference .voice'), '晚 0.3 秒');
  const original = await snapshot();
  assert.equal(original.bpm, 100);
  assert.equal(original.duration, 1);
  assert.equal(original.shift, 3);
  await replace([other, second], /原曲换成「小溪\.wav」，歌词换成「第二版\.lrc」/);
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
  // 菜单里直接选文件，按类型自动认。
  await page.click('.reference b', { button: 'right' });
  await pick('#popup [data-a=reference]', file('损坏.wav', 'bad'));
  // 坏文件不问「换掉」，直接说打不开，原来的原曲不动。
  await answerAsk(page, /^这个文件打不开/);
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.deepEqual(await snapshot(), original);
  await drop('#studio', file('损坏.wav', 'bad'), second);
  await answerAsk(page, /^这个文件打不开/);
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.deepEqual(await snapshot(), original);

  const project = { ...blank(), revision: uid(), name: '其他工程', bpm: 87.5 };
  project.tracks[0].clips.push(clip(0, 16, [note(3, 0, 9)]));
  const rsn = file('另一份.rsn', JSON.stringify({ format: 'RSNote-prototype-1', project }));
  const notes = [{ i: 0, t: 1, k: 12, r: 0, a: 1 }];
  const mid = file('乐谱.mid', writeMidi(notes, project));
  for (const pair of [
    [song, other],
    [lrc, second],
    [mid, file('另一份.nbs', 'bad')],
    [rsn, second],
    [mid, song, file('说明.txt', 'bad')],
    [song, second, lrc],
  ]) {
    await drop('#studio', ...pair);
    await page.waitForSelector('#material-choice');
    await page.keyboard.press('Escape');
    assert.deepEqual(await snapshot(), original);
  }
  for (const pair of [
    [mid, file('坏.wav', 'bad'), second],
    [file('坏.mid', 'bad'), song],
  ]) {
    await drop('#studio', ...pair);
    await answerAsk(page, /这个文件打不开/);
    assert.deepEqual(await snapshot(), original);
  }
  await replace([other, second], /原曲换成/, false);
  assert.deepEqual(await snapshot(), original);
  await page.click('[data-a=play]');
  await page.waitForSelector('[data-play=true]');
  await replace([other, second], /原曲换成/);
  await page.waitForSelector('[data-play=false]');
  assert.deepEqual(await snapshot(), replacement);
  await page.click('[data-a="mode:mix"]');
  await page.click('.reference b', { button: 'right' });
  await pick('#popup [data-a=reference]', lrc);
  await answerAsk(page, /^歌词换成「第一版\.LRC」/);
  await page.waitForSelector('.lyric:has-text("晚风")');
  assert.deepEqual(await snapshot(), {
    ...replacement,
    mode: 'mix',
    lyrics: original.lyrics,
    history: replacement.history + 1,
  });
  await replace([song], /原曲换成/);
  assert.equal((await snapshot()).duration, 1);
  assert.equal(await page.innerText('.lyric'), '晚风');
  await page.click('[data-a="menu:0"]');
  await pick('#popup [data-a=import]', second);
  await answerAsk(page, /歌词换成/);
  await page.waitForSelector('.lyric:has-text("星光")');
  assert.equal((await snapshot()).duration, 1);
  for (const score of [mid, file('乐谱.nbs', writeNbs(notes, project))]) {
    await drop('#studio', score);
    await page.waitForSelector('#mapping');
    await shot(score.name.endsWith('.mid') ? 'midi' : 'nbs');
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
  project.tracks.push({ ...project.tracks[0], name: '伴奏' });
  const score = file(
    '夏日来信.midi',
    writeMidi([...notes, { i: 3, t: 5, k: 10, r: 1, a: 0.8 }], project),
  );
  const tracks = () =>
    page.evaluate(async () => {
      const load = (name: string) => import('./' + name + '.js');
      const { state } = await load('session');
      return state.p.tracks;
    });
  const baseline = await snapshot(),
    before = await tracks();
  await drop('#studio', score, other, song, lrc);
  await shot('choice');
  await page.selectOption('#material-choice [aria-label=原曲]', '1');
  await page.click(submit);
  await page.waitForSelector('#material-shift');
  assert.match(await page.innerText('#score-import'), /山谷/);
  await page.keyboard.press('Escape');
  assert.deepEqual(await snapshot(), baseline);
  await drop('#studio', score, lrc);
  assert.equal(await page.locator('#material-shift').count(), 0);
  assert.match(await page.innerText('#material-line'), /晚风/);
  await page.keyboard.press('Escape');
  await page.click('[data-a="menu:0"]');
  await shot('file-menu');
  await pick('#popup [data-a=import]', lrc, score, song);
  await page.waitForSelector('dialog[open] #material-shift');
  const rows = page.locator('#mapping label input');
  await rows.nth(1).press('Space');
  assert.equal(await rows.nth(1).isChecked(), false);
  assert.equal(
    await page.locator('#material-all').evaluate((e: HTMLInputElement) => e.indeterminate),
    true,
  );
  await page.locator('#mapping select').nth(1).selectOption('4');
  assert.equal(await rows.nth(1).isChecked(), false);
  await page.locator('#material-all').press('Space');
  assert.equal(await page.locator('#mapping input:checked').count(), 2);
  await page.locator('#mapping label').last().click();
  await page.locator('#mapping select').first().selectOption('2');
  await page.locator('#score-import .segmented label').last().click();
  assert.equal(await page.isChecked('#adapt-import'), false);
  assert.equal(await page.locator('#mapping input:checked').count(), 1);
  await page.fill('#material-shift', '-1');
  assert.match(await page.getAttribute('#material-wave', 'transform'), /translate\(-/);
  await page.fill('#material-shift', '2');
  assert.equal(
    await page.getAttribute('#material-wave', 'transform'),
    'translate(80 0) scale(0.625 1)',
  );
  await page.click('#material-listen');
  await page.waitForSelector('#material-listen:has-text("停止")');
  await page.waitForFunction(
    () => Number((document.querySelector('#material-position') as HTMLInputElement).value) > 1,
  );
  await shot('mixed');
  await page.click('#material-listen');
  await page.setViewportSize({ width: 480, height: 660 });
  assert.ok(await page.locator('dialog .dbody').evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shot('narrow');
  await page.setViewportSize({ width: 1100, height: 760 });
  await apply();
  const result = await snapshot(),
    after = await tracks();
  assert.equal(result.history, baseline.history + 1);
  assert.equal(baseline.bpm, 87.5);
  assert.equal(result.bpm, baseline.bpm);
  assert.equal(result.shift, 2);
  assert.equal(result.duration, 1);
  assert.deepEqual(result.lyrics, original.lyrics);
  assert.deepEqual(after.slice(0, -1), before);
  assert.equal(after.at(-1).i, 2);
  const added = after.at(-1).clips[0].ns[0];
  assert.deepEqual([added.t, added.source.time, added.source.midi], [1, 1, 66]);
  await page.click('[data-a=undo]');
  await page.waitForSelector('.lyric:has-text("星光")');
  assert.deepEqual(await tracks(), before);
  await shot('undo');
  assert.equal((await snapshot()).duration, baseline.duration);
  assert.equal((await snapshot()).shift, baseline.shift);
  await page.click('[data-a=redo]');
  await page.waitForSelector('.lyric:has-text("晚风")');
  assert.deepEqual(await tracks(), after);
  await drop('#studio', score, song);
  assert.equal(await rows.first().isChecked(), false);
  assert.equal(await rows.last().isChecked(), true);
  await shot('duplicate');
  await page.keyboard.press('Escape');
  assert.deepEqual(await tracks(), after);
  const path = join(profile, 'mixed.rsn');
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
  }, path);
  await page.click('[data-a="menu:0"]');
  await page.click('#popup [data-a=saveas]');
  await page.getByText('已保存').first().waitFor({ state: 'attached' });
  await drop('#studio', file('混合重开.rsn', readFileSync(path)));
  assert.notEqual((await snapshot()).id, result.id);
  assert.equal((await snapshot()).bpm, baseline.bpm);
  assert.deepEqual(await tracks(), after);
  assert.equal((await snapshot()).shift, 2);
  assert.equal((await snapshot()).duration, 1);
  assert.deepEqual((await snapshot()).lyrics, result.lyrics);
  await shot('reopen');
  const saved = JSON.parse(readFileSync(path, 'utf8')).project;
  const proposal = file(
    '改动.rsnp',
    JSON.stringify({
      format: 'RSNote-proposal-1',
      revision: saved.revision,
      track: 1,
      ids: [after[1].clips[0].ns[0].id],
      shift: 1,
    }),
  );
  await drop('#studio', proposal);
  await shot('proposal');
  await page.click('[data-a=discard]');
  assert.deepEqual(await tracks(), after);
  await drop('#studio', proposal, song);
  await page.waitForSelector('#material-choice');
  await page.keyboard.press('Escape');
  assert.deepEqual(await tracks(), after);

  await page.click('[data-a=home]');
  await page.waitForSelector('#home');
  const nbs = file('春日.nbs', writeNbs(notes, project));
  // 一张卡：文件、名字、要自己选的版本，还有收起来的音轨调整。
  await drop('#home', nbs, song, lrc);
  assert.equal(await page.inputValue('#new-name'), '春日');
  assert.equal(await page.innerText('#dialog-title'), '还原「春日」');
  assert.equal(await page.inputValue('#version-pick'), '');
  assert.ok(await page.isDisabled(submit));
  assert.equal(await page.isVisible('#mapping'), false);
  await shot('new');
  await page.keyboard.press('Escape');
  await drop('#home', nbs, song, lrc);
  await pickVersion(page);
  if (await page.isVisible('#offline')) await page.check('#offline');
  await apply();
  assert.equal((await tracks()).length, 1);
  assert.equal((await snapshot()).bpm, 100);
  assert.equal((await snapshot()).duration, 1);
  assert.deepEqual((await snapshot()).lyrics, result.lyrics);
  await page.click('[data-a=home]');
  await page.waitForSelector('#home');
  await drop('#home', mid, song, lrc);
  await pickVersion(page);
  if (await page.isVisible('#offline')) await page.check('#offline');
  await page.click('#import-more .disclosure-toggle');
  await page.waitForSelector('#mapping label', { state: 'visible' });
  await page.locator('#mapping label input').uncheck();
  assert.ok(await page.isDisabled(submit));
  assert.match(await page.innerText('#asset-status'), /至少选一条音轨/);
  await page.locator('#mapping label input').check();
  await apply();
  await page.waitForSelector('#refwave');
  assert.equal((await snapshot()).bpm, 120);
  const fresh = (await tracks())[0].clips[0].ns[0];
  assert.deepEqual([fresh.t, fresh.k, fresh.source.time, fresh.source.midi], [1, 12, 1, 66]);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')).project.tracks, after);
  assert.deepEqual([...alerts, ...errors], []);
  console.log('导入素材菜单、拖放、试听对齐、选轨配器、撤销重做与重开校验通过');
} finally {
  await app.close();
}
