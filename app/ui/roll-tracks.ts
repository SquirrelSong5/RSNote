import { state } from './session.js';
import { btn, ic, tip } from './dom.js';
import { chooseTrack, render } from './workspace.js';
import { autosave } from './projects.js';
import { groupName } from './groups.js';

let hidden = new Set<number>();
let previous: Set<number> | undefined;
let project: object, count: number;

// View-only. Indexes survive history snapshots, but not insertions/removals.
export function syncRollTracks() {
  if (project !== state.p || count !== state.p.tracks.length) {
    project = state.p;
    count = state.p.tracks.length;
    hidden = new Set();
    previous = undefined;
  }
  if (!state.writing) {
    return;
  }
  if (state.gallery) return;
  if (state.folded.has(groupName(state.p.tracks[state.focus]))) {
    state.folded.delete(groupName(state.p.tracks[state.focus]));
    tip('请先切换到其他组，再折叠写入轨所在的组');
  }
  if (hidden.has(state.focus)) {
    if (previous) restore();
    hidden.delete(state.focus);
  }
}
export function visibleTrack(r: number) {
  return (
    !hidden.has(r) &&
    ((!state.gallery && r === state.focus) || !state.folded.has(groupName(state.p.tracks[r])))
  );
}
const palette = [
  '#ff7769',
  '#69baff',
  '#efce4b',
  '#c692ff',
  '#78ce72',
  '#ff95ce',
  '#ffad58',
  '#9096ff',
  '#c3dd63',
  '#ed83a0',
  '#6dcec6',
  '#d79061',
];
export function trackColor(r: number) {
  if (!state.gallery && r !== state.focus) return '#c5c5c5';
  const color = state.p?.tracks?.[r]?.color;
  return typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)
    ? color
    : palette[r % palette.length];
}
export function eyeButton(r: number) {
  const show = !hidden.has(r);
  return btn(
    'visibility:' + r,
    ic(show ? 'eye' : 'eyeOff', 16),
    (show ? '隐藏' : '显示') + '音符 · ' + state.p.tracks[r].name,
    'icon-btn roll-eye',
    false,
    show,
  );
}
export function focusButton() {
  if (!state.writing || count < 2) return '';
  return btn(
    'isolate',
    ic('keys', 15) + (previous ? '恢复显示' : '专注当前轨'),
    '只显示当前轨，保留其他轨的声音',
    'roll-focus',
    !!state.trial || state.gallery,
    !!previous,
    previous ? '恢复显示' : '专注当前轨',
  );
}
function restore() {
  hidden = previous!;
  previous = undefined;
}
export function toggleFocus() {
  if (previous) restore();
  else {
    previous = hidden;
    hidden = new Set<number>();
    state.p.tracks.forEach((_, i: number) => {
      if (i !== state.focus) hidden.add(i);
    });
  }
  state.selected = [];
  state.sel = [];
  render(true);
}
export function toggleVisibility(r: number) {
  if (!hidden.has(r)) {
    if (!state.gallery && r === state.focus) {
      const next = state.p.tracks.findIndex((_, j: number) => j !== r && visibleTrack(j));
      if (next < 0) return tip('请先显示另一条音轨，再隐藏写入轨');
      chooseTrack(next);
    }
    hidden.add(r);
    state.selected = [];
    state.sel = [];
  } else hidden.delete(r);
  previous = undefined;
  render();
  document.querySelector<HTMLElement>(`[data-a="visibility:${r}"]`)?.focus({ preventScroll: true });
  autosave();
}
export function restoreIsolate() {
  if (previous) restore();
}
export function selectRail(e: PointerEvent | KeyboardEvent, r: number) {
  if (!state.gallery && r === state.focus) {
    restoreIsolate();
    state.gallery = true;
    state.selected = [];
    state.sel = [];
    state.edit = null;
    state.range = null;
  } else chooseTrack(r);
  render();
  autosave();
}
