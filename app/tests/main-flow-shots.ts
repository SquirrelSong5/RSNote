// 主线第二期的前后对比截图：导入确认卡、只导入录音、放进游戏、新手引导。
// 隐藏离屏 Electron、临时配置、合成的 MIDI 和录音，不碰用户的工程和剪贴板。
// 用法：在 app 下 node tests/main-flow-shots.ts 输出目录 [源码目录]
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { launchElectron } from './headless.ts';
import { sampleProject } from '../domain/sample.js';
import { blank, clip, note, triggers } from '../domain/score.js';
import { writeMidi } from '../domain/codecs.js';

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof launchElectron>>['firstWindow']>>;
const out = resolve(process.argv[2] ?? 'test-output/main-flow-phase2');
const source = resolve(process.argv[3] ?? '.');
mkdirSync(out, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'rsnote-main-flow-'));
const profile = join(dir, 'profile');
mkdirSync(profile);
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));

function wave(seconds: number) {
  const rate = 8000,
    count = rate * seconds,
    data = Buffer.alloc(44 + count * 2);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + count * 2, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++)
    data.writeInt16LE(Math.round(6000 * Math.sin((i * 2 * Math.PI * 440) / rate) * ((i % rate) < rate / 3 ? 1 : 0.2)), 44 + i * 2);
  return data;
}
const project = sampleProject();
const midi = Buffer.from(writeMidi(Array.from(triggers(project, {})), project));
const song = { name: '晴天.mid', type: 'audio/midi', data: midi.toString('base64') };
const short = { ...blank(), name: '小星星' };
short.tracks[0].clips.push(clip(0, 40, [note(0, 0, 12), note(10, 0, 12), note(20, 0, 19), note(30, 0, 19)]));
const tiny = { name: '小星星.mid', type: 'audio/midi', data: Buffer.from(writeMidi(Array.from(triggers(short, {})), short)).toString('base64') };
const audio = { name: '晴天.wav', type: 'audio/wav', data: wave(12).toString('base64') };

async function drop(page: Page, ...files: (typeof song)[]) {
  await page.locator('#home').evaluate((el, input) => {
    const transfer = new DataTransfer();
    for (const { name, type, data } of input)
      transfer.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, { type }));
    for (const event of ['dragover', 'drop'])
      el.dispatchEvent(new DragEvent(event, { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, files);
  await page.waitForSelector('dialog[open]');
  await page.waitForTimeout(500);
}
const dialogShot = (page: Page, name: string) =>
  page.locator('dialog[open]').screenshot({ path: join(out, name + '.png') });

const app = await launchElectron({ profile, source });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.setViewportSize({ width: 1280, height: 800 });
  page.on('dialog', (d) => void d.dismiss());
  await page.waitForSelector('#entries [data-a=import]');

  // 1. MIDI + 原曲：导入确认卡。旧版是两道表单。
  await drop(page, song, audio);
  await dialogShot(page, '01-import');
  if ((await page.innerText('dialog [type=submit]')).includes('下一步')) {
    await page.click('dialog [type=submit]');
    await page.waitForSelector('dialog[open] #game');
    await page.waitForTimeout(300);
    await dialogShot(page, '01-import-step2');
  } else {
    await page.click('#game [data-choice="26.1.2"]');
    await page.waitForTimeout(300);
    await dialogShot(page, '01-import-version');
    await page.click('#import-more .disclosure-toggle');
    await page.waitForTimeout(400);
    await dialogShot(page, '01-import-more');
  }
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { state: 'hidden' });

  // 2. 只导入录音：建好工程后出现「让 AI 扒谱」。
  await drop(page, audio);
  await dialogShot(page, '02-recording');
  if (await page.isVisible('#game [data-choice="26.1.2"]')) await page.click('#game [data-choice="26.1.2"]');
  if (await page.isVisible('#offline')) await page.check('#offline');
  await page.click('dialog [type=submit]');
  await page.waitForSelector('#studio:not([hidden])');
  await page.waitForTimeout(1200);
  if (await page.locator('#transcribe-card').count()) {
    await dialogShot(page, '02-recording-ai');
    await page.keyboard.press('Escape');
  } else await page.screenshot({ path: join(out, '02-recording-studio.png') });

  // 3. 放进游戏：打开示例工程。
  await page.click('[data-a="menu:0"]');
  await page.click('#popup [data-a=home]');
  await page.waitForSelector('#home:not([hidden])');
  await page.click('[data-a=sample]');
  await page.waitForSelector('#grid');
  await page.waitForTimeout(800);
  await page.click('#structure-launch [data-a=engineering]');
  await page.waitForSelector('#engineering');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(out, '03-structure.png') });
  if (await page.locator('#eng-more').count()) {
    await page.click('#eng-more');
    await page.waitForTimeout(1200);
    await page.screenshot({ path: join(out, '03-structure-advanced.png') });
  }
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { state: 'hidden' });

  // 3b. 一首短曲放得进一个结构方块：导出后的三步说明，悬停存档目录看具体路径。
  await page.click('[data-a="menu:0"]');
  await page.click('#popup [data-a=home]');
  await page.waitForSelector('#home:not([hidden])');
  await drop(page, tiny);
  if (await page.isVisible('#game [data-choice="26.1.2"]')) await page.click('#game [data-choice="26.1.2"]');
  if (await page.isVisible('#offline')) await page.check('#offline');
  await page.click('dialog [type=submit]');
  await page.waitForSelector('#project:has-text("小星星")');
  await page.waitForTimeout(600);
  await page.click('#structure-launch [data-a=engineering]');
  await page.waitForSelector('#engineering');
  await page.waitForTimeout(800);
  if (await page.locator('#eng-delivered').count()) {
    // 上一步打开过「进阶」，会被记住；这里收回首屏。
    if ((await page.getAttribute('#eng-more', 'aria-expanded')) === 'true') await page.click('#eng-more');
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
    }, join(dir, '小星星-交付包.zip'));
    await page.click('#eng-export');
    await page.waitForSelector('#eng-delivered:not([hidden])', { timeout: 30000 });
    await page.locator('#eng-delivered .save-folder').hover();
    await page.waitForTimeout(900);
    await page.screenshot({ path: join(out, '03-structure-delivered.png') });
  }
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { state: 'hidden' });

  // 4. 新手引导目录与第一课。
  await page.click('[data-a="menu:3"]');
  await page.click('#popup [data-a=onboarding]');
  await page.waitForSelector('#onboarding-panel');
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, '04-onboarding.png') });
  const first = page.locator('[data-guide="lesson:import"]');
  if (await first.count()) {
    await first.click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(out, '04-lesson-import-1.png') });
    await page.click('[data-guide=sample-import]');
    await page.waitForSelector('dialog[open] #score-import', { timeout: 30000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(out, '04-lesson-import-2.png') });
    if (await page.isVisible('#game [data-choice="26.1.2"]')) await page.click('#game [data-choice="26.1.2"]');
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(out, '04-lesson-import-3.png') });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
  console.log('screenshots', out);
} finally {
  await app.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
