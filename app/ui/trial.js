import { trialTransform } from '../domain/range-selection.js';
import { render } from './workspace.js';
import { refreshAudio } from './audio.js';
import { snap, push, changed } from './history.js';
import { state } from './session.js';
import { clipSpans, all, spanOf } from '../domain/score.js';
import { tip } from './dom.js';
import { targets } from './selection.js';
function startTrial() {
  state.followPlayhead = true;
  let list = targets();
  if (!list.length) return tip('请先明确选择音符或片段；时间范围仅用于试听');
  const spans = new Map();
  for (const { c } of list) if (!spans.has(c)) spans.set(c, clipSpans(c));
  const ts = list.map((o) => o.n.t),
    a = Math.min(...ts),
    b = Math.max(...list.map(({ n, c }) => n.t + (spans.get(c).get(n.id) ?? 1) - 1));
  state.library = null;
  state.trial = {
    s: snap(),
    ids: list.map((o) => o.n.id),
    name: new Set(list.map((o) => o.j)).size > 1 ? '多轨' : state.p.tracks[list[0].j].name,
    d: 0,
    k: 0,
    counts: [...new Set(list.map((o) => o.j))]
      .map((j) => state.p.tracks[j].name + ' ' + list.filter((o) => o.j === j).length + ' 音')
      .join(' · '),
    v: null,
    old: state.loop,
  };
  state.before = false;
  state.mode = 'rs';
  state.loop =
    state.range && a >= state.range[0] && b < state.range[1]
      ? [...state.range]
      : [Math.max(0, a - 2), b + 5];
  state.cursor = state.loop[0];
  refreshAudio();
  render();
}
function adjust(dt, v = state.trial.v, dk = 0) {
  const d = state.trial.d + dt,
    k = state.trial.k + dk;
  const q = trialTransform(state.trial.s, state.trial.ids, { d, k, v });
  if (!q) return tip('时间或调音次数越界、音符冲突或会截短延音，已保留上次修改');
  state.p.tracks = q.tracks;
  Object.assign(state.trial, { d, k, v });
  state.before = false;
  const ids = new Set(state.trial.ids);
  for (const n of all(state.p))
    if (ids.has(n.id)) {
      state.loop[0] = Math.min(state.loop[0], n.t);
      state.loop[1] = Math.max(state.loop[1], n.t + spanOf(n));
    }
  refreshAudio();
  render();
}
function finishTrial(apply) {
  if (apply)
    push('试改 · ' + state.trial.name + ' ' + state.trial.ids.length + ' 个音', state.trial.s);
  else state.p.tracks = state.trial.s.tracks;
  state.loop = state.trial.old;
  state.trial = null;
  state.before = false;
  if (apply) changed();
  else {
    refreshAudio();
    render();
  }
  tip(apply ? '已采用，可一次撤销' : '已放弃，原稿未变');
}

export { adjust, startTrial, finishTrial };
