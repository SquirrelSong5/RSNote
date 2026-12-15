import { clamp, clipSpans, vis } from '../domain/score.js';
import { timelineLength } from './history.js';
import { state } from './session.js';
import { viewWidth } from './workspace.js';

let target = { z: 1, scroll: 0 };
let minimum = 1;
let fitted: { project: object; z: number; scroll: number } | undefined;

function extent() {
  if (!state.writing || state.gallery) {
    let end = timelineLength();
    for (const m of state.p.marks) end = Math.max(end, m.t + 1);
    for (const [t] of state.p.lyrics) end = Math.max(end, t + 1);
    return [0, end];
  }
  let start = Infinity,
    end = 0;
  const track = state.p.tracks[state.focus];
  for (const c of track.clips) {
    const spans = clipSpans(c);
    for (const n of c.ns)
      if (vis(c, n)) {
        start = Math.min(start, n.t);
        end = Math.max(end, n.t + (spans.get(n.id) ?? 1));
      }
  }
  if (!Number.isFinite(start)) {
    for (const c of track.clips) {
      start = Math.min(start, c.a);
      end = Math.max(end, c.b);
    }
  }
  return Number.isFinite(start) ? [start, end] : [0, 0];
}

// Recompute when the project, view, focused track or available width changes.
// A restored wider working view stays intact until the user requests a fit.
export function prepareZoom(force = false) {
  const [first, end] = extent();
  const width = viewWidth();
  const padding = Math.min(8, width / 4);
  const span = end - first;
  // Leave room for new notes on empty tracks and one more zoom step for tiny phrases.
  const z = Math.min(56, (width - 2 * padding) / (span || 64));
  target = { z, scroll: Math.max(0, first * z - padding) };
  const keepFit =
    fitted?.project === state.p && fitted.z === state.z && fitted.scroll === state.scroll;
  if (force || keepFit || !(state.z > 0) || !Number.isFinite(state.z)) {
    fitZoom();
  } else {
    fitted = undefined;
    state.z = Math.min(64, state.z);
    // Retain an already wider editing view across +/- and slider changes.
    minimum = Math.min(state.z, target.z);
    if (!Number.isFinite(state.scroll)) state.scroll = 0;
  }
}

export function fitZoom() {
  minimum = target.z;
  state.z = target.z;
  state.scroll = target.scroll;
  state.followPlayhead = false;
  fitted = { project: state.p, ...target };
}

export function zoomMin() {
  return minimum;
}

export function changeZoom(value: number, anchor?: number, navTick?: number) {
  if (!Number.isFinite(value)) return false;
  const before = state.z,
    left = state.scroll,
    width = viewWidth();
  if (value === 0 || (minimum === target.z && value <= minimum * (1 + 1e-10))) fitZoom();
  else {
    const next = clamp(value, zoomMin(), 64);
    if (next === before) return false;
    if (anchor != null) state.followPlayhead = false;
    const cursor = state.cursor * before - left;
    const ax = anchor ?? (cursor >= 0 && cursor <= width ? cursor : width / 2);
    const t = navTick ?? (ax + left) / before;
    const limit = navTick == null ? Infinity : Math.max(0, state.total * next - width);
    state.z = next;
    state.scroll = clamp(t * next - ax, 0, limit);
    fitted = undefined;
  }
  return before !== state.z || left !== state.scroll;
}

export function syncZoom() {
  const slider = document.querySelector<HTMLInputElement>('#zoom');
  if (!slider) return;
  const min = String(zoomMin());
  if (slider.min !== min) slider.min = min;
  if (Math.abs(slider.valueAsNumber - state.z) > 1e-10) slider.valueAsNumber = state.z;
  const fit = Math.abs(state.z - target.z) < 1e-10 && Math.abs(state.scroll - target.scroll) < 0.01;
  const label = fit ? (state.writing && !state.gallery ? '整轨' : '全曲') + ' · ' : '';
  slider.setAttribute('aria-valuetext', label + Number(state.z.toPrecision(4)) + ' 像素/刻');
}

// 1, 2, 5 × powers of ten. Keep loops bounded even on multi-hour scores.
export function rulerStep(z: number) {
  const required = Math.max(5, 68 / z);
  const unit = 10 ** Math.floor(Math.log10(required));
  return unit * ([1, 2, 5, 10].find((k) => k * unit >= required) ?? 10);
}
