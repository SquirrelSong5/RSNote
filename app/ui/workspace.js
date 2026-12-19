import {refreshClipHover} from './clip-range.ts';
import { noteLabel, tuning, revealNote } from './roll-pitch.ts';
import { syncRollTracks } from './roll-tracks.ts';
import { resetScore } from './roll-overview.ts';
import { voiceName } from './instruments.js';
import { keyboard } from './roll.js';
import { sidebar } from './tracks.js';
import { durationButton } from './articulation.js';
import { tools } from './transport.js';
import { prepareZoom, syncZoom } from './time-zoom.ts';
import { autosave, showSaveStatus } from './projects.js';
import { refreshAudio } from './audio.js';
import { clearDrop } from './palette.js';
import { state } from './session.js';
import { rail, x, axis, arrange, overview, head } from './timeline.js';
import { $, btn, ic, esc, on } from './dom.js';
import { curr, findClip } from './history.js';
import { trackNotes, clamp, fmt, base, all } from '../domain/score.js';
import { syncRollDrag, rollDrag } from './roll-drag.ts';
import { drawResizeHint } from './articulation.js';
const currentNotes = () => trackNotes(curr());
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
function render(reset = false) {
  if (!state.p || $('#studio').hidden) return;
  syncRollTracks();
  resetScore();
  clearDrop();
  $('#studio').classList.toggle('writing', state.writing);
  $('#studio').classList.toggle('overview-mode', state.gallery);
  $('#arrange').hidden = state.writing;
  $('#lower').hidden = !state.writing;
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
    btn('engineering', '放进游戏', '预览结构，导出交付包', 'light', !!state.trial);
  prepareZoom();
  $('#transport').innerHTML = tools();
  $('#zoom').dataset.tip = '拖动调整时间刻度 · Alt + 滚轮缩放';
  const bottom = $('footer');
  bottom.className = state.trial ? 'trial' : '';
  const n =
    state.selected.length === 1 ? currentNotes().find((n) => n.id === state.selected[0]) : null;
  let detail = n
    ? esc(voiceName(n.i)) +
      '　' +
      drumKey(n.k, n.i) +
      '　' +
      fmt(n.t) +
      (state.pro ? ' · ' + tuning(n.k,n.i) + ' · ' + base[n.i] : '')
    : state.selected.length
      ? '已选 ' + state.selected.length + ' 个音符'
      : state.sel.length
        ? '已选 ' + state.sel.length + ' 个片段'
        : '';
  const info = state.gallery ? '叠层　·　'+state.p.tracks.length+' 轨' : state.writing
    ? esc(curr().name) +
      (curr().name === voiceName(ink()) ? '' : '  /  ' + esc(voiceName(ink()))) +
      '　·　' +
      currentNotes().length +
      ' 个音符'
    : state.p.tracks.length +
      ' 条音符轨' +
      (state.p.cues?.length ? '　·　' + state.p.cues.length + ' 段音频' : '') +
      '　·　' +
      all(state.p).length.toLocaleString() +
      ' 个音符';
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
        : btn('early', '提前 1 刻') +
          btn('late', '推迟 1 刻') +
          btn('pitchdown', '调音 −1') +
          btn('pitchup', '调音 +1') +
          '<span id="delta">' +
          (state.trial.d > 0 ? '+' : '') +
          state.trial.d +
          ' 刻 · 移调 ' +
          state.trial.k +
          (state.trial.v == null ? '' : ' · ' + esc(voiceName(state.trial.v))) +
          '</span>') +
      '<div class="fill"></div><div class="switch">' +
      btn('before', '改前', '', on(state.before)) +
      btn('after', '改后', '', on(!state.before)) +
      '</div>' +
      btn('discard', '放弃') +
      btn('accept', '采用', '', 'white', !state.trial.proposal && !state.trial.d && !state.trial.k && state.trial.v == null)
    : btn('adapt:health', ic('pulse', 16) + '音乐体检', '检查整个工程并定位问题，包括静音轨与折叠组', '', false, undefined, '音乐体检') +
      '<span class="status">' +
      info +
      '</span><span id="hover"></span><div class="fill"></div>' +
      (state.range
        ? btn('clear', fmt(state.range[0]) + ' – ' + fmt(state.range[1]) + ic('close', 14), '清除时间选区') +
          btn('loop', '循环试听') +
          btn('alignrange', '对齐小节') +
          btn('selectrange', '选择轨道与音符')
        : '') +
      '<span class="detail">' +
      detail +
      '</span>' +
      (n ? durationButton(n) : '') +
      (state.selected.length || state.sel.length ? btn('recording', ic('wave', 14) + '奏法与力度') : '') +
      (state.sel.length || state.selected.length ? btn('trial', '试改所选', '仅调整所选音符的时间与音高', 'light') +
        btn({ 'data-a': 'selectionOptions', 'aria-controls': 'popup' }, ic('more', 16), '所选音符或片段的更多操作') : '');
  sidebar();
  renderViewport();
  if (reset) {
    revealTrack();
    revealNote();
  }
}
export function renderViewport() {
  syncZoom();
  state.timeLines = axis();
  syncRollDrag();
  keyboard();
  if (!state.writing) {arrange(state.timeLines);refreshClipHover()}
  else $('#arrange').innerHTML = '';
  overview();
  head();
  const d = rollDrag();
  if (d?.resize && d.moved && state.writing) drawResizeHint(d.point, d.resize, d.dt);
}

export {
  render,
  revealTrack,
  viewWidth,
  drumKey,
  gridX,
  defaultZoom,
  chooseTrack,
  currentNotes,
  ink,
  openRoll,
  changeView,
  resetTools,
};
