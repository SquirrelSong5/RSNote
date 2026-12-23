import { heard, hits, keyFor, pitch } from '../domain/score.js';
import { inRange, keys, limitedByDefault, rowTop } from './roll-pitch.ts';
import { firstNote, noteRows, partRow, velocityKind, type Part } from './roll-notes.ts';
import { gridLines } from './timeline-layout.ts';
import { trackColor } from './roll-tracks.ts';
import { rollDrag } from './roll-drag.ts';
import { resizePreview, usesRecording } from './note-length.ts';
import { erasing } from './erase.ts';
import { state } from './session.js';

const names = ['bg', 'sharp', 'row', 'octave', 'outside', 'tick', 'ten', 'beat', 'bar', 'rest', 'lit', 'edge',
  'text', 'chosen', 'chosen-gap', 'missing'] as const;
type Palette = Record<(typeof names)[number], string>;
let palette: Palette, paletteKey: unknown;

/** Colours live in editor.css, so both themes and the canvas share one source. */
export function rollPalette(el: HTMLElement): Palette {
  const key = document.documentElement.dataset.theme + '/' + document.styleSheets.length;
  if (palette && paletteKey === key) return palette;
  paletteKey = key;
  // light-dark() only resolves on a real property.
  const probe = document.createElement('i');
  el.after(probe);
  palette = Object.fromEntries(names.map((n) => {
    probe.style.color = 'var(--roll-' + n + ')';
    return [n, getComputedStyle(probe).color];
  })) as Palette;
  probe.remove();
  return palette;
}

/** Sizes the backing store to device pixels. Resizing clears it, so only when needed. */
export function fitCanvas(canvas: HTMLCanvasElement, width: number, height: number) {
  const ratio = devicePixelRatio || 1;
  const w = Math.max(1, Math.round(width * ratio)), h = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const g = canvas.getContext('2d', { alpha: false });
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  return g;
}

function background(g: CanvasRenderingContext2D, c: Palette, width: number, height: number, top: number) {
  const { rowH } = state;
  const inst = state.p.tracks[state.focus].i;
  const limited = limitedByDefault();
  g.fillStyle = c.bg;
  g.fillRect(0, 0, width, height);
  const first = Math.max(0, Math.floor(top / rowH)), last = Math.min(keys, Math.ceil((top + height) / rowH));
  const bands: [string, (m: number) => boolean][] = [
    [c.sharp, (m) => [1, 3, 6, 8, 10].includes(m % 12)],
    ...(limited ? [[c.outside, (m) => !inRange(keyFor(m, inst))] as [string, (m: number) => boolean]] : []),
  ];
  for (const [color, test] of bands) {
    g.fillStyle = color;
    for (let j = first; j < last; j++) if (test(keys - 1 - j)) g.fillRect(0, j * rowH - top, width, rowH);
  }
  for (const [color, test] of [[c.row, (m) => m % 12 !== 0], [c.octave, (m) => m % 12 === 0]] as [string, (m: number) => boolean][]) {
    g.fillStyle = color;
    for (let j = first; j < last; j++) if (test(keys - 1 - j)) g.fillRect(0, (j + 1) * rowH - top - 1, width, 1);
  }
}

export function timeLines(g: CanvasRenderingContext2D, c: Palette, width: number, height: number) {
  for (const { kind, lines } of gridLines(width)) {
    g.fillStyle = c[kind];
    for (const x of lines) g.fillRect(Math.round(x), 0, 1, height);
  }
}

type Batch = { color: string; path: Path2D };
const box = (path: Path2D, x: number, y: number, w: number, h: number) =>
  w > 5 && h > 8 ? path.roundRect(x, y, w, h, 2) : path.rect(x, y, w, h);

/**
 * Draws only the rows and ticks on screen. Neighbours of other tracks melt into
 * one run when they are too narrow to tell apart, so the cost follows the
 * pixels and not the number of notes.
 */
