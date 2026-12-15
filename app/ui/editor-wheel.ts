import { dlg } from './dom.js';
import { state } from './session.js';
import { pan } from './timeline.js';
import { viewWidth } from './workspace.js';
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
  if (e.ctrlKey || e.metaKey || (state.drag && !noteGesture)) {
    e.preventDefault();
    return;
  }
  if (e.altKey && e.deltaY && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
    e.preventDefault();
    zoomAt(e, nav);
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
