import {
  editStage,
  readStage,
  stageKinds,
  type StageEvent,
  type StageInput,
} from '../domain/stage.ts';
import { clamp } from '../domain/score.js';
import { btn, ic, tip } from './dom.js';
import { optionTags } from './choices.js';
import { state } from './session.js';
import { update } from './history.js';
import { pause, playing } from './audio.js';
import { shareLaneHeight } from './timeline-layout.ts';
import { effectsHidden, layerControls, mountLayers } from './show-lanes.ts';

const describe = (e: StageEvent) => e.t + ' 刻 · ' + stageKinds[e.kind] + ' · 强度 ' + e.level;
const tick = (t: number) => clamp(Math.round(t), 0, 359999);
const kinds = Object.keys(stageKinds);
// History replaces the array on every edit. Panning can reuse its sorted copy.
const ordered = new WeakMap<StageEvent[], StageEvent[]>();

// Group by screen space, keeping the sorted project indices for editing.
// The last group shifts inward at the viewport edge, with a pin at the actual tick.
export function effectGroups(events: StageEvent[], x: (t: number) => number, width: number) {
  const groups: { left: number; indices: number[] }[] = [];
  events.forEach((event, i) => {
    const at = x(event.t);
    if (at < 0 || at >= width) return;
    const left = Math.min(at, width - 38);
    const previous = groups.at(-1);
    if (previous && left - previous.left < 38) previous.indices.push(i);
    else groups.push({ left, indices: [i] });
  });
  return groups;
}

