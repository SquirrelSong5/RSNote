import { finishTrial } from './trial.js';
import { art } from './actions.js';
import { curr } from './history.js';
import { resetTools, defaultZoom, render } from './workspace.js';
import { pause, decodeRef } from './audio.js';
import { $, tip, btn, ic, esc } from './dom.js';
import { state } from './session.js';
import { D } from './media.js';
import { blank, track, groupNotes, note, uid, clamp, all } from '../domain/score.js';
function example() {
  let q = blank();
  q.name = '天龙八部之宿敌 · 副本';
  q.bpm = 97;
  q.ref = { name: '许嵩 · 天龙八部之宿敌', sample: true };
  q.lyrics = D.lyrics;
  q.tracks =
    '主旋律 长笛 和声 拨弦 贝斯 底鼓 小鼓 踩镲 钟琴 风铃 延音1 延音2 延音3 延音4 延音5 延音6'
      .split(' ')
      .map((name, r) => {
        let tr = track(name, [1, 2, 0, 3, 4, 7, 8, 9, 5, 6][r] ?? 0);
        tr.aux = r >= 10;
        tr.clips = groupNotes(
          D.notes.filter((n) => n[1] === r).map(([t, , i, k, a]) => note(t, i, k, a)),
        );
        return tr;
      });
  return q;
}
async function enter(q, view = {}) {
  clearTimeout(timerSave);
  if (state.p && !$('#studio').hidden && !(await persist())) return;
  pause();
  tip('正在准备工程…');
  await decodeRef(q.ref);
  resetTools();
  state.p = q;
  state.p.revision ??= uid();
  state.focus = clamp(view.focus || 0, 0, state.p.tracks.length - 1);
  state.writing = view.writing !== false;
  state.edit = null;
  state.sel = [];
  state.selected = [];
  state.cursor = view.cursor || 0;
  state.z = view.z || defaultZoom();
  state.scroll = view.scroll || 0;
  if (state.writing && state.z < 7) {
    state.z = defaultZoom();
    state.scroll = Math.max(0, state.cursor * state.z - 80);
  }
  state.range = view.range || null;
  state.loop = view.loop || null;
  state.beat = !!view.beat;
  state.pro = !!view.pro;
  state.trial = null;
  state.before = false;
  state.mode = q.ref && !all(state.p).length ? 'ref' : 'rs';
  state.guide = Number.isInteger(view.guide) && state.p.tracks[view.guide] ? view.guide : -1;
  state.historyList = [];
  state.future = [];
  state.dirty = false;
  state.collapsed = false;
  state.fold = !curr().aux;
  state.tool = 'pen';
  $('#home').hidden = true;
  $('#studio').hidden = false;
  $('#toast').hidden = true;
  $('#arrange').scrollTop = 0;
  render(true);
  autosave();
}
let timerSave;
function envelope() {
  return {
    format: 'RSNote-prototype-1',
    schema: 1,
    project: state.p,
    view: {
      cursor: state.cursor,
      z: state.z,
      scroll: state.scroll,
      focus: state.focus,
      writing: state.writing,
      guide: state.guide,
      range: state.range,
      loop: state.loop,
      beat: state.beat,
      pro: state.pro,
    },
  };
}
async function persist() {
  if (!state.p || state.trial) return true;
  try {
    await window.desktop.draft(envelope());
    return true;
  } catch (err) {
    alert('草稿写入失败，请另存工程。' + err.message);
    return false;
  }
}
function autosave() {
  clearTimeout(timerSave);
  timerSave = setTimeout(persist, 500);
}
async function home() {
  if (state.trial) return tip('请先结束试改');
  pause();
  clearTimeout(timerSave);
  if (!(await persist())) return;
  state.p = null;
  $('#studio').hidden = true;
  $('#home').hidden = false;
  document.title = 'RSNote · 红石音乐编辑器';
  art();
  const list = await window.desktop.recent();
  $('#recent').innerHTML = list.length
    ? list
        .map((r) =>
          btn(
            'recent:' + r.id,
            ic('clock') +
              '<span>' +
              esc(r.name) +
              '</span><small>' +
              new Date(r.date).toLocaleDateString() +
              '</small>',
          ),
        )
        .join('')
    : '<p class="muted">在这里继续上次的创作</p>';
}
async function recover(id) {
  const { project, view, backup } = await window.desktop.read(id);
  await enter(project, view);
  if (backup) tip('草稿损坏，已从上次备份恢复');
}
async function output(name, data) {
  return window.desktop.output(name, new Uint8Array(data));
}
async function save(as = false) {
  if (state.trial) return tip('请先结束试改');
  const rev = state.p.revision,
    id = state.p.id;
  if (
    (await window.desktop.save(envelope(), as)) &&
    state.p?.revision === rev &&
    state.p.id === id
  ) {
    state.dirty = false;
    render();
    tip('工程已保存');
    autosave();
  }
}
window.desktop.onClose(async () => {
  if (state.trial && !confirm('放弃未采用的试改并关闭？')) return window.desktop.finish(false);
  if (state.trial) finishTrial(false);
  clearTimeout(timerSave);
  window.desktop.finish(await persist());
});
export { autosave, enter, example, recover, home, save, output };
