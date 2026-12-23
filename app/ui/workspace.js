import {refreshClipHover} from './clip-range.ts';
import { noteLabel, revealNote } from './roll-pitch.ts';
import { syncRollTracks } from './roll-tracks.ts';
import { drawRoll, drawRollView } from './roll.ts';
import { findParts } from './roll-notes.ts';
import { sidebar } from './tracks.js';
import { tools } from './transport.js';
import { prepareZoom, syncZoom } from './time-zoom.ts';
import { autosave, showSaveStatus } from './projects.js';
import { refreshAudio } from './audio.js';
import { clearDrop, describeNote } from './palette.js';
import { state } from './session.js';
import { rail, axis, arrange, moveTime, overview, forgetOverview, head } from './timeline.js';
import { $, btn, ic, esc, on } from './dom.js';
import { curr, findClip } from './history.js';
import { clamp, fmt } from '../domain/score.js';
import { syncRollDrag, rollDrag } from './roll-drag.ts';
import { drawResizeHint } from './note-length.ts';
const gridX = () => $('#ruler')?.getBoundingClientRect().left ?? rail();
const viewWidth = () => Math.max(1, $('#workspace').clientWidth - rail() - 8);
const drumKey = noteLabel;
const ink = () => curr().i;
function resetTools() {
  state.writing = true;
  clearDrop();
}
function chooseTrack(r) {
  state.gallery = false;
  if (state.focus !== r) {
    state.focus = r;
    state.sel = [];
    state.selected = [];
    state.edit = null;
  }
}
function revealTrack() {
  const el = $('[data-r="' + state.focus + '"]');
  if (el) el.scrollIntoView({ block: 'nearest' });
}
function changeView(write, t) {
  state.writing = write;
  state.gallery = !write;
  state.sel = [];
  state.selected = [];
  state.edit = null;
  state.tool = 'pen';
  state.folded.delete(curr().group || (curr().aux ? '延音辅助' : ''));
  if (t != null) {
    state.cursor = Math.round(t);
    if (state.loop && (state.cursor < state.loop[0] || state.cursor >= state.loop[1]))
      state.loop = null;
    refreshAudio();
  }
  render(t != null);
  autosave();
}
function defaultZoom() {
  return clamp(Math.round((innerWidth - 300) / 62), 14, 32);
}
function openRoll(id, t) {
  if (state.trial) return;
  const c = findClip(id);
  changeView(true, t ?? (c ? Math.max(c.a, Math.ceil(state.scroll / state.z)) : undefined));
}
function statusText(velocityOf = (part) => part.note.a) {
  const [part] = state.selected.length === 1 && state.writing ? findParts(state.selected) : [];
  if (part) return describeNote({ ...part, note: { ...part.note, a: velocityOf(part) } });
  if (state.selected.length) return '已选 ' + state.selected.length + ' 个音符';
  return state.sel.length ? '已选 ' + state.sel.length + ' 个片段' : '';
}
/** The status line alone, with velocities that are still being dragged. */
export function drawStatus(velocityOf) {
  const line = $('footer .status');
  if (line) line.textContent = statusText(velocityOf);
}
function render(reset = false) {
  if (!state.p || $('#studio').hidden) return;
  syncRollTracks();
  clearDrop();
  $('#studio').classList.toggle('writing', state.writing);
  $('#studio').classList.toggle('overview-mode', state.gallery);
  $('#arrange').hidden = state.writing;
  const version = state.versionFile ? ' · ' + state.versionFile : '';
  document.title = state.p.name + version + ' · RSNote';
  $('#project').textContent =
    state.p.name + version +
    (state.p.gameVersion ? ' · Java ' + state.p.gameVersion : '') +
    (state.dirty ? ' *' : '');
  // Keep each menu's data-a index stable; 声音 (menu:4) is shown before 帮助 (menu:3).
  $('#menus').innerHTML = [[0, '文件'], [1, '编辑'], [2, '视图'], [4, '声音'], [3, '帮助']]
    .map(([i, l]) => btn('menu:' + i, l))
    .join('');
  $('#edit-tools').innerHTML =
    btn('undo', ic('undo'), '撤销 · Ctrl Z', '', !state.historyList.length || !!state.trial) +
    btn('redo', ic('redo'), '重做 · Ctrl Shift Z', '', !state.future.length || !!state.trial);
  showSaveStatus();
  $('#structure-launch').innerHTML =
    btn('engineering', '放进游戏', '预览结构，导出到游戏', '', !!state.trial);
  prepareZoom();
  $('#transport').innerHTML = tools();
  const bottom = $('footer');
  bottom.className = state.trial ? 'trial' : '';
  $('#footer-controls').innerHTML = state.trial
    ? '<b>' +
      esc(state.trial.name) +
      ' · ' +
      state.trial.ids.length +
      ' 个音</b><span class="trial-scope">' +
      esc(state.trial.counts) +
      '</span>' +
      (state.trial.proposal
        ? btn(
            'trialops',
            '操作 ' +
              (state.trial.proposal.only?.length ?? state.trial.proposal.a.ops.length) +
              '/' +
              state.trial.proposal.a.ops.length,
            '选择要采纳的操作',
          ) +
          '<span id="delta">' +
          esc(state.trial.summary) +
          '</span>'
        : '') +
      '<div class="fill"></div><div class="switch">' +
      btn('before', '改前', '', on(state.before)) +
      btn('after', '改后', '', on(!state.before)) +
      '</div>' +
      btn('discard', '放弃') +
      btn('accept', '采用', '', 'white')
    : '<span class="status">' +
      esc(statusText()) +
      '</span><span id="hover"></span><div class="fill"></div>' +
      (state.range
        ? btn('clear', fmt(state.range[0]) + ' – ' + fmt(state.range[1]) + ic('close', 14), '清除时间选区') +
          btn('loop', '循环试听') +
          btn('alignrange', '对齐小节') +
          btn('selectrange', '选择轨道与音符')
        : '');
  sidebar();
  syncZoom();
  state.timeLines = axis();
  syncRollDrag();
  drawRoll();
  if (state.writing) $('#arrange').innerHTML = '';
  else arrange(state.timeLines);
  finishView();
  if (reset) {
    revealTrack();
    revealNote();
  }
}
/** Pan, zoom, playback and drags. Keeps every element that takes input. */
export function renderViewport() {
  syncZoom();
  syncRollDrag();
  moveTime();
  if (state.writing) drawRollView();
  finishView();
}
function finishView() {
  if (!state.writing) refreshClipHover();
  overview();
  head();
  const d = rollDrag();
  if (d?.resize && d.moved && state.writing) drawResizeHint(d.point, d.resize, d.dt);
}

/** Only the canvases. An open editor in the rows keeps its place. */
export function repaint() {
  if (!state.p || $('#studio').hidden) return;
  forgetOverview();
  if (state.writing) drawRollView();
  overview();
}
// The canvases hold colours of the theme they were drawn in.
new MutationObserver(repaint).observe(document.documentElement, { attributeFilter: ['data-theme'] });

export {
  render,
  revealTrack,
  viewWidth,
  drumKey,
  gridX,
  defaultZoom,
  chooseTrack,
  ink,
  openRoll,
  changeView,
  resetTools,
};
