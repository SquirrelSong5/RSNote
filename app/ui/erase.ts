import { ambiguousAt, noteAt } from './roll-notes.ts';
import { state } from './session.js';
import { renderViewport, render } from './workspace.js';
import { update } from './history.js';
import { clearDrop } from './palette.js';

/** Notes under the right button, hidden until the button is released. */
export const erasing = new Set<string>();
let gesture: { id: number; x: number; y: number; project: object; revision: string } | undefined;

function wipe(e: PointerEvent) {
  // Follow the whole stroke, not only the points that produced an event.
  const { x, y } = gesture;
  const steps = Math.max(1, Math.ceil(Math.hypot(e.clientX - x, e.clientY - y) / 4));
  const area = document.querySelector('#lower').getBoundingClientRect();
  const before = erasing.size;
  for (let j = 1; j <= steps; j++) {
    const clientX = x + ((e.clientX - x) * j) / steps, clientY = y + ((e.clientY - y) * j) / steps;
    if (clientY < area.top || clientY >= area.bottom) continue;
    const at = { clientX, clientY } as MouseEvent;
    const hit = noteAt(at, document.querySelector('#grid'));
    // Several notes share this pixel. Zoom in instead of guessing.
    if (hit && !ambiguousAt(at)) erasing.add(hit.note.id);
  }
  gesture.x = e.clientX;
  gesture.y = e.clientY;
  if (erasing.size !== before) renderViewport();
}

export function beginErase(e: PointerEvent) {
  if (gesture || state.drag || state.trial || state.gallery) return;
  clearDrop();
  gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, project: state.p, revision: state.p.revision };
  state.drag = { kind: 'erase' };
  document.querySelector('#workspace').setPointerCapture(e.pointerId);
  wipe(e);
}

function finish(commit: boolean) {
  if (!gesture) return;
  const { id, project, revision } = gesture;
  const ids = new Set(erasing);
  gesture = undefined;
  state.drag = null;
  erasing.clear();
  const area = document.querySelector('#workspace');
  if (area.hasPointerCapture(id)) area.releasePointerCapture(id);
  if (!commit || !ids.size || state.p !== project || state.p.revision !== revision) return render();
  update('擦除 ' + ids.size + ' 个音符', () => {
    const track = state.p.tracks[state.focus];
    track.clips = track.clips.filter((c) => {
      if (!c.ns.length) return true;
      c.ns = c.ns.filter((n) => !ids.has(n.id));
      return c.ns.length;
    });
    state.selected = state.selected.filter((v) => !ids.has(v));
  });
}

export function wireErase() {
  document.addEventListener('pointermove', (e) => {
    if (gesture?.id !== e.pointerId) return;
    if (e.buttons & 2) wipe(e);
    else finish(true);
  });
  document.addEventListener('pointerup', (e) => {
    if (gesture?.id === e.pointerId && e.button === 2) finish(true);
  });
  for (const type of ['pointercancel', 'lostpointercapture'] as const)
    document.addEventListener(type, (e) => {
      if (gesture?.id === e.pointerId) finish(false);
    });
  window.addEventListener('blur', () => finish(false));
  document.addEventListener('keydown', (e) => {
    if (!gesture) return;
    if (e.key === 'Escape') finish(false);
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
}
