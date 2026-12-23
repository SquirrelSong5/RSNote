import { state as s } from './session.js';
import { render, gridX } from './workspace.js';
import { update } from './history.js';
import { pop, tip } from './dom.js';
import { x, tickAt } from './timeline.js';

const q = (sel: string) => document.querySelector<HTMLElement>(sel);
export function toggleOverview() {
  if (s.drag || s.trial) return;
  s.gallery = !s.gallery;
  s.selected = [];
  s.sel = [];
  s.range = null;
  s.edit = null;
  render();
  q('[data-a=overview]')?.focus({ preventScroll: true });
}
export function addMenu(button: HTMLElement) {
  const box = button.getBoundingClientRect();
  pop(
    box.left,
    box.bottom + 2,
    [
      ['addtrack', '添加音轨…'],
      ['cues', '添加录音…'],
    ],
    button,
  );
}
export function newMark(t: number) {
  if (s.trial || s.drag || q('#new-marker')) return;
  const ruler = q('#ruler')!.getBoundingClientRect();
  const field = document.createElement('input');
  field.id = 'new-marker';
  field.type = 'text';
  field.maxLength = 40;
  field.setAttribute('aria-label', '标记名称');
  field.value = '标记 ' + (s.p.marks.length + 1);
  field.style.left = Math.max(gridX(), Math.min(gridX() + x(t), innerWidth - 164)) + 'px';
  field.style.top = ruler.bottom + 'px';
  let done = false;
  function finish(commit: boolean) {
    if (done) return;
    done = true;
    const name = field.value.trim();
    field.remove();
    if (commit && name) update('添加标记', () => s.p.marks.push({ t, name }));
  }
  field.onkeydown = (e) => {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      finish(e.key === 'Enter');
    }
  };
  field.onblur = () => finish(true);
  document.body.append(field);
  field.focus();
  field.select();
}
export function wireControls() {
  document.addEventListener('dblclick', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('[aria-label="标记"] .labels') && !target.closest('[data-mark]'))
      newMark(tickAt(e));
  });
  for (const event of ['pointerdown', 'contextmenu'])
    document.addEventListener(
      event,
      (e) => {
        if (!s.gallery || !s.writing || !(e.target as HTMLElement).closest('#grid')) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (event === 'pointerdown') tip('点击轨头选择写入轨');
      },
      true,
    );
}
