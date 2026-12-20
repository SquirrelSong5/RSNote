import { prepareBases, baseDisplay, bindBases } from './track-bases.ts';
import { rangeButton } from './roll-pitch.ts';
import { trackPackMark } from './playback-display.ts';
import { buildDetailsShown } from './build-details.ts';
import { eyeButton, trackColor } from './roll-tracks.ts';
import { trackRows } from './groups.js';
import { esc, btn, tool, on, ic, $ } from './dom.js';
import { instrumentMark, voiceName } from './instruments.js';
import { vis, heard } from '../domain/score.js';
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
  const materials = baseDisplay(r);
  // 借用方块属于建造细节，默认只留提醒图标。
  const details = buildDetailsShown();
  const tr = state.p.tracks[r],
    v = tr.i,
    mixed = tr.clips.some((c) => c.ns.some((n) => vis(c, n) && n.i !== v));
  return (
    '<div class="rail" role="group" aria-label="选择音轨 ' + esc(tr.name) + '"' +
    (state.trial ? '' : ' tabindex="0"') +
    ' style="--tone:' +
    trackColor(r) +
    '">' +
    (state.writing
      ? ''
      : '<span class="index" aria-hidden="true">' + String(r + 1).padStart(2, '0') + '</span>') +
    '<span class="instrument">' +
    instrumentMark(v, 18) +
    (details ? materials.icon : '') +
    '</span>' +
    trackLabel(tr.name) +
    '<span class="voice"><span>' +
    esc(voiceName(v)) +
    '</span>' +
    trackPackMark(r) +
    (details ? materials.details : '') +
    materials.warning +
    (mixed ? ' · 混合' : '') +
    '</span></div>' +
    (state.writing ? eyeButton(r) : '') +
    btn('mute:' + r, 'M', '静音 · ' + tr.name, on(tr.mute) + ' ms', false, tr.mute) +
    btn('solo:' + r, 'S', '独奏 · ' + tr.name, on(tr.solo) + ' ms', false, tr.solo) +
    btn('options:' + r, ic('more', 16), '音轨选项', 'options') +
    (state.writing ? '<div class="chord-line">' +
      (!state.gallery && state.focus === r ? '<span>'+ic('pen',12)+'写入</span>' : '') +
      '<output data-chord="'+r+'">—</output>'+(!state.gallery && state.focus === r && details?rangeButton():'')+'</div>' : '') +
    '</div>'
  );
}
function listHeader(){
    return '<div class="btn-row track-summary"><span>音轨 <small>'+state.p.tracks.length+'</small></span>'+
      tool('overview','',{icon:'layers',size:17,hint:state.gallery?'退出叠层，回到上次编辑的音轨':'叠层 · 取消选轨，按原色查看各声部',name:'叠层',pressed:!!state.gallery,disabled:!!state.trial})+'</div>'
 }
let trackScroll = 0;
function sidebar() {
  prepareBases();
  const box = $('#trackList');
  trackScroll = $('.trackRows')?.scrollTop ?? trackScroll;
  const list = trackRows(
    (head) => '<div class="tr aux">' + head + '</div>',
    (tr, r) =>
      '<div class="tr lane ' +
      (!state.gallery && state.focus === r ? 'focused ' : '') +
      (!heard(r, state.p) ? 'mutedTrack' : '') +
      '" style="--tc:' + trackColor(r) + '" data-r="' +
      r +
      '">' +
      trackHead(r) +
      '<div class="strip laneInner"></div>' +
      '</div>',
  );
  box.innerHTML = '<div class="trackRows">' + list + '</div>';
  $('.trackRows').scrollTop = trackScroll;
  bindBases();
}

export { listHeader, sidebar };
