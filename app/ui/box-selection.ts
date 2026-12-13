import { overviewSelection } from './roll-overview.ts';
import { state } from './session.js';
import { render, gridX, viewWidth } from './workspace.js';

interface BoxDrag {
  kind: 'box';
  down: PointerEvent;
  writing: boolean;
  active: boolean;
  click?: (down: PointerEvent) => void;
}

export function beginBox(down: PointerEvent, click?: BoxDrag['click']) {
  const target = down.target as Element;
  const canvas = state.writing ? target.closest('#grid') : target.closest('.trackRows');
  if (!canvas || down.clientX < gridX() || down.clientX >= gridX() + viewWidth()) return false;
  down.preventDefault();
  document.querySelector('#workspace')!.setPointerCapture(down.pointerId);
  state.drag = {
    kind: 'box',
    down,
    writing: state.writing,
    active: false,
    click,
  } satisfies BoxDrag;
  return true;
}

function bounds(e: PointerEvent, drag: BoxDrag) {
  const area = document
    .querySelector(drag.writing ? '#lower' : '.trackRows')!
    .getBoundingClientRect();
  const left = gridX();
  const x = Math.max(left, Math.min(left + viewWidth(), e.clientX));
  const y = Math.max(area.top, Math.min(area.bottom, e.clientY));
  const { clientX, clientY } = drag.down;
  return new DOMRect(
    Math.min(x, clientX),
    Math.min(y, clientY),
    Math.abs(x - clientX),
    Math.abs(y - clientY),
  );
}

export function moveBox(e: PointerEvent, drag: BoxDrag) {
  if (drag.down.pointerId !== e.pointerId) return;
  if (!(e.buttons & 1)) return cancelBox();
  const rect = bounds(e, drag);
  if (!drag.active && Math.hypot(rect.width, rect.height) < 5) return;
  drag.active = true;
  let box = document.getElementById('box');
  if (!box) {
    box = document.createElement('div');
    box.id = 'box';
    document.body.append(box);
  }
  box.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;
}

export function finishBox(e: PointerEvent, drag: BoxDrag) {
  document.getElementById('box')?.remove();
  if (state.writing !== drag.writing) return;
  const rect = bounds(e, drag);
  if (!drag.active && drag.click && Math.hypot(rect.width, rect.height) < 5) {
    drag.click(drag.down);
    return;
  }
  // Visible element bounds already include scroll, zoom, clip trimming and folded groups.
  const ids = Array.from(
    document.querySelectorAll<HTMLElement>(
      drag.writing ? '#grid [data-n]' : '.laneInner [data-id]',
    ),
  )
    .filter((item) => {
      const r = item.getBoundingClientRect();
      return (
        r.right >= rect.left && r.left <= rect.right && r.top <= rect.bottom && r.bottom >= rect.top
      );
    })
    .map((item) => (drag.writing ? item.dataset.n! : item.dataset.id!));
  state.selected = drag.writing ? (overviewSelection(rect) ?? ids) : [];
  state.sel = drag.writing ? [] : ids;
  if (!drag.writing) state.edit = null;
  render();
}

function cancelBox() {
  if (state.drag?.kind !== 'box') return;
  const id = state.drag.down.pointerId;
  state.drag = null;
  document.getElementById('box')?.remove();
  const workspace = document.querySelector('#workspace')!;
  if (workspace.hasPointerCapture(id)) workspace.releasePointerCapture(id);
}

window.addEventListener('blur', cancelBox);
document.addEventListener('lostpointercapture', (e) => {
  if (e.pointerId === state.drag?.down?.pointerId) cancelBox();
});
document.addEventListener(
  'keydown',
  (e) => {
    if (state.drag?.kind !== 'box') return;
    if (e.key === 'Escape') cancelBox();
    e.preventDefault();
    e.stopImmediatePropagation();
  },
  true,
);
