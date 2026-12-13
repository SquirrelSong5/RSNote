import { keyboard } from './roll.js';
import { sidebar } from './tracks.js';
import { durationButton } from './articulation.js';
import { tools } from './transport.js';
import { autosave } from './projects.js';
import { refreshAudio } from './audio.js';
import { clearDrop } from './palette.js';
import { state } from './session.js';
import { rail, x, axis, arrange, overview, head } from './timeline.js';
import { $, icons, btn, ic, esc, on } from './dom.js';
import { curr, findClip } from './history.js';
import { trackNotes, pitch, clamp, voice, fmt, base, all } from '../domain/score.js';
const currentNotes = () => trackNotes(curr());
const gridX = () => $('#ruler')?.getBoundingClientRect().left ?? rail();
const viewWidth = () => Math.max(1, $('#workspace').clientWidth - rail() - 8);
const drumKey = (k, i) => ([7, 8, 9].includes(i) ? '调音 ' + k : pitch(k, i));
const ink = () => state.library ?? curr().i;
function resetTools() {
  state.writing = true;
  state.library = null;
  clearDrop();
}
function chooseTrack(r) {
  if (state.focus !== r) {
    state.focus = r;
    state.sel = [];
    state.selected = [];
    state.edit = null;
    state.library = null;
    if (state.guide === r) state.guide = -1;
  }
}
function revealTrack() {
  const el = $('[data-r="' + state.focus + '"]');
  if (el) el.scrollIntoView({ block: 'nearest' });
}
function changeView(write, t) {
  state.library = null;
  state.writing = write;
  state.sel = [];
  state.selected = [];
  state.edit = null;
  state.tool = 'pen';
  state.folded.delete(curr().group || (curr().aux ? '延音辅助' : ''));
  if (write && state.z < 7) {
    let center =
      t ??
      (x(state.cursor) >= 0 && x(state.cursor) < viewWidth()
        ? state.cursor
        : (state.scroll + viewWidth() / 2) / state.z);
    state.z = defaultZoom();
    state.scroll = Math.max(0, center * state.z - viewWidth() * 0.22);
  }
  if (t != null) {
    state.cursor = Math.round(t);
    if (state.loop && (state.cursor < state.loop[0] || state.cursor >= state.loop[1]))
      state.loop = null;
    refreshAudio();
  }
  render(true);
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
Object.assign(icons, {
  arrange: 'M3 4h9v4H3zM15 4h6v4h-6zM7 11h13v3H7zM3 17h12v3H3z',
  more: 'M5 12h.1M12 12h.1M19 12h.1',
  left: 'M20 12H4m7-7-7 7 7 7',
});
function render(reset = false) {
  if (!state.p || $('#studio').hidden) return;
  if (state.guide === state.focus) state.guide = -1;
  clearDrop();
  $('#studio').classList.toggle('writing', state.writing);
  $('#arrange').hidden = state.writing;
  $('#lower').hidden = !state.writing;
  document.title = state.p.name + ' · RSNote';
  $('#project').textContent =
    state.p.name +
    (state.p.gameVersion ? ' · Java ' + state.p.gameVersion : '') +
    (state.dirty ? ' *' : '');
  $('#menus').innerHTML =
    ['文件', '编辑', '视图', '帮助'].map((l, i) => btn('menu:' + i, l)).join('') +
    btn('undo', ic('undo'), '撤销 · Ctrl Z', '', !state.historyList.length || !!state.trial) +
    btn('redo', ic('redo'), '重做 · Ctrl Shift Z', '', !state.future.length || !!state.trial);
  $('#session').innerHTML =
    btn('save', ic('save') + '保存', '保存工程 · Ctrl S', '', !!state.trial) +
    btn('export', ic('out') + '导出', '导出音频或乐谱', 'light', !!state.trial);
  $('#transport').innerHTML = tools();
  const bottom = $('footer');
  bottom.className = state.trial ? 'trial' : '';
  const n =
    state.selected.length === 1 ? currentNotes().find((n) => n.id === state.selected[0]) : null;
  let detail = n
    ? voice[n.i] +
      '　' +
      drumKey(n.k, n.i) +
      '　' +
      fmt(n.t) +
      (state.pro ? ' · 调音 ' + n.k + ' 次 · ' + base[n.i] : '')
    : state.selected.length
      ? '已选 ' + state.selected.length + ' 个音符'
      : state.sel.length
        ? '已选 ' + state.sel.length + ' 个片段'
        : '';
  const info = state.writing
    ? esc(curr().name) +
      (curr().name === voice[ink()] ? '' : '  /  ' + voice[ink()]) +
      '　·　' +
      currentNotes().length +
      ' 个音符'
    : state.p.tracks.length + ' 轨　·　' + all(state.p).length.toLocaleString() + ' 个音符';
  const hint = state.writing
    ? state.tool === 'pen'
      ? '点格子写音　·　拖右边缘延长　·　右键删除'
      : '拖动框选音符　·　按 P 返回写音'
    : '双击片段写音　·　拖动边缘裁剪　·　Alt 拖动复制';
  bottom.innerHTML = state.trial
    ? '<b>' +
      esc(state.trial.name) +
      ' · ' +
      state.trial.ids.length +
      ' 个音</b><span class="trial-scope">' +
      esc(state.trial.counts) +
      '</span>' +
      btn('early', '提前 1 刻') +
      btn('late', '推迟 1 刻') +
      btn('pitchdown', '调音 −1') +
      btn('pitchup', '调音 +1') +
      btn('trialvoice', '换音色') +
      '<span id="delta">' +
      (state.trial.d > 0 ? '+' : '') +
      state.trial.d +
      ' 刻 · 移调 ' +
      state.trial.k +
      (state.trial.v == null ? '' : ' · ' + voice[state.trial.v]) +
      '</span><div class="fill"></div><div class="switch">' +
      btn('before', '改前', '', on(state.before)) +
      btn('after', '改后', '', on(!state.before)) +
      '</div>' +
      btn('discard', '放弃') +
      btn('accept', '采用', '', 'white', !state.trial.d && !state.trial.k && state.trial.v == null)
    : '<span class="status">' +
      info +
      '</span><span id="hover"></span><div class="fill"></div>' +
      (state.range
        ? btn('clear', fmt(state.range[0]) + ' – ' + fmt(state.range[1]) + '　×', '清除时间选区') +
          btn('loop', '循环试听') +
          btn('alignrange', '对齐小节') +
          btn('selectrange', '选择轨道与音符')
        : '') +
      '<span class="detail">' +
      (detail || (!state.range ? hint : '')) +
      '</span>' +
      (n ? durationButton(n) : '') +
      (state.selected.length ? btn('notevoice', '所选换音色') : '') +
      (state.selected.length || state.sel.length ? btn('del', '删除') : '') +
      (state.sel.length || state.selected.length ? btn('trial', '试改所选', '', 'light') : '');
  sidebar();
  renderViewport();
  if (reset) revealTrack();
}
export function renderViewport() {
  state.timeLines = axis();
  keyboard();
  if (!state.writing) arrange(state.timeLines);
  else $('#arrange').innerHTML = '';
  overview();
  head();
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
