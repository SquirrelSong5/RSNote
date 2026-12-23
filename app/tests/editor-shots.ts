// 写音界面的截图：深浅两种外观、窄窗口、加宽轨头、力度栏和长音菜单。
// 隐藏离屏 Electron、临时配置和合成工程。用法：在 app 下 node tests/editor-shots.ts [输出目录]
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchElectron } from './headless.ts';
import { blank, clip, keyFor, note, track, uid } from '../domain/score.js';
import { Drafts } from '../native/storage.js';

const out = resolve(process.argv[2] ?? 'test-output/editor-shots');
mkdirSync(out, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'rsnote-editor-shots-'));
writeFileSync(join(dir, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));

function song(scheme: string) {
  const q: any = { ...blank(), name: '暮色列车', gameVersion: '26.1.2', buildSoundScheme: scheme, revision: uid() };
  const line = (name: string, r: number, i: number, notes: [number, number, number, number][]) => {
    const tr: any = track(name, i);
    tr.clips = [clip(0, 320, notes.map(([t, m, len, a]) => ({
      ...note(t, i, keyFor(m, i), a), ...(len > 1 ? { tail: { kind: 'hold', ticks: len } } : {}),
    })))];
    return tr;
  };
  const bars = Array.from({ length: 20 }, (_, j) => j * 16);
  q.tracks = [
    line('主旋律', 0, 0, bars.flatMap((t, j) => [[0, 72, 3, 0.9], [4, 74, 1, 0.6], [6, 76, 2, 0.75], [10, 74, 1, 0.5], [12, [67, 69, 71, 72][j % 4], 4, 1]]
      .map(([d, m, len, a]) => [t + d, m, len, a] as [number, number, number, number]))),
    line('和弦', 1, 1, bars.flatMap((t, j) => [60, 64, 67].map((m) => [t, m - [0, 3, 5, 0][j % 4], 10, 0.5] as [number, number, number, number]))),
    line('低音', 2, 4, bars.flatMap((t, j) => [0, 8].map((d) => [t + d, [36, 33, 31, 36][j % 4], 6, 0.75] as [number, number, number, number]))),
    line('鼓组', 3, 7, bars.flatMap((t) => [0, 4, 8, 12].map((d) => [t + d, 54, 1, d % 8 ? 0.5 : 1] as [number, number, number, number]))),
    line('回声', 4, 5, bars.flatMap((t) => [[t + 6, 88, 1, 0.25], [t + 14, 91, 1, 0.25]] as [number, number, number, number][])),
  ];
  return q;
}
const drafts = new Drafts(join(dir, 'drafts'));
const packed = song('heads'), vanilla = song('vanilla');
vanilla.name = '原声版';
for (const q of [packed, vanilla])
  await drafts.write({ format: 'RSNote-prototype-1', schema: 1, project: q, view: { z: 14, cursor: 12, writing: true } } as any);

const app = await launchElectron({ profile: dir });
const errors: string[] = [];
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.stack ?? e.message));
  page.on('dialog', (d) => void d.dismiss());
  const shot = async (name: string) => {
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(out, name + '.png') });
  };
  const open = async (id: string) => {
    if (await page.isVisible('[data-a=home]')) await page.click('header [data-a=home]');
    await page.click('[data-a="recent:' + id + '"]');
    await page.waitForSelector('#roll-canvas');
    await page.waitForSelector('#toast', { state: 'hidden' });
  };
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(packed.id);
  await shot('01-dark');
  const tile = page.locator('#notes .tile').nth(4);
  await tile.click();
  await shot('02-selected');
  await tile.click({ button: 'right', modifiers: ['Alt'] });
  await shot('03-length-menu');
  await page.keyboard.press('Escape');
  const lane = await page.locator('#velocity-lane').boundingBox();
  await page.mouse.move(lane.x + 20, lane.y + 20);
  await page.mouse.down();
  await page.mouse.move(lane.x + 420, lane.y + lane.height - 14, { steps: 12 });
  await shot('04-velocity-drag');
  await page.mouse.up();
  await page.click('.theme-switch >> visible=true');
  await shot('05-light');
  await page.setViewportSize({ width: 1020, height: 714 });
  await shot('06-narrow-light');
  await page.click('.theme-switch >> visible=true');
  await shot('07-narrow-dark');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.click('[data-a=arrange]');
  await shot('08-arrange');
  await page.click('[data-a=write]');
  const rail = await page.locator('#rail-resize').boundingBox();
  await page.mouse.move(rail.x + 3, 400);
  await page.mouse.down();
  await page.mouse.move(400, 400, { steps: 5 });
  await page.mouse.up();
  await shot('09-wide-rail');
  await page.locator('#rail-resize').press('Home');
  await open(vanilla.id);
  await shot('10-vanilla');
} finally {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
}
if (errors.length) throw Error(errors.join('\n'));
console.log(out);
