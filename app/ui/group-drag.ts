import { state } from './session.js';
import { groupName, moveToGroup } from './groups.js';

// 把轨头拖到另一组的任意一行就移进那一组，拖到没有分组的轨或空白处就移出来。
let down: { r: number; x: number; y: number; id: number };
let target: string;

function under(e: PointerEvent) {
  const el = document.elementFromPoint(e.clientX, e.clientY);
  if (!el?.closest('#trackList')) return undefined;
  const r = el.closest<HTMLElement>('[data-r]')?.dataset.r ?? el.closest<HTMLElement>('[data-group]')?.dataset.group;
  return r === undefined ? '' : groupName(state.p.tracks[+r]);
}
function mark(name?: string) {
  target = name;
  document.documentElement.classList.toggle('group-dragging', name !== undefined);
  for (const row of document.querySelectorAll<HTMLElement>('#trackList .tr')) {
    const r = row.dataset.r ?? row.querySelector<HTMLElement>('[data-group]')?.dataset.group;
    row.classList.toggle('group-target', !!name && groupName(state.p.tracks[+r]) === name);
  }
}
function end() {
  down = undefined;
  if (target !== undefined) mark();
}
addEventListener('pointerdown', (e) => {
  const rail = (e.target as Element).closest?.('#trackList [data-r] .rail');
  if (!rail || e.button !== 0 || state.trial || (e.target as Element).closest('button')) return;
  if (state.p.tracks.some((t) => groupName(t)))
    down = { r: +rail.closest<HTMLElement>('[data-r]').dataset.r, x: e.clientX, y: e.clientY, id: e.pointerId };
}, true);
addEventListener('pointermove', (e) => {
  if (!down || e.pointerId !== down.id) return;
  if (!(e.buttons & 1)) return end();
  if (target === undefined && Math.abs(e.clientY - down.y) < 6) return;
  const name = under(e);
  if (name !== undefined) mark(name);
  else if (target) mark('');
}, true);
addEventListener('pointerup', (e) => {
  if (!down || e.pointerId !== down.id) return;
  const { r } = down, name = target;
  end();
  if (name !== undefined && under(e) !== undefined && name !== groupName(state.p.tracks[r])) moveToGroup(r, name);
}, true);
addEventListener('pointercancel', end);
addEventListener('blur', end);
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || target === undefined) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  end();
}, true);
