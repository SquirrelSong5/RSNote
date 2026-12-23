import { state } from './session.js';
import { $, dlg } from './dom.js';
import { renderViewport } from './workspace.js';
import { scrollTime } from './timeline.js';
import { clearDrop } from './palette.js';
import { takeBack } from './history.js';
import { moveNotes } from './selection.js';
import { prepareResize, endResize } from './note-length.ts';
import { preview } from './audio.js';
import { findParts } from './roll-notes.ts';

type Point = { clientX: number; clientY: number };
type Drag = {
  kind: 'notes' | 'resizeNote';
  resize?: ReturnType<typeof prepareResize>;
  area: HTMLElement;
  id: number;
  project: object;
  revision: string;
  selection: string[];
  track: number;
  start: Point;
  point: Point;
  tick: number;
  row: number;
  scroll: number;
  top: number;
  zoom: number;
  browsed: boolean;
  moved: boolean;
  /** Written by this very press, so writing and moving undo together. */
  placed: boolean;
  dt: number;
  dk: number;
};

let frame = 0;
let lastTime = 0;
let verticalRemainder = 0;

export function rollDrag(): Drag | undefined {
  const d = state.drag;
  if (d?.kind === 'notes' || d?.kind === 'resizeNote') return d;
}

function viewport(area: HTMLElement) {
  const grid = $('#grid').getBoundingClientRect();
  const box = area.getBoundingClientRect();
  return {
    left: grid.left,
    right: Math.min(grid.right, box.left + area.clientWidth),
    top: box.top,
    bottom: box.top + area.clientHeight,
    gridTop: grid.top,
  };
}

function coordinates(point: Point, area: HTMLElement) {
  const { left, right, top, bottom, gridTop } = viewport(area);
  const x = Math.min(right, Math.max(left, point.clientX));
  const y = Math.min(bottom - 0.001, Math.max(top, point.clientY));
  return { tick: (x - left + state.scroll) / state.z, row: (y - gridTop) / state.rowH };
}

export function beginRollDrag(e: PointerEvent, resizeId?: string, placed = false) {
  if (!e.isPrimary || state.drag) return;
  const area = document.querySelector<HTMLElement>('#lower');
  const { tick, row } = coordinates(e, area);
  const resize = resizeId ? prepareResize(resizeId) : undefined;
  const point = { clientX: e.clientX, clientY: e.clientY };
  const d: Drag = {
    kind: resize ? 'resizeNote' : 'notes',
    resize,
    area,
    id: e.pointerId,
    project: state.p,
    revision: state.p.revision,
    selection: state.selected,
    track: state.focus,
    start: point,
    point,
    tick,
    row,
    scroll: state.scroll,
    top: area.scrollTop,
    zoom: state.z,
    browsed: false,
    moved: false,
    placed,
    dt: 0,
    dk: 0,
  };
  state.drag = d;
  // The viewport survives redraws, even when the original note leaves the grid.
  area.setPointerCapture(e.pointerId);
}

function valid(d: Drag) {
  return (
    state.writing &&
    !d.area.hidden &&
    d.area.isConnected &&
    !dlg.open &&
    !state.trial &&
    !$('#studio').hidden &&
    state.p === d.project &&
    state.p.revision === d.revision &&
    state.focus === d.track &&
    state.selected === d.selection
  );
}

export function syncRollDrag() {
  const d = rollDrag();
  if (!d) return false;
  if (!valid(d)) {
    finish(d, undefined, false);
    return false;
  }
  d.browsed ||= d.scroll !== state.scroll || d.top !== d.area.scrollTop || d.zoom !== state.z;
  if (!d.moved) return false;
  const { tick, row } = coordinates(d.point, d.area);
  const dt = Math.round(tick - d.tick);
  const dk = d.resize ? 0 : -Math.round(row - d.row);
  if (d.dt === dt && d.dk === dk) return false;
  if (d.dk !== dk && d.selection.length === 1) {
    const [h] = findParts(d.selection);
    if (h) preview(h.note.i, h.note.k + dk);
  }
  d.dt = dt;
  d.dk = dk;
  return true;
}

function edgeSpeed(p: number, start: number, end: number) {
  const band = Math.min(36, (end - start) / 3);
  if (p < start + band) return -Math.min(1, (start + band - p) / band);
  if (p > end - band) return Math.min(1, (p - end + band) / band);
  return 0;
}

