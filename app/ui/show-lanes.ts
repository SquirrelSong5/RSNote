import {
  editShow,
  emptyShow,
  readShow,
  type Cloud,
  type Show,
  type LayerOp,
} from '../domain/show.ts';
import { btn, esc, ic, modal, dlg, tip } from './dom.js';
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
  const b = id && document.querySelector<HTMLElement>('[data-layer="' + id + '"]');
  if (b) {
    b.scrollIntoView({ block: 'nearest' });
    b.focus({ preventScroll: true });
  } else focus('[data-layers]');
  return true;
}
function properties(show: Show, l?: Cloud) {
  if (playing) pause();
  const q = state.p;
  const start = clamp(Math.round(state.cursor * 2), 0, 719999);
  const item: Cloud = l ?? {
    id: unique(show),
    life: [start, Math.min(720000, start + 40)],
    actor: true,
    at: [0, 0, -5],
    points: [[0, 0, 0]],
    radius: 0.12,
    color: '#62ceee',
  };
  const { life, id, keys, ...shape } = item;
  modal(
    l ? '编辑图层 · ' + id : '新增演出图层',
    `
 <div class="layer-form">
 <div class="btn-row"><label>图层名<input name="layer" required maxlength="48" value="${esc(id)}" ${l ? 'readonly' : ''}></label>
 <label>开始<input name="begin" type="number" min="0" max="719999" required value="${life[0]}"></label>
 <label>结束（不含）<input name="end" type="number" min="1" max="720000" required value="${life[1]}"></label></div>
 <p>每秒 20 游戏刻。调整起止只裁剪显示区间。拖动片段可连同路径和关键帧一起移动。</p>
 <div class="btn-row"><b>平移关键帧</b><label>游戏刻<input name="keyTime" type="number" min="0" max="720000" value="${start}"></label>
 ${btn({ 'data-key-add': '' }, ic('plus', 15) + '写入平移', '插入或更新平移关键帧')}
 ${btn({ 'data-key-remove': '' }, '移除该刻')}</div>
 <div class="btn-row">${['X', 'Y', 'Z'].map((axis) => `<label>${axis}<input name="move${axis}" type="number" step="any" value="0"></label>`).join('')}</div>
 <textarea name="keys" aria-label="关键帧" rows="4" spellcheck="false">${esc(JSON.stringify(keys ?? []))}</textarea>
 <p>按 t 递增。move 为平移，spin 为旋转弧度，scale 为缩放，color 为色值。</p>
 <label>对象与轨迹<textarea name="shape" rows="6" spellcheck="false">${esc(JSON.stringify(shape))}</textarea></label>
 <p>at 为偏移，points 为局部点集。actor 跟随人物，改用 route 路径或 note 锚点时需移除 actor。emit 可保留出生位置。</p>
 <div role="status"></div></div>`,
    (form: HTMLFormElement) => {
      try {
        if (state.p !== q || (q.show && q.show !== show)) throw Error('工程已变化，请重开图层');
        const data = new FormData(form);
        const name = String(data.get('layer'));
        if (!l && show.layers.some((a) => a.id === name)) throw Error('图层已存在');
        const body = JSON.parse(String(data.get('shape')));
        if (
          !body ||
          typeof body !== 'object' ||
          Array.isArray(body) ||
          ['id', 'life', 'keys'].some((k) => k in body)
        )
          throw Error('对象字段无效，请在上方编辑图层名、时间和关键帧');
        const next = editShow(show, {
          version: 1,
          layers: [
            {
              ...body,
              id: l ? id : name,
              life: [Number(data.get('begin')), Number(data.get('end'))],
              keys: JSON.parse(String(data.get('keys'))),
            },
          ],
        });
        return commit(next, l ? id : name);
      } catch (e) {
        form.querySelector('[role=status]').textContent = e.message;
        return false;
      }
    },
    '应用',
  );
  const area = dlg.querySelector('textarea[name=keys]') as HTMLTextAreaElement;
  const keyTime = area.form.elements.namedItem('keyTime') as HTMLInputElement;
  const axes = ['X', 'Y', 'Z'].map(
    (axis) => area.form.elements.namedItem('move' + axis) as HTMLInputElement,
  );
  function reflectKey() {
    try {
      const k = JSON.parse(area.value).find((k) => k.t === keyTime.valueAsNumber);
      axes.forEach((input, i) => (input.valueAsNumber = k?.move?.[i] ?? 0));
    } catch {
      /* Keep incomplete JSON editable until the user applies it. */
    }
  }
  keyTime.oninput = area.onchange = reflectKey;
  reflectKey();
  for (const add of [true, false]) {
    const button = dlg.querySelector(add ? '[data-key-add]' : '[data-key-remove]');
    button.onclick = () => {
      const status = dlg.querySelector('.layer-form [role=status]');
      try {
        const a = JSON.parse(area.value);
        if (!Array.isArray(a)) throw Error('请输入关键帧数组');
        const t = keyTime.valueAsNumber;
        if (!Number.isInteger(t) || t < 0 || t > 720000) throw Error('请填写有效的游戏刻');
        const i = a.findIndex((k) => k.t === t);
        if (!add && i < 0) throw Error('此刻没有关键帧');
        if (add) {
          const move = axes.map((input) => input.valueAsNumber);
          if (move.some((v) => !Number.isFinite(v))) throw Error('请填写平移向量');
          if (i < 0) a.push({ t, move });
          else a[i] = { ...a[i], move };
        } else a.splice(i, 1);
        area.value = JSON.stringify(a.sort((x, y) => x.t - y.t));
        area.focus();
        status.textContent = '';
      } catch (e) {
        status.textContent = e.message;
      }
    };
  }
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
  const add = document.createElement('div');
  add.className = 'tr';
  add.innerHTML =
    '<div class="rail">' +
    btn(
      { 'data-layer-add': '' },
      ic('plus', 15) + '新增图层',
      '在播放头新增演出图层',
      'tool-btn',
      disabled,
    ) +
    '</div>';
  add.querySelector('button').onclick = () => properties(show);
  stack.append(add);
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
 ${btn({ 'data-layer': l.id }, esc(l.id), desc, 'layer-name', off)}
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
    get('layer').onclick = () => properties(show, l);
    get('lock').onclick = () => {
      commit(
        readShow({
          ...show,
          locked: locked ? show.locked.filter((id) => id !== l.id) : [...show.locked, l.id],
        }),
      );
      document
        .querySelector<HTMLElement>('[data-layer="' + l.id + '"]')
        ?.parentElement.querySelector<HTMLElement>('button[data-lock]')
        .focus({ preventScroll: true });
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
    let moved = false,
      cancel: (() => void) | undefined;
    bar.onclick = (e) => {
      if (!moved || !e.detail) properties(show, l);
    };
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
      moved = false;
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
