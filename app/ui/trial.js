import { trialTransform } from '../domain/range-selection.js';
import { spanOf } from '../domain/score.js';
import { render } from './workspace.js';
import { refreshAudio } from './audio.js';
import { snap, push, changed } from './history.js';
import { state } from './session.js';
import { tip, modal, esc } from './dom.js';
import { voiceName } from './instruments.js';
import { voiceId } from '../domain/edit.js';
import { voices } from '../domain/catalog.js';
import { applyProposal } from '../domain/proposal-ops.ts';
function finishTrial(apply) {
  if (apply)
    push('采用建议', state.trial.s);
  else state.p.tracks = state.trial.s.tracks;
  state.loop = state.trial.old;
  state.trial = null;
  state.before = false;
  if (apply) changed();
  else {
    refreshAudio();
    render();
  }
  tip(apply ? '已采用，可以撤销' : '没有采用，原来的谱没变');
}

// A version 1 proposal: one group of notes on one track, moved in time or
// given another voice as a whole.
function startShift(a, ns, v) {
  const s = snap(),
    after = trialTransform(s, a.ids, { d: a.shift, v });
  if (!after) throw Error('建议会出界、撞上别的音或截短长音');
  const from = Math.min(...ns.map((n) => n.t)),
    to = Math.max(...ns.map((n) => n.t + spanOf(n)));
  state.followPlayhead = true;
  state.edit = null;
  state.sel = [];
  state.selected = a.ids;
  state.trial = {
    s,
    ids: a.ids,
    name: 'AI 的建议',
    ops: [{ op: 'note.set', track: a.track + 1, ids: a.ids, shift: a.shift, voice: v === null || v === undefined ? undefined : voices[v].id }],
    old: state.loop,
  };
  state.mode = 'rs';
  state.before = false;
  state.p.tracks = after.tracks;
  state.loop = [Math.max(0, Math.min(from, from + a.shift) - 2), Math.max(to, to + a.shift) + 4];
  state.cursor = state.loop[0];
  state.scroll = Math.max(0, state.loop[0] * state.z - 60);
  refreshAudio();
  render();
}

// A version 2 proposal from an agent: whole edit ops across tracks and a time
// range. Before and after share one loop, so both start and end together.
const signed = (n, up, down, unit) => (n > 0 ? up : down) + Math.abs(n) + unit;
/** One change in plain words, such as 「旋律 0–12 刻整体升 2 个半音」. */
export function describeOp(o, tracks) {
  const name = (r) => tracks[r - 1]?.name ?? '第 ' + r + ' 轨';
  const where = name(o.track) + (o.start === undefined ? ' ' : ' ' + o.start + '–' + o.end + ' 刻');
  const some = o.ids ? '的 ' + o.ids.length + ' 个音' : '';
  if (o.op === 'note.add') return name(o.track) + ' 第 ' + o.t + ' 刻加一个音';
  if (o.op === 'note.delete') return where + (some || '的音') + '删掉';
  const how = [
    o.op === 'note.copy' && '复制' + (o.to && o.to !== o.track ? '到 ' + name(o.to) : '一份'),
    o.transpose && signed(o.transpose, '升 ', '降 ', ' 个半音'),
    o.shift && signed(o.shift, '推迟 ', '提前 ', ' 刻'),
    o.voice && '换成' + voiceName(voiceId(o.voice)),
    o.a !== undefined && '改音量',
    o.tail !== undefined && '改时长',
    o.articulation !== undefined && '改奏法',
    o.soundRoute !== undefined && '改游戏里的声音',
  ].filter(Boolean);
  return where + (some || '整体') + how.join('，');
}
function proposalPreview(a, only, source) {
  const doc = { format: 'RSNote-prototype-1', project: { ...state.p, tracks: source.tracks }, view: {} };
  return applyProposal(doc, a, only ? { only } : {});
}
function showProposal(r, only) {
  const t = state.trial;
  state.p.tracks = r.doc.project.tracks;
  t.ids = r.changes.filter((c) => c.kind !== 'delete').map((c) => c.id);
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
    name: typeof a.label === 'string' && a.label ? a.label : 'AI 的建议',
    ops: a.ops,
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
    'AI 的建议',
    a.ops
        .map(
          (o, j) =>
            '<label><input type="checkbox" role="switch" name="op" value="' +
            (j + 1) +
            '"' +
            (chosen.has(j + 1) ? ' checked' : '') +
            '> ' +
            esc(describeOp(o, t.s.tracks)) +
            '</label>',
        )
        .join(''),
    (f) => {
      const pick = [...f.querySelectorAll('input[name=op]:checked')].map((x) => +x.value);
      if (!pick.length) return tip('至少留一处，都不要就点「不要」'), false;
      const next = pick.length === a.ops.length ? null : pick;
      showProposal(proposalPreview(a, next, t.s), next);
    },
    '只听选中的',
  );
}

export { finishTrial, startShift, startProposal, pickProposalOps };