export function paintRoll(canvas: HTMLCanvasElement, width: number, height: number, top: number) {
  const g = fitCanvas(canvas, width, height);
  const c = rollPalette(canvas);
  background(g, c, width, height, top);
  timeLines(g, c, width, height);
  const { z, scroll, rowH } = state;
  const from = scroll / z, to = (scroll + width) / z;
  const rows = noteRows();
  const high = Math.min(keys - 1, keys - 1 - Math.floor(top / rowH)), low = Math.max(0, keys - 1 - Math.floor((top + height) / rowH));
  const h = rowH - 2;
  const gap = Math.min(1.4, z * 0.18);
  const batches = new Map<string, Batch>();
  const batch = (color: string) => {
    let b = batches.get(color);
    if (!b) batches.set(color, (b = { color, path: new Path2D() }));
    return b.path;
  };
  const tick = Math.floor(state.cursor);
  const audible = state.mode === 'ref' ? () => false : (r: number) => heard(r, state.p);
  const lit: Part[] = [];
  const sounding = (p: Part) => p.note.t <= tick && p.end > tick && audible(p.r);

  for (let m = low; m <= high; m++) {
    const list = rows[m].rest;
    const y = rowTop(m) + 1 - top;
    let color = '', start = 0, end = -1;
    const flush = () => {
      if (end > start) box(batch(color), start, y, end - start, h);
      end = -1;
    };
    for (let j = firstNote(list, from); j < list.length && list[j].note.t < to; j++) {
      const p = list[j];
      if (p.end <= from) continue;
      const x = p.note.t * z - scroll, right = x + Math.max(1, p.span * z - gap);
      if (sounding(p)) lit.push(p);
      const tone = state.gallery ? trackColor(p.r) : c.rest;
      if (end >= 0 && tone === color && x - end < (z < 4 ? 1 : 0)) {
        if (right > end) end = right;
        continue;
      }
      if (end >= 0 && right <= end && z < 1) continue;
      flush();
      color = tone;
      start = x;
      end = right;
    }
    flush();
  }
  for (const b of batches.values()) {
    g.fillStyle = b.color;
    g.fill(b.path);
  }

  const own: { p: Part; x: number; y: number; w: number }[] = [];
  const chosen = new Set<string>(state.selected);
  const drag = rollDrag();
  const moving = drag?.moved && !drag.resize ? chosen : undefined;
  const add = (p: Part, dt = 0, dk = 0) => {
    const x = (p.note.t + dt) * z - scroll;
    own.push({ p, x, y: rowTop(partRow(p) + dk) + 1 - top, w: Math.max(1, p.span * z - gap) });
  };
  for (let m = low; m <= high; m++) {
    const list = rows[m].own;
    for (let j = firstNote(list, from); j < list.length && list[j].note.t < to; j++) {
      const p = list[j];
      if (p.end <= from || erasing.has(p.note.id) || moving?.has(p.note.id) || drag?.resize?.n.id === p.note.id && drag.moved) continue;
      add(p);
    }
  }
  if (moving)
    for (const row of rows) for (const p of row.own) if (moving.has(p.note.id)) add(p, drag.dt, drag.dk);
  if (drag?.resize && drag.moved) {
    const { note, ticks } = resizePreview(drag.resize, drag.dt);
    add({ note, r: state.focus, span: ticks, end: note.t + ticks, maxEnd: 0 });
  }
  const tone = trackColor(state.focus);
  const plain = new Path2D(), live = new Path2D(), picked = new Path2D(), marks = new Path2D(), missing = new Path2D();
  let any = false;
  for (const { p, x, y, w } of own) {
    const on = sounding(p);
    box(on ? live : plain, x, y, w, h);
    if (chosen.has(p.note.id)) {
      any = true;
      picked.rect(x, y, w, h);
    }
    if (p.span > 1 && z >= 3 && !usesRecording(p.note)) pulses(marks, p, x, y, w, h);
    if (velocityKind(p) === 'missing') {
      missing.moveTo(x, y);
      missing.lineTo(x + Math.min(w, 8), y);
      missing.lineTo(x, y + Math.min(h, 8));
      missing.closePath();
    }
  }
  g.fillStyle = tone;
  g.fill(plain);
  g.fill(live);
  g.fillStyle = '#ffffff70';
  g.fill(live);
  g.lineWidth = 1;
  g.strokeStyle = c.edge;
  if (z >= 2) g.stroke(plain);
  g.fillStyle = '#0000003d';
  g.fill(marks);
  if (lit.length) {
    const path = new Path2D();
    for (const p of lit) {
      const y = rowTop(partRow(p)) + 1 - top;
      if (y > -rowH && y < height) box(path, p.note.t * z - scroll, y, Math.max(1, p.span * z - gap), h);
    }
    g.fillStyle = c.lit;
    g.fill(path);
  }
  if (rowH >= 13 && z >= 2) {
    g.fillStyle = c.text;
    g.font = '500 ' + Math.min(11, rowH - 4) + 'px Consolas, monospace';
    g.textBaseline = 'middle';
    for (const { p, x, y, w } of own) {
      const label = pitch(p.note.k, p.note.i);
      if (w >= label.length * 6.1 + 5) g.fillText(label, Math.max(x, 0) + 4, y + h / 2 + 1);
    }
  }
  g.fillStyle = c.missing;
  g.fill(missing);
  if (any) {
    g.strokeStyle = c['chosen-gap'];
    g.lineWidth = 4;
    g.stroke(picked);
    g.strokeStyle = c.chosen;
    g.lineWidth = 2;
    g.stroke(picked);
  }
}

/** Where a long note strikes again. Taller marks strike louder. */
function pulses(path: Path2D, p: Part, x: number, y: number, w: number, h: number) {
  const list = hits(p.note, p.span);
  if (list.length < 2 || list[1].offset * state.z < 5) return;
  for (const { offset, level } of list.slice(1)) {
    const left = x + offset * state.z;
    if (left < x + w - 1) path.rect(left, y + h - Math.max(3, h * level), 1.5, Math.max(3, h * level));
  }
}
