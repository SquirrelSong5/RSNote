import { trialTransform } from '../domain/range-selection.js';
import { render } from './workspace.js';
import { refreshAudio } from './audio.js';
import { snap, push, changed } from './history.js';
import { state } from './session.js';
import { clipSpans, all, spanOf } from '../domain/score.js';
import { tip, modal, esc } from './dom.js';
import { applyProposal } from '../domain/proposal-ops.ts';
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
  if (state.trial.proposal) return tip('外部建议按操作采纳，不能在此微调');
  const d = state.trial.d + dt,
    k = state.trial.k + dk;
  const q = trialTransform(state.trial.s, state.trial.ids, { d, k, v });
  if (!q) return tip('时间或 MIDI 音高越界、音符冲突或会截短延音，已保留上次修改');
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

// A version 2 proposal from an agent: whole edit ops across tracks and a time
// range. Before and after share one loop, so both start and end together.
function describeOp(o) {
  const parts = ['轨 ' + o.track];
  if (o.start !== undefined) parts.push(o.start + '–' + o.end + ' 刻');
  if (o.ids) parts.push(o.ids.length + ' 个音');
  if (o.t !== undefined) parts.push('第 ' + o.t + ' 刻');
  if (o.shift) parts.push((o.shift > 0 ? '推迟 ' : '提前 ') + Math.abs(o.shift) + ' 刻');
  if (o.transpose) parts.push('移调 ' + (o.transpose > 0 ? '+' : '') + o.transpose);
  if (o.voice) parts.push('音色 ' + o.voice);
  if (o.to !== undefined) parts.push('到轨 ' + o.to);
  const verb = { 'note.set': '修改', 'note.add': '添加', 'note.copy': '复制', 'note.delete': '删除' }[o.op];
  return verb + ' · ' + parts.join(' · ');
}
function proposalPreview(a, only, source) {
  const doc = { format: 'RSNote-prototype-1', project: { ...state.p, tracks: source.tracks }, view: {} };
  return applyProposal(doc, a, only ? { only } : {});
}
function showProposal(r, only) {
  const t = state.trial,
    byTrack = new Map();
  for (const c of r.changes) byTrack.set(c.track, (byTrack.get(c.track) ?? 0) + 1);
  state.p.tracks = r.doc.project.tracks;
  Object.assign(t, {
    ids: r.changes.filter((c) => c.kind !== 'delete').map((c) => c.id),
    counts: [...byTrack]
      .map(([j, n]) => (state.p.tracks[j - 1]?.name ?? '轨 ' + j) + ' ' + n + ' 处')
      .join(' · '),
    summary: '改 ' + r.summary.set + ' · 增 ' + r.summary.add + ' · 删 ' + r.summary.delete,
  });
  t.proposal.only = only;
  state.selected = t.ids;
  state.loop = [...r.window];
  state.cursor = state.loop[0];
  state.before = false;
  refreshAudio();
  render();
}
function startProposal(a) {
  const s = snap(),
    r = proposalPreview(a, null, s);
  state.followPlayhead = true;
  state.edit = null;
  state.sel = [];
  state.trial = {
    s,
    ids: [],
    name: typeof a.label === 'string' && a.label ? a.label : '外部建议',
    d: 0,
    k: 0,
    v: null,
    old: state.loop,
    proposal: { a, only: null },
  };
  state.mode = 'rs';
  showProposal(r, null);
}
function pickProposalOps() {
  const t = state.trial;
  if (!t?.proposal) return;
  const { a, only } = t.proposal,
    chosen = new Set(only ?? a.ops.map((_, j) => j + 1));
  modal(
    '选择要采纳的操作',
    '<p>每项都在原稿上依次应用，改前和改后在同一循环范围内试听。</p>' +
      a.ops
        .map(
          (o, j) =>
            '<label><input type="checkbox" role="switch" name="op" value="' +
            (j + 1) +
            '"' +
            (chosen.has(j + 1) ? ' checked' : '') +
            '> ' +
            (j + 1) +
            ' · ' +
            esc(describeOp(o)) +
            '</label>',
        )
        .join(''),
    (f) => {
      const pick = [...f.querySelectorAll('input[name=op]:checked')].map((x) => +x.value);
      if (!pick.length) return tip('至少保留一项，或直接放弃试改'), false;
      const next = pick.length === a.ops.length ? null : pick;
      showProposal(proposalPreview(a, next, t.s), next);
    },
    '试听所选',
  );
}

export { adjust, startTrial, finishTrial, startProposal, pickProposalOps };
