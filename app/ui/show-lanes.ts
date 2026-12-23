import {
  editShow,
  emptyShow,
  readShow,
  type Show,
  type LayerOp,
} from '../domain/show.ts';
import { btn, esc, ic, tip } from './dom.js';
import { state } from './session.js';
import { update } from './history.js';
import { pause, playing } from './audio.js';
import { render } from './workspace.js';
import { clamp } from '../domain/score.js';

const views = new WeakMap<object, { expanded: boolean; hidden: boolean; scroll: number }>();
const hasEffects = () => !!(state.p.stage?.length || state.p.show?.layers.length);
// Projects without effects start with the lane collapsed. 视图 → 显示特效轨 brings it back.
function view() {
  if (!views.has(state.p)) views.set(state.p, { expanded: false, hidden: !hasEffects(), scroll: 0 });
  return views.get(state.p);
}
export function effectsLaneShown() {
  return !view().hidden;
}
export function toggleEffectsLane() {
  const v = view();
  v.hidden = !v.hidden;
  render();
  if (!v.hidden) focus('[data-layers]');
}
function focus(selector: string) {
  document.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
}
export function effectsHidden(axis: HTMLElement) {
  const v = view();
  if (!v.hidden) return false;
  if (!hasEffects()) return true;
  const restore = document.createElement('button');
  restore.className = 'fx-restore';
  restore.type = 'button';
  restore.innerHTML = ic('stage', 15) + '显示特效轨';
  restore.onclick = () => {
    v.hidden = false;
    render();
    focus('[data-layers]');
  };
  restore.onkeydown = (e) => e.stopPropagation();
  // The ruler itself is rewritten while the view moves.
  axis.querySelector('.ruler').append(restore);
  return true;
}
export function layerControls(count: number) {
  const expanded = view().expanded;
  return (
    btn(
      { 'data-layers': '', 'aria-expanded': expanded },
      ic(expanded ? 'up' : 'down', 15) + '特效' + (count ? ' · ' + count : ''),
      expanded ? '收起图层' : '展开图层',
      'fx-toggle',
    ) +
    '<span class="fill"></span>' +
    btn({ 'data-hide-fx': '' }, ic('eye', 15), '隐藏特效轨', 'icon-btn')
  );
}
function unique(show: Show) {
  const names = new Set([...show.layers, ...show.views, show.screen].map((o) => o?.id));
  for (let i = 1; ; i++) if (!names.has('图层' + i)) return '图层' + i;
}
function commit(next: Show, id?: string) {
  update('编辑演出图层', () => {
    state.p.show = next;
  });
  if (state.p.show !== next) return false;
  const b = id && document.querySelector<HTMLElement>('[data-life="' + id + '"]');
  if (b) {
    b.scrollIntoView({ block: 'nearest' });
    b.focus({ preventScroll: true });
  } else focus('[data-layers]');
  return true;
}
export function mountLayers(
  row: HTMLElement,
  lines: string,
  overlay: string,
  x: (t: number) => number,
  width: number,
  show: Show = emptyShow(),
) {
  const v = view();
  const toggle = row.querySelector<HTMLButtonElement>('[data-layers]');
  toggle.onclick = () => {
    v.expanded = !v.expanded;
    render();
    focus('[data-layers]');
  };
  row.querySelector<HTMLButtonElement>('[data-hide-fx]').onclick = () => {
    v.hidden = true;
    render();
    focus('.fx-restore');
  };
  if (!v.expanded) {
    const strip = row.querySelector('.fx-strip');
    for (const l of show.layers) {
      const a = Math.max(0, x(l.life[0] / 2)),
        b = Math.min(width, x(l.life[1] / 2));
      if (!l.hidden && b > a)
        strip.insertAdjacentHTML(
          'beforeend',
          '<i class="layer-summary" style="left:' +
            a +
            'px;width:' +
            (b - a) +
            'px;background:' +
            l.color +
            '"></i>',
        );
    }
    return;
  }
  const stack = document.createElement('div');
  stack.className = 'show-lanes';
  row.after(stack);
  const disabled = !!state.trial;
  stack.onkeydown = (e) => {
    if (['Enter', ' ', 'Delete', 'Backspace'].includes(e.key)) e.stopPropagation();
  };
  for (const l of show.layers) {
    const locked = show.locked.includes(l.id),
      off = disabled || locked;
    const lane = document.createElement('div');
    lane.className = 'tr show-lane';
    lane.role = 'group';
    lane.ariaLabel = l.id;
    const [a, b] = l.life;
    const left = x(a / 2),
      right = x(b / 2);
    const action = (key: string, icon: string, label: string, block = off) =>
      btn({ ['data-' + key]: '' }, icon ? ic(icon, 15) : label, label, 'icon-btn', block);
    const marks = new Set(
      (l.keys ?? [])
        .filter((k) => k.t >= a && k.t < b && x(k.t / 2) >= 0 && x(k.t / 2) < width)
        .map((k) => Math.round(x(k.t / 2) - left)),
    );
    const desc =
      l.id +
      ' · ' +
      a +
      '–' +
      b +
      ' 游戏刻 · ' +
      (l.emit ? '留迹' : l.actor ? '随行' : l.note ? '音符盒' : l.route ? '路径' : '世界');
    lane.innerHTML = `<div class="rail">
 <span class="layer-name">${esc(l.id)}</span>
 ${action('visible', l.hidden ? 'eyeOff' : 'eye', l.hidden ? '显示图层' : '隐藏图层')}
 ${action('duplicate', 'copy', '复制图层', disabled)}
 ${action('lock', '', locked ? '解锁' : '锁定', disabled)}
 ${action('drop', 'close', '删除图层')}
 </div><div class="strip">${lines}${overlay}
 ${right > 0 && left < width ? btn({ 'data-life': l.id }, '<i data-cut="a"></i><span>' + desc + '</span>' + [...marks].map((p) => '<i class="layer-key" style="left:' + p + 'px"></i>').join('') + '<i data-cut="b"></i>', desc + ' · 拖边裁剪，Ctrl 拖动复制', 'layer-bar', off) : ''}
 </div>`;
    stack.append(lane);
    const get = (key: string) => lane.querySelector<HTMLButtonElement>('[data-' + key + ']');
    get('visible').setAttribute('aria-pressed', String(!l.hidden));
    get('lock').setAttribute('aria-pressed', String(locked));
    const run = (op: LayerOp) => {
      try {
        commit(editShow(show, { version: 1, ops: [op] }), (op.op === 'move' && op.copy) || l.id);
      } catch (e) {
        tip(e.message);
      }
    };
    get('lock').onclick = () => {
      commit(
        readShow({
          ...show,
          locked: locked ? show.locked.filter((id) => id !== l.id) : [...show.locked, l.id],
        }),
      );
      document
        .querySelector<HTMLElement>('.show-lane[aria-label="' + CSS.escape(l.id) + '"] [data-lock]')
        ?.focus({ preventScroll: true });
    };
    get('visible').onclick = () => run({ id: l.id, op: 'hide', hidden: !l.hidden });
    get('duplicate').onclick = () => run({ id: l.id, op: 'move', by: 0, copy: unique(show) });
    get('drop').onclick = () => commit(editShow(show, { version: 1, remove: [l.id] }));
    const bar = get('life');
    if (!bar) continue;
    bar.style.cssText =
      'left:' + left + 'px;width:' + Math.max(5, right - left) + 'px;--color:' + l.color;
    if (l.hidden) bar.classList.add('is-hidden');
    const original = bar.style.cssText;
    let cancel: (() => void) | undefined;
    bar.onkeydown = (e) => {
      if (e.key === 'Escape' && cancel) {
        e.stopPropagation();
        cancel();
        return;
      }
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      const by = e.key === 'ArrowLeft' ? -1 : 1;
      if (e.shiftKey) run({ op: 'trim', id: l.id, life: [a, b + by] });
      else run({ op: 'move', by, id: l.id, copy: e.ctrlKey ? unique(show) : undefined });
      if (!e.ctrlKey) focus('[data-life="' + l.id + '"]');
    };
    bar.onpointerdown = (down) => {
      if (down.button || !down.isPrimary || off) return;
      if (playing) pause();
      let moved = false;
      const cut = (down.target as HTMLElement).dataset.cut;
      bar.setPointerCapture(down.pointerId);
      let delta = 0;
      bar.onpointermove = (e) => {
        const dx = e.clientX - down.clientX;
        if (!moved && Math.abs(dx) < 4) return;
        moved = true;
        delta = clamp(
          Math.round((dx * 2) / state.z),
          cut === 'b' ? a + 1 - b : -a,
          cut === 'a' ? b - 1 - a : 720000 - b,
        );
        const px = (delta * state.z) / 2;
        bar.style.left = left + (cut === 'b' ? 0 : px) + 'px';
        bar.style.width =
          Math.max(5, right - left + (cut === 'a' ? -px : cut === 'b' ? px : 0)) + 'px';
      };
      cancel = bar.onlostpointercapture = () => {
        bar.onpointermove = bar.onpointerup = bar.onlostpointercapture = null;
        bar.style.cssText = original;
        if (bar.hasPointerCapture(down.pointerId)) bar.releasePointerCapture(down.pointerId);
        cancel = undefined;
      };
      bar.onpointerup = () => {
        cancel();
        if (!moved || !delta) return;
        if (cut) run({ op: 'trim', id: l.id, life: cut === 'a' ? [a + delta, b] : [a, b + delta] });
        else
          run({ op: 'move', id: l.id, by: delta, copy: down.ctrlKey ? unique(show) : undefined });
      };
    };
  }
  stack.scrollTop = v.scroll;
  stack.onscroll = () => {
    if (stack.isConnected) v.scroll = stack.scrollTop;
  };
}