function edge(d: Drag) {
  const { left, right, top, bottom } = viewport(d.area);
  const { clientX: x, clientY: y } = d.point;
  // Stay captured outside the grid, but stop scrolling when the pointer leaves the viewport.
  if (x < left || x >= right || y < top || y >= bottom) return { x: 0, y: 0 };
  return { x: edgeSpeed(x, left, right), y: d.resize ? 0 : edgeSpeed(y, top, bottom) };
}

function stopFrame() {
  cancelAnimationFrame(frame);
  frame = lastTime = verticalRemainder = 0;
}

function step(now: number) {
  frame = 0;
  const d = rollDrag();
  if (!d || !valid(d) || !d.area.hasPointerCapture(d.id)) return finish(d);
  const speed = edge(d);
  const dt = lastTime ? Math.min(32, now - lastTime) : 16;
  lastTime = now;
  const top = d.area.scrollTop;
  const maxTop = d.area.scrollHeight - d.area.clientHeight;
  const dy = speed.y * dt * 0.8;
  const canScrollY = dy < 0 ? top > 0 : dy > 0 && top < maxTop;
  if (canScrollY) {
    const next = Math.max(0, Math.min(maxTop, top + dy + verticalRemainder));
    d.area.scrollTop = next;
    verticalRemainder = next - d.area.scrollTop;
  } else verticalRemainder = 0;
  const dx = speed.x * dt;
  const scrolledX = dx !== 0 && scrollTime(dx);
  if (scrolledX || syncRollDrag()) renderViewport();
  if (scrolledX || canScrollY) frame = requestAnimationFrame(step);
  else stopFrame();
}

function move(e: PointerEvent, d: Drag) {
  d.point = { clientX: e.clientX, clientY: e.clientY };
  if (!d.moved) {
    const dx = e.clientX - d.start.clientX;
    const dy = d.resize ? 0 : e.clientY - d.start.clientY;
    if (Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    state.followPlayhead = false;
  }
  if (syncRollDrag() || d.resize) renderViewport();
  const speed = edge(d);
  if (speed.x || speed.y) {
    if (!frame) frame = requestAnimationFrame(step);
  } else stopFrame();
}

function finish(d?: Drag, e?: PointerEvent, redraw = true) {
  stopFrame();
  if (!d) return;
  const commit = e && valid(d);
  if (commit) {
    d.point = { clientX: e.clientX, clientY: e.clientY };
    syncRollDrag();
  }
  state.drag = null;
  if (d.area.hasPointerCapture(d.id)) d.area.releasePointerCapture(d.id);
  clearDrop();
  if (commit && d.resize && (d.moved || !d.browsed)) {
    return endResize(d.resize, d.dt, d.moved);
  }
  if (commit && d.moved && (d.dt || d.dk)) {
    const steps = state.historyList.length;
    moveNotes(d.dt, d.dk);
    if (d.placed && state.historyList.at(-1)?.label === '移动音符' && steps) state.historyList.splice(-1, 1);
  }
  if (redraw && state.p && !$('#studio').hidden) renderViewport();
}

export function cancelRollDrag(e: PointerEvent) {
  const d = rollDrag();
  if (!d) return false;
  if (d.id === e.pointerId) finish(d);
  return true;
}

export function wireRollDrag() {
  document.addEventListener('pointermove', (e) => {
    const d = rollDrag();
    if (!d || d.id !== e.pointerId) return;
    if (!valid(d) || !(e.buttons & 1)) finish(d);
    else move(e, d);
  });
  document.addEventListener('pointerup', (e) => {
    const d = rollDrag();
    if (d?.id === e.pointerId && e.button === 0) finish(d, e);
  });
  document.addEventListener('lostpointercapture', cancelRollDrag);
  document.addEventListener(
    'scroll',
    (e) => {
      const d = rollDrag();
      if (d?.area === e.target && syncRollDrag()) renderViewport();
    },
    true,
  );
  window.addEventListener('blur', () => finish(rollDrag()));
  window.addEventListener('resize', () => finish(rollDrag()));
  document.addEventListener(
    'keydown',
    (e) => {
      const d = rollDrag();
      if (!d) return;
      if (e.key === 'Escape') {
        finish(d);
        if (d.placed) takeBack();
      }
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
}