export function mountEffects(
  axis: HTMLElement,
  lines: string,
  overlay: string,
  x: (t: number) => number,
  width: number,
) {
  if (effectsHidden(axis)) {
    shareLaneHeight(axis);
    return;
  }
  const source = state.p.stage;
  const events = ordered.get(source) ?? readStage(source);
  if (source) ordered.set(source, events);
  const groups = effectGroups(events, x, width);
  const disabled = !!state.trial;
  const row = document.createElement('div');
  row.className = 'tr effects';
  row.classList.toggle('fx-compact', !events.length && !state.p.show?.layers.length);
  row.role = 'group';
  row.ariaLabel = '特效';
  row.innerHTML = `<div class="rail"><span class="instrument" aria-hidden="true">${ic('stage', 18)}</span>
    ${layerControls(events.length + (state.p.show?.layers.length ?? 0))}
    ${btn({ 'data-fx-add': '' }, ic('plus', 16), '在播放头添加特效', 'icon-btn', disabled)}
    ${btn('stage', ic('more', 16), '舞台网格、版本与导出', 'options', disabled)}</div>
    <div class="strip fx-strip" data-tip="点击空白添加特效 · 拖动事件移拍">${lines}${overlay}
    ${events.length ? '' : '<span class="fx-empty">点击添加特效</span>'}</div>`;
  axis.insertBefore(row, axis.querySelector('.cue-stack'));
  mountLayers(row, lines, overlay, x, width, state.p.show);
  shareLaneHeight(axis);
  const strip = row.querySelector<HTMLElement>('.fx-strip')!;
  const capacity = Math.floor(strip.clientHeight / 22);
  strip.insertAdjacentHTML(
    'beforeend',
    groups
      .map(({ left, indices }, j) => {
        const first = events[indices[0]];
        const room = Math.min(84, (groups[j + 1]?.left ?? width) - left - 3);
        // Only stack events with the same onset. At low zoom keep a single
        // picker and mark each real onset, independent of the label width.
        const stack = indices.length <= capacity && first.t === events[indices.at(-1)].t;
        const buttons = stack
          ? indices
              .map((i) => {
                const event = events[i];
                const name = event.kind === 'pulse' ? '脉冲' : stageKinds[event.kind];
                return btn(
                  { 'data-fx': j, 'data-fx-index': i, 'data-kind': event.kind },
                  name + (room >= 70 ? ' · ' + event.level : ''),
                  describe(event),
                  'fx-hit',
                  disabled,
                );
              })
              .join('')
          : btn(
              { 'data-fx': j, 'data-kind': 'group' },
              room >= 62 || indices.length < 10 ? indices.length + ' 项' : String(indices.length),
              indices
                .slice(0, 4)
                .map((i) => describe(events[i]))
                .join(' / ') +
                '　共 ' +
                indices.length +
                ' 项，点击选择',
              'fx-hit',
              disabled,
            );
        const shifted = left < x(first.t) ? ' shifted' : '';
        const pins = new Map<number, number>();
        for (const i of indices) {
          const px = x(events[i].t);
          pins.set(Math.floor(px), px);
        }
        return (
          `<div class="fx-stack${shifted}" style="left:${left}px;width:${room}px">${buttons}</div>` +
          [...pins.values()]
            .map((px) => '<i class="fx-pin" style="left:' + px + 'px"></i>')
            .join('')
        );
      })
      .join(''),
  );
  if (disabled) return;
  const add = row.querySelector<HTMLButtonElement>('[data-fx-add]')!;
  const hits = strip.querySelectorAll<HTMLButtonElement>('.fx-hit');
  const at = (clientX: number) =>
    tick((clientX - strip.getBoundingClientRect().left + state.scroll) / state.z);
  let cancelDrag: (() => void) | undefined;
  function horizontalDrag(
    button: HTMLButtonElement,
    down: PointerEvent,
    start: number,
    finish: (t: number) => void,
    suppressClick: () => void,
  ) {
    if (down.button !== 0 || !down.isPrimary) return;
    button.focus({ preventScroll: true });
    button.setPointerCapture(down.pointerId);
    const ghost = document.createElement('span');
    ghost.className = 'fx-ghost';
    // A drag preview occupies only its own part of a stacked column.
    if (button.classList.contains('fx-hit')) {
      const bounds = button.getBoundingClientRect();
      ghost.style.top = bounds.top - strip.getBoundingClientRect().top + 'px';
      ghost.style.height = bounds.height + 'px';
    }
    const target = (e: PointerEvent) => tick(start + (e.clientX - down.clientX) / state.z);
    button.onpointermove = (e) => {
      if (!ghost.isConnected && Math.abs(e.clientX - down.clientX) < 4) return;
      const t = target(e);
      ghost.style.left = x(t) + 'px';
      ghost.textContent = t + ' 刻';
      strip.append(ghost);
    };
    const end = () => {
      ghost.remove();
      button.onpointermove = button.onpointerup = button.onlostpointercapture = null;
      if (button.hasPointerCapture(down.pointerId)) button.releasePointerCapture(down.pointerId);
      cancelDrag = undefined;
    };
    cancelDrag = button.onlostpointercapture = () => {
      suppressClick();
      end();
    };
    button.onpointerup = (e) => {
      const moved = ghost.isConnected;
      end();
      if (moved) {
        suppressClick();
        if (target(e) !== start) finish(target(e));
      }
    };
  }
  function write(index: number | null, value: StageInput | null) {
    try {
      const next = editStage(events, index, value);
      state.selected = [];
      state.sel = [];
      update(
        value === null ? '删除舞台事件' : index === null ? '新增舞台事件' : '调整舞台事件',
        () => {
          state.p.stage = next;
        },
      );
      if (value && state.p.stage === next) {
        const i = next.findIndex((e) => e.t === value.t && e.kind === value.kind);
        const j = effectGroups(next, x, width).findIndex((g) => g.indices.includes(i));
        const button = axis.querySelector<HTMLButtonElement>(
          `[data-fx-index="${i}"], [data-fx="${j}"][data-kind="group"]`,
        );
        if (button) {
          button.dataset.chosen = String(i);
          button.focus({ preventScroll: true });
        }
      }
    } catch (error) {
      tip(error.message);
      return error.message;
    }
  }
  function open(
    anchor: HTMLElement,
    clientX: number,
    start: number,
    indices: number[] = [],
    chosen?: number,
  ) {
    if (playing) pause();
    const form = document.createElement('form');
    form.className = 'fx-editor';
    form.popover = 'auto';
    form.tabIndex = -1;
    form.ariaLabel = '特效属性';
    form.innerHTML = `
      <div class="fx-top"><strong></strong><select aria-label="选择特效">${optionTags(indices.map((i) => [i, describe(events[i])]))}</select>
      ${btn({ 'data-new': '' }, ic('plus', 15), '同刻添加特效', 'icon-btn')}</div>
      <div class="fx-fields">
      <label>类型<select name="kind">${optionTags(Object.entries(stageKinds))}</select></label>
      <label>红石刻<input name="t" type="number" min="0" max="359999" required></label>
      <label>强度<input name="level" type="number" min="1" max="15" required></label></div>
      <div role="status"></div>
      <div class="fx-actions"><button type="button" data-remove>删除</button>
      <button type="button" data-move data-tip="左右拖动调整红石刻">
        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h18M8 7l-5 5 5 5M16 7l5 5-5 5"/></svg>移拍</button>
      <span class="fill"></span>
      <button type="button" data-cancel>取消</button><button type="submit" class="white"></button></div>`;
    row.append(form);
    const list = form.querySelector('select')!;
    const more = form.querySelector<HTMLButtonElement>('[data-new]')!;
    const remove = form.querySelector<HTMLButtonElement>('[data-remove]')!;
    const move = form.querySelector<HTMLButtonElement>('[data-move]')!;
    const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
    const status = form.querySelector<HTMLElement>('[role=status]')!;
    let index: number | null;
    function load(i: number | null, t: number) {
      index = i;
      const event = events[i];
      if (i !== null) list.value = String(i);
      list.hidden = i === null || indices.length < 2;
      move.hidden = list.hidden;
      more.hidden = remove.hidden = i === null;
      form.querySelector('strong')!.textContent =
        i === null ? '新增特效' : list.hidden ? '编辑特效' : '选择特效';
      form.querySelector('button[type=submit]')!.textContent = i === null ? '添加' : '应用';
      field('t').value = String(event?.t ?? t);
      field('level').value = String(event?.level ?? 8);
      field('kind').value =
        event?.kind ??
        kinds.find((k) => !events.some((e) => e.t === t && e.kind === k)) ??
        kinds[0];
      status.textContent = '';
    }
    load(chosen ?? indices[0] ?? null, start);
    list.onchange = () => load(+list.value, start);
    move.onpointerdown = (down) =>
      horizontalDrag(
        move,
        down,
        +field('t').value,
        (t) => {
          field('t').value = String(t);
        },
        () => {},
      );
    move.onclick = () => field('t').select();
    more.onclick = () => load(null, events[index].t);
    const cancel = () => {
      form.hidePopover();
      anchor.focus({ preventScroll: true });
    };
    form.querySelector<HTMLButtonElement>('[data-cancel]')!.onclick = cancel;
    remove.onclick = () => write(index, null);
    form.onsubmit = (e) => {
      e.preventDefault();
      const value = {
        t: +field('t').value,
        kind: field('kind').value,
        level: +field('level').value,
      };
      const old = events[index];
      if (old && old.t === value.t && old.kind === value.kind && old.level === value.level)
        return cancel();
      status.textContent = write(index, value) ?? '';
    };
    form.onkeydown = (e) => {
      e.stopPropagation();
      if (cancelDrag) {
        e.preventDefault();
        if (e.key === 'Escape') cancelDrag();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && index !== null && e.target === form) {
        e.preventDefault();
        write(index, null);
      }
    };
    anchor.classList.add('fx-active');
    form.ontoggle = () => {
      if (!form.matches(':popover-open')) {
        anchor.classList.remove('fx-active');
        form.remove();
      }
    };
    form.showPopover();
    const rect = strip.getBoundingClientRect();
    form.style.left = clamp(clientX - 36, 8, innerWidth - form.offsetWidth - 8) + 'px';
    form.style.top =
      (rect.bottom + form.offsetHeight + 38 < innerHeight
        ? rect.bottom + 3
        : rect.top - form.offsetHeight - 5) + 'px';
    form.focus({ preventScroll: true });
  }
  add.onclick = () => open(add, strip.getBoundingClientRect().left, tick(state.cursor));
  strip.onclick = (e) => {
    if (!(e.target as Element).closest('button')) open(add, e.clientX, at(e.clientX));
  };
  row.onkeydown = (e) => {
    const button = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!button) return;
    if (cancelDrag) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') cancelDrag();
      return;
    }
    if (['Enter', ' ', 'Delete', 'Backspace'].includes(e.key)) e.stopPropagation();
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      const indices = groups[+button.dataset.fx]?.indices;
      if (indices?.length === 1) write(indices[0], null);
      else if (indices) button.click();
    }
  };
  hits.forEach((button) => {
    const { indices } = groups[+button.dataset.fx];
    const index = Number(button.dataset.fxIndex);
    let moved = false;
    button.onclick = (e) => {
      if (moved && e.detail) return;
      const left = button.getBoundingClientRect().left;
      open(
        button,
        left,
        events[indices[0]].t,
        indices,
        Number(button.dataset.fxIndex ?? button.dataset.chosen ?? indices[0]),
      );
    };
    button.onpointerdown = (down) => {
      moved = false;
      if (!Number.isInteger(index)) return;
      const event = events[index];
      horizontalDrag(
        button,
        down,
        event.t,
        (t) => write(index, { ...event, t }),
        () => {
          moved = true;
        },
      );
    };
  });
}
