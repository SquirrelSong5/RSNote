// 琴卷帘画在画布上，只有写入轨的音符另有不可见元素。这里按界面自己的索引找任意音符。
import type { launchElectron } from './headless.ts';

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof launchElectron>>['firstWindow']>>;

export type Box = { x: number; y: number; width: number; height: number };

/** Client rectangle of any note that is drawn, or null when its track is hidden. */
export function noteBox(page: Page, id: string): Promise<Box | null> {
  return page.evaluate(async (id) => {
    const path = './roll-notes.js';
    const { noteRows, partBox } = await import(path);
    const grid = document.querySelector('#grid').getBoundingClientRect();
    for (const row of noteRows())
      for (const part of [...row.own, ...row.rest])
        if (part.note.id === id) {
          const { left, top, width, height } = partBox(part);
          return { x: grid.left + left, y: grid.top + top, width, height };
        }
    return null;
  }, id);
}

/** Tracks whose notes are drawn. */
export function drawnTracks(page: Page): Promise<number[]> {
  return page.evaluate(async () => {
    const path = './roll-notes.js';
    const { noteRows } = await import(path);
    const tracks = new Set<number>();
    for (const row of noteRows()) for (const part of [...row.own, ...row.rest]) tracks.add(part.r);
    return [...tracks].sort((a, b) => a - b);
  });
}

/** Presses the right edge of a note, which changes its length. */
export async function grabEdge(page: Page, id: string) {
  const b = await noteBox(page, id);
  const point = { x: b.x + b.width - 2, y: b.y + b.height / 2 };
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  return point;
}
