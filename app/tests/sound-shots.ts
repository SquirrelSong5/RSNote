// 游戏声音设置和轨头的前后对比截图。隐藏离屏静音 Electron、临时配置、合成工程。
// 用法：在 app 下 npm run compile 后 node tests/sound-shots.ts 输出目录
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { launchElectron } from './headless.ts';
import { threeRouteProject } from './playback-circuit-fixture.ts';

const out = resolve(process.argv[2] ?? 'test-output/sound-shots');
mkdirSync(out, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'rsnote-sound-'));
const profile = join(dir, 'profile');
mkdirSync(profile);
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
const fixture = (name: string, project: object) => {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify({ format: 'RSNote-prototype-1', schema: 1, project, view: { z: 16, writing: true } }));
  return path;
};
const project = threeRouteProject();
const current = fixture('current.rsn', project);
const legacy = fixture('legacy.rsn', { ...project, buildSoundScheme: undefined, name: '旧工程' });

const app = await launchElectron({ profile });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.context().setOffline(true);
  await page.locator('#entries [data-a=open]').waitFor();
  const shots = async (prefix: string, path: string) => {
    await page.setInputFiles('#file', path);
    await page.waitForSelector('#grid');
    await page.waitForTimeout(600);
    await page.locator('#trackList').screenshot({ path: join(out, prefix + '-轨头.png') });
    await page.locator('#transport').screenshot({ path: join(out, prefix + '-顶栏.png') });
    await page.click('#transport [data-a=playback-plan]');
    await page.waitForSelector('dialog[open]');
    await page.waitForTimeout(300);
    await page.locator('dialog[open]').screenshot({ path: join(out, prefix + '-游戏声音设置.png') });
    await page.keyboard.press('Escape');
    await page.locator('dialog').waitFor({ state: 'hidden' });
    await page.click('[data-a=brush]');
    await page.waitForSelector('dialog[open]');
    await page.waitForTimeout(300);
    await page.locator('dialog[open]').screenshot({ path: join(out, prefix + '-整轨换音色.png') });
    await page.keyboard.press('Escape');
    await page.locator('dialog').waitFor({ state: 'hidden' });
    await page.click('[data-a=engineering]');
    await page.waitForSelector('#engineering');
    const more = page.locator('#eng-more');
    if (await more.count() && await more.getAttribute('aria-expanded') !== 'true') await more.click();
    await page.waitForSelector('#eng-scheme');
    await page.waitForTimeout(600);
    await page.locator('.eng-sound').screenshot({ path: join(out, prefix + '-结构编辑器声音.png') });
    await page.click('[data-mode-guide=eng-scheme]');
    await page.locator('#hint.mode-tip:popover-open').waitFor();
    await page.waitForTimeout(300);
    await page.locator('#hint').screenshot({ path: join(out, prefix + '-图解.png') });
    await page.keyboard.press('Escape');
    await page.mouse.move(2, 2);
    await page.keyboard.press('Escape');
    await page.locator('dialog').waitFor({ state: 'hidden' });
  };
  await shots('当前工程', current);
  await shots('旧工程', legacy);
  console.log('screenshots', out);
} finally {
  await app.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
