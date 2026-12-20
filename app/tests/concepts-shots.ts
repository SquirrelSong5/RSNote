// 精简用户概念的前后对比截图。隐藏离屏 Electron、临时配置、合成工程。
// 用法：在 app 下 node tests/concepts-shots.ts 输出目录
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { launchElectron } from './headless.ts';
import { blank, clip, note, uid } from '../domain/score.js';
import { Drafts, serialize } from '../native/storage.js';
import { Library, registerProject } from '../native/library.js';
import { Preferences } from '../native/preferences.js';

const out = resolve(process.argv[2] ?? 'test-output/concepts');
mkdirSync(out, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'rsnote-concepts-'));
const profile = join(dir, 'profile');
mkdirSync(profile);
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
const score = (name: string) => {
  const project = { ...blank(), revision: uid(), name };
  project.tracks[0].clips.push(clip(0, 80, [note(0, 0, 12), note(20, 0, 16)]));
  return { format: 'RSNote-prototype-1', project };
};
// 一份保存过的文件，离开时还有没保存的修改。
const file = join(dir, '山谷来信.rsn');
writeFileSync(file, serialize(score('山谷来信')));
// AI 或命令行改过一次，历史版本里会有一条「AI 或命令行修改」。
{
  const ops = join(dir, 'ops.json');
  writeFileSync(ops, JSON.stringify([{ op: 'note.add', track: 1, t: 30, midi: 66 }]));
  const revision = JSON.parse(readFileSync(file, 'utf8')).project.revision;
  const edit = spawnSync(process.execPath, ['cli/main.js', 'edit', file, '--in-place', '--revision', revision, '--ops', ops, '--json'],
    { windowsHide: true, encoding: 'utf8', env: { ...process.env, RSNOTE_PROFILE: profile } });
  if (edit.status) throw Error(edit.stdout + edit.stderr);
}
await registerProject(profile, file, '山谷来信');
const drafts = new Drafts(join(profile, 'drafts'));
const library = new Library(profile, drafts, new Preferences(profile, dir));
const [row] = await library.list();
const local = await library.open(row.id);
local.project.tracks[0].clips[0].ns.push(note(40, 0, 19));
local.project.revision = uid();
await drafts.write(local);
// 另一份文件，干净。再一份从没保存过的工程。
const other = join(dir, '雨夜.rsn');
writeFileSync(other, serialize(score('雨夜')));
await registerProject(profile, other, '雨夜');
await drafts.write(score('还没起名的曲子'));

const app = await launchElectron({ profile });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForSelector('#recent button');
  await page.waitForTimeout(300);
  await page.locator('#recent').screenshot({ path: join(out, '工程列表-首页.png') });
  await page.click('#all-projects');
  await page.waitForSelector('#project-list .project-line');
  await page.locator('dialog[open]').screenshot({ path: join(out, '工程列表-全部工程.png') });
  await page.keyboard.press('Escape');
  // 打开有未保存修改的那一行。
  await page.locator('#recent button').filter({ hasText: '山谷来信' }).first().click();
  await page.waitForSelector('#grid');
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(out, '打开后.png') });
  // 历史版本里要有真实的几条：在桌面上改几笔、各保存一次。
  {
    for (const [t, k] of [[48, 21], [56, 23], [64, 14]]) {
      await page.evaluate(async ([t, k]) => {
        const session = './session.js', history = './history.js', score = '../domain/score.js';
        const { state } = await import(session);
        const { update } = await import(history);
        const { note } = await import(score);
        update('写入音符', () => state.p.tracks[0].clips[0].ns.push(note(t, 0, k)));
      }, [t, k]);
      await page.keyboard.press('Control+s');
      await page.waitForFunction(() => /已保存/.test(document.querySelector('#session')?.textContent ?? ''));
      await page.waitForTimeout(1100);
    }
  }
  await page.click('[data-a="menu:0"]');
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(out, '文件菜单.png') });
  if (await page.locator('[data-a="versions"]').count()) {
    await page.click('[data-a="versions"]');
    await page.waitForSelector('dialog[open]');
    await page.waitForSelector('dialog[open] .version-line');
    await page.waitForTimeout(200);
    console.log('history entries', await page.locator('dialog[open] .version-line').count());
    await page.locator('dialog[open]').screenshot({ path: join(out, '历史版本.png') });
    await page.keyboard.press('Escape');
  } else await page.keyboard.press('Escape');
  await page.keyboard.press('Control+,');
  await page.waitForSelector('#preferences');
  await page.locator('#preferences section').first().screenshot({ path: join(out, '设置-工程文件.png') });
  await page.keyboard.press('Escape');
  console.log('screenshots', out);
} finally {
  await app.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
