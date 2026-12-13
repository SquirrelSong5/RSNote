import { state } from './session.js';
import { tint } from './instruments.js';

type Note = { id: string; t: number; k: number; i: number };
type Hit = { note: Note; span: number; left: number; right: number };
type Layer = { notes: Note[]; spans: Map<string, number>; ghost: boolean };
const sheets = new WeakMap<Element, { width: number; byPixel: Map<number, Hit>; hits: Hit[] }>();

// Draw only the visible piano roll, never a bitmap as long as the project.
// A pixel shared by multiple notes picks the last painted one. Box selection
// retains all of the notes beneath that pixel.
export function paintOverview(grid: HTMLElement, layers: Layer[], selected: Set<string>) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(grid.clientWidth);
  canvas.height = Math.ceil(state.rowH * 25);
  canvas.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  canvas.setAttribute('aria-hidden', 'true');
  grid.append(canvas);
  const g = canvas.getContext('2d')!;
  const hits: Hit[] = [];
  const byPixel = new Map<number, Hit>();
  const width = canvas.width;
  const colors = new Map<number, string>();
  g.strokeStyle = getComputedStyle(grid).color;
  for (const { notes, spans, ghost } of layers) {
    g.globalAlpha = ghost ? 0.25 : 1;
    for (const n of notes) {
      const span = spans.get(n.id) ?? 1;
      const start = n.t * state.z - state.scroll;
      const left = Math.max(0, Math.floor(start));
      const right = Math.min(
        width,
        Math.max(Math.floor(start) + 1, Math.ceil(start + span * state.z)),
      );
      if (left >= right) continue;
      if (!colors.has(n.i)) colors.set(n.i, tint(n.i));
      g.fillStyle = colors.get(n.i)!;
      const y = (24 - n.k) * state.rowH + 1;
      g.fillRect(left, y, right - left, state.rowH - 2);
      if (ghost) continue;
      const hit = { note: n, span, left, right };
      hits.push(hit);
      for (let x = left; x < right; x++) byPixel.set(n.k * width + x, hit);
      if (selected.has(n.id)) {
        g.strokeRect(left, y, right - left, state.rowH - 2);
      }
    }
  }
  sheets.set(grid, { width, byPixel, hits });
}

export function overviewHit(grid: Element | null, e: MouseEvent) {
  const sheet = grid && sheets.get(grid);
  if (!sheet) return;
  const rect = grid!.getBoundingClientRect();
  const key = 24 - Math.floor((e.clientY - rect.top) / state.rowH);
  return sheet.byPixel.get(key * sheet.width + Math.floor(e.clientX - rect.left));
}

export function noteTarget(el: Element, e: MouseEvent) {
  const tile = el.closest<HTMLElement>('[data-n]');
  if (tile) return tile;
  const hit = overviewHit(el.closest('#grid'), e);
  return hit && { dataset: { n: hit.note.id, span: String(hit.span) } };
}

export function overviewSelection(rect: DOMRect) {
  const grid = document.querySelector('#grid');
  const sheet = grid && sheets.get(grid);
  if (!sheet) return;
  const { left, top } = grid!.getBoundingClientRect();
  return sheet.hits
    .filter((h) => {
      const y = top + (24 - h.note.k) * state.rowH;
      return (
        left + h.right >= rect.left &&
        left + h.left <= rect.right &&
        y + state.rowH >= rect.top &&
        y <= rect.bottom
      );
    })
    .map((h) => h.note.id);
}
