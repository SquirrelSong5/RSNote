import { trackRows } from './groups.js';
import { markerButton } from './marker-button.ts';
import { esc, btn, tool, on, ic, $ } from './dom.js';
import { tint, instrumentMark, cube, voiceName } from './instruments.js';
import { vis, base, heard } from '../domain/score.js';
import { state } from './session.js';
function trackLabel(name) {
  const text = esc(name);
  return '<div class="name"><b data-tip="' + text + '">' + text + '</b>';
}
export function referenceHead() {
  const offset = (state.p.shift > 0 ? '+' : '') + state.p.shift + ' 刻';
  const disabled = !!state.trial;
  return (
    '<div class="rail"><span class="instrument">' +
    ic('wave', 18) +
    '</span>' +
    trackLabel(state.p.ref.name || '原曲') +
    btn('shift', offset, '参考音频偏移', 'voice', disabled) +
    '</div>' +
    btn(
      { 'data-a': 'referenceOptions', 'aria-controls': 'popup' },
      ic('more', 16),
      '原曲操作',
      'options',
      disabled,
    ) +
    '</div>'
  );
}
function trackHead(r) {
  const tr = state.p.tracks[r],
    v = tr.i,
    mixed = tr.clips.some((c) => c.ns.some((n) => vis(c, n) && n.i !== v));
  return (
    '<div class="rail" style="--tone:' +
    tint(v) +
    '">' +
    (state.writing
      ? ''
      : '<span class="index" aria-hidden="true">' + String(r + 1).padStart(2, '0') + '</span>') +
    '<span class="instrument" data-tip="' +
    esc(voiceName(v)) +
    ' · 底座 ' +
    base[v] +
    '">' +
    instrumentMark(v, 18) +
    cube(v) +
    '</span>' +
    trackLabel(tr.name) +
    btn(
      'instrument:' + r,
      '<span>' +
        esc(voiceName(v)) +
        '</span><small>' +
        base[v] +
        '</small>' +
        (mixed ? ' · 混合' : ''),
      '更换「' + tr.name + '」的音色',
      'voice',
    ) +
    '</div>' +
    btn('mute:' + r, 'M', '静音 · ' + tr.name, on(tr.mute) + ' ms') +
    btn('solo:' + r, 'S', '独奏 · ' + tr.name, on(tr.solo) + ' ms') +
    btn('options:' + r, ic('more', 16), '音轨选项', 'options') +
    '</div>'
  );
}
function listHeader() {
  const disabled = !!state.trial;
  return (
    '<div class="btn-row" role="group" aria-label="音轨与时间轴">' +
    tool('group', '新建分组', { icon: 'plus', size: 14, hint: '新建分组', disabled }) +
    tool('add', '添加音轨', { icon: 'plus', size: 14, hint: '添加音轨', disabled }) +
    markerButton(disabled) +
    '</div>'
  );
}
let trackScroll = 0;
function sidebar() {
  const box = $('#trackList');
  trackScroll = $('.trackRows')?.scrollTop ?? trackScroll;
  const list = trackRows(
    (head) => '<div class="tr aux">' + head + '</div>',
    (tr, r) =>
      '<div class="tr lane ' +
      (state.focus === r ? 'focused ' : '') +
      (!heard(r, state.p) ? 'mutedTrack' : '') +
      '" data-r="' +
      r +
      '">' +
      trackHead(r) +
      '<div class="strip laneInner"></div>' +
      '</div>',
  );
  box.innerHTML = '<div class="trackRows">' + list + '</div>';
  $('.trackRows').scrollTop = trackScroll;
}

export { listHeader, sidebar };
