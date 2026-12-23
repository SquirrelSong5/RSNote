// 写音画布的帧时间：6 万音符、256 轨的合成工程，平移、缩放、播放各量一段。
// 隐藏离屏 Electron、临时配置，不碰用户的工程。
// 用法：在 app 下 node tests/roll-performance.ts [源码目录]
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchElectron } from './headless.ts';
import { blank, clip, note, track, uid } from '../domain/score.js';
import { Drafts } from '../native/storage.js';

const source = resolve(process.argv[2] ?? '.');
const root = mkdtempSync(join(tmpdir(), 'rsnote-roll-performance-'));
writeFileSync(join(root, 'preferences.json'), JSON.stringify({ directory: root, auto: false }));

function project(name: string, tracks: number, perTrack: number, gap: number, extra = 0) {
  const q = { ...blank(), name, gameVersion: '26.1.2', buildSoundScheme: 'vanilla', revision: uid() } as any;
  q.tracks = Array.from({ length: tracks }, (_, r) => {
    const tr: any = track('声部 ' + (r + 1), r % 7);
    tr.clips = [clip(0, (perTrack + 2) * gap, Array.from({ length: perTrack + (r < extra ? 1 : 0) }, (_, j) =>
      note(j * gap + (r % gap), r % 7, (j * 5 + r * 3) % 25)))];
    return tr;
  });
  return q;
}
const songs = [
  ['普通 · 8 轨 4000 音', project('普通', 8, 500, 4), 14],
  ['大型 · 256 轨 60000 音', project('大型', 256, 234, 12, 96), 14],
  ['大型 · 缩到全曲', project('大型全曲', 256, 234, 12, 96), 0.4],
] as const;
const drafts = new Drafts(join(root, 'drafts'));
for (const [, q, z] of songs)
  await drafts.write({ format: 'RSNote-prototype-1', schema: 1, project: q, view: { z, cursor: 0, writing: true } } as any);

const app = await launchElectron({ profile: root, source });
const rows: Record<string, string | number>[] = [];
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(120000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.setFrameRate(60)));
  for (const [label, q] of songs) {
    await page.click('[data-a="recent:' + q.id + '"]');
    await page.waitForSelector('#grid');
    await page.waitForTimeout(1500);
    for (const kind of ['平移', '缩放', '播放'] as const) {
      const frames = await page.evaluate(async (kind) => {
        const path = './session.js';
        const { state } = await import(path);
        const { toggle, playing } = await import('./audio.js' as string);
        const grid = document.querySelector('#grid')!.getBoundingClientRect();
        const lower = document.querySelector('#lower')!;
        const old = !document.querySelector('#roll-canvas');
        const at = { clientX: grid.left + 400, clientY: lower.getBoundingClientRect().top + 200, bubbles: true, cancelable: true };
        const next = () => new Promise<number>((done) => requestAnimationFrame(done));
        const intervals: number[] = [], work: number[] = [];
        if (kind === '播放') {
          state.cursor = 0;
          state.scroll = 0;
          await toggle();
        }
        // Blocking time per frame, measured by a task queued behind the frame.
        let last = await next();
        const count = kind === '播放' ? 360 : 180;
        for (let j = 0; j < count; j++) {
          const start = performance.now();
          if (kind === '平移') lower.dispatchEvent(new WheelEvent('wheel', { ...at, deltaX: j < 120 ? 40 : -40 }));
          if (kind === '缩放') lower.dispatchEvent(new WheelEvent('wheel', { ...at, deltaY: j % 60 < 30 ? -20 : 20, altKey: old, ctrlKey: !old }));
          document.body.getBoundingClientRect();
          if (kind !== '播放') work.push(performance.now() - start);
          const now = await next();
          intervals.push(now - last);
          last = now;
        }
        if (kind === '播放') await toggle();
        return { intervals: intervals.slice(2), work };
      }, kind);
      const sorted = [...frames.intervals].sort((a, b) => a - b);
      const at = (p: number) => Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))].toFixed(1));
      const work = [...frames.work].sort((a, b) => a - b);
      rows.push({
        工程: label, 操作: kind,
        帧率: Number((1000 / (sorted.reduce((a, b) => a + b, 0) / sorted.length)).toFixed(1)),
        中位: at(0.5), p95: at(0.95), 最长: at(1),
        '超过 20ms': Math.round((sorted.filter((x) => x > 20).length / sorted.length) * 100) + '%',
        ...(work.length ? { '处理中位': Number(work[work.length >> 1].toFixed(1)), '处理 p95': Number(work[Math.floor(work.length * 0.95)].toFixed(1)) } : {}),
      });
      console.log(JSON.stringify(rows.at(-1)));
    }
    await page.click('[data-a=home]');
    await page.waitForSelector('#home:not([hidden])');
  }
} finally {
  await app.close();
  rmSync(root, { recursive: true, force: true });
}
mkdirSync('test-output', { recursive: true });
writeFileSync('test-output/roll-performance.json', JSON.stringify(rows, null, 2));
