import { state } from './session.js';
import { btn, ic, tip } from './dom.js';
import { chooseTrack, render } from './workspace.js';
import { autosave } from './projects.js';
import { groupName } from './groups.js';

let hidden = new Set<number>();
let project: object, count: number;

// View-only. Indexes survive history snapshots, but not insertions/removals.
export function syncRollTracks() {
  if (project !== state.p || count !== state.p.tracks.length) {
    project = state.p;
    count = state.p.tracks.length;
    hidden = new Set();
  }
  if (!state.writing) {
    return;
  }
  if (state.gallery) return;
  if (state.folded.has(groupName(state.p.tracks[state.focus]))) {
    state.folded.delete(groupName(state.p.tracks[state.focus]));
    tip('请先切换到其他组，再折叠写入轨所在的组');
  }
  hidden.delete(state.focus);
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
/** Notes of the other tracks step back while writing. */
export function trackColor(r: number) {
  return !state.gallery && r !== state.focus ? '#c5c5c5' : ownColor(r);
}
export function ownColor(r: number) {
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
  render();
  document.querySelector<HTMLElement>(`[data-a="visibility:${r}"]`)?.focus({ preventScroll: true });
  autosave();
}

export function selectRail(r: number) {
  chooseTrack(r);
  render();
  autosave();
}
