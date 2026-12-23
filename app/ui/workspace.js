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
import { clamp } from '../domain/score.js';
import { syncRollDrag, rollDrag } from './roll-drag.ts';
import { drawResizeHint } from './note-length.ts';
import { describeOp } from './trial.js';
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
    ? '<b>' + esc(state.trial.name) + '</b>' + trialScope(state.trial) +
      '<div class="fill"></div><div class="switch">' +
      btn('before', '听原来的', '', on(state.before)) +
      btn('after', '听改后的', '', on(!state.before)) +
      '</div>' +
      btn('discard', '不要') +
      btn('accept', '采用', '', 'white')
    : '<span class="status">' +
      esc(statusText()) +
      '</span><span id="hover"></span><div class="fill"></div>';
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
// One change is written out. More open as a list where each can be left out.
function trialScope({ ops, proposal, s }) {
  if (ops.length === 1) return '<span class="trial-scope">' + esc(describeOp(ops[0], s.tracks)) + '</span>';
  const kept = proposal.only?.length ?? ops.length;
  return btn('trialops', (kept < ops.length ? '选了 ' + kept + ' / ' : '') + ops.length + ' 处修改', '看改了哪里，去掉不要的', 'light');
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
