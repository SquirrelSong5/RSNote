import { dlg } from './dom.js';
import { state } from './session.js';
import { pan } from './timeline.js';
import { renderViewport, viewWidth } from './workspace.js';
import { zoomRows } from './roll-pitch.ts';
import { zoomLanes } from './rail-width.ts';
import { clearDrop } from './palette.js';
import { rollDrag } from './roll-drag.ts';

// Chromium rounds scrollTop to device pixels. Carry fractional trackpad motion
// forward, unless a scrollbar drag or a new viewport changed the position.
const remainder = new WeakMap<Element, { top: number; dy: number }>();

function vertical(area: Element, dy: number) {
  const last = remainder.get(area);
  const top = area.scrollTop;
  const next = Math.max(
    0,
    Math.min(area.scrollHeight - area.clientHeight, top + dy + (last?.top === top ? last.dy : 0)),
  );
  area.scrollTop = next;
  remainder.set(area, { top: area.scrollTop, dy: next - area.scrollTop });
}

/** One notch of a wheel is a fifth. A trackpad pinch sends many small steps. */
export const wheelFactor = (dy: number) => Math.exp(-Math.sign(dy) * Math.min(0.2, Math.abs(dy) * 0.01));

export function editorWheel(e: WheelEvent, zoomAt: (e: WheelEvent, nav: Element | null) => void) {
  const el = e.target as Element;
  const nav = el.closest('#navigator');
  if (
    e.defaultPrevented ||
    dlg.open ||
    (!nav && !el.closest('#workspace')) ||
    el.closest('input,textarea,select,[contenteditable=true],[role=listbox]')
  )
    return;
  const noteGesture = rollDrag();
  if (state.drag && !noteGesture) {
    e.preventDefault();
    return;
  }
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    if (e.deltaY) zoomAt(e, nav);
    return;
  }
  // Windows turns Alt + wheel into a horizontal delta on some mice.
  if (e.altKey && !nav) {
    e.preventDefault();
    const dy = e.deltaY || e.deltaX;
    if (dy && (state.writing ? zoomRows : zoomLanes)(wheelFactor(dy), e.clientY)) renderViewport();
    return;
  }
  if (nav || (el.closest('.cue-stack, .show-lanes') && !e.shiftKey && !e.deltaX)) return;
  const area =
    el.closest('.trackRows, #lower') ??
    document.querySelector(state.writing ? '#lower' : '.trackRows');
  if (!area) return;
  e.preventDefault();
  const page = e.deltaMode === WheelEvent.DOM_DELTA_PAGE;
  const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
  // Some systems already convert Shift + wheel into a horizontal delta.
  const dx = e.deltaX || (e.shiftKey ? e.deltaY : 0);
  if (state.writing && !noteGesture) clearDrop();
  if (!e.shiftKey && e.deltaY) vertical(area, e.deltaY * (page ? area.clientHeight : unit));
  if (dx) pan(dx * (page ? viewWidth() : unit));
}

/** Drag with the middle button to move the view both ways. */
export function wirePan() {
  let drag: { id: number; x: number; y: number; area: Element } | undefined;
  const stop = () => {
    if (!drag) return;
    drag = undefined;
    state.drag = null;
    document.querySelector('#workspace').classList.remove('panning');
  };
  document.addEventListener('pointerdown', (e) => {
    const box = document.querySelector<HTMLElement>('#workspace');
    if (e.button !== 1 || dlg.open || state.drag || !(e.target as Element).closest('#upper')) return;
    // The default action is the browser's own autoscroll.
    e.preventDefault();
    clearDrop();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, area: document.querySelector(state.writing ? '#lower' : '.trackRows') };
    state.drag = { kind: 'pan' };
    box.classList.add('panning');
    box.setPointerCapture(e.pointerId);
  });
  document.addEventListener('pointermove', (e) => {
    if (drag?.id !== e.pointerId) return;
    if (!(e.buttons & 4)) return stop();
    vertical(drag.area, drag.y - e.clientY);
    pan(drag.x - e.clientX);
    drag.x = e.clientX;
    drag.y = e.clientY;
  });
  document.addEventListener('pointerup', (e) => {
    if (drag?.id === e.pointerId && e.button === 1) stop();
  });
  document.addEventListener('pointercancel', stop);
  window.addEventListener('blur', stop);
}
