import { prepareBases, baseDisplay, bindBases } from './track-bases.ts';
import { trackPackMark } from './playback-display.ts';
import { buildDetailsShown } from './build-details.ts';
import { eyeButton, ownColor, trackColor, visibleTrack } from './roll-tracks.ts';
import { railWide } from './rail-width.ts';
import { effectsLaneShown } from './show-lanes.ts';
import { groupName, trackRows } from './groups.js';
import { esc, btn, tool, on, ic, $ } from './dom.js';
import { instrumentMark, voiceName } from './instruments.js';
import { vis, heard } from '../domain/score.js';
import { state } from './session.js';
function trackLabel(name, more = '') {
  const text = esc(name);
  return '<div class="name"><b data-tip="' + text + (more ? '\n' + esc(more) : '') + '">' + text + '</b>';
}
export function referenceHead() {
  const { shift } = state.p;
  const disabled = !!state.trial;
  return (
    '<div class="rail"><span class="instrument">' +
    ic('wave', 18) +
    '</span>' +
    trackLabel(state.p.ref.name || '原曲') +
    (shift ? '<span class="voice">' + (shift > 0 ? '晚 ' : '早 ') + Math.abs(shift) / 10 + ' 秒</span>' : '') +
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
  const writing = state.writing && !state.gallery && state.focus === r;
  const wide = railWide();
  const buttons =
    btn('mute:' + r, 'M', '静音 · ' + tr.name, on(tr.mute) + ' ms', false, tr.mute) +
    btn('solo:' + r, 'S', '独奏 · ' + tr.name, on(tr.solo) + ' ms', false, tr.solo);
  const open =
    '<div class="rail" role="group" aria-label="选择音轨 ' + esc(tr.name) + '"' +
    (state.trial ? '' : ' tabindex="0"') +
    ' style="--tone:' + trackColor(r) + '">' +
    (state.writing ? '' : '<span class="index" aria-hidden="true">' + String(r + 1).padStart(2, '0') + '</span>');
  if (!wide)
    return (
      open +
      '<span class="instrument">' + instrumentMark(v, 18) + '</span>' +
      trackLabel(tr.name, [voiceName(v) + (mixed ? ' · 混合' : ''), writing ? '正在写入' : ''].filter(Boolean).join('，')) +
      '</div>' + (details ? materials.compact : '') + buttons + '</div>'
    );
  return (
    open +
    '<span class="instrument">' + instrumentMark(v, 18) + (details ? materials.icon : '') + '</span>' +
    trackLabel(tr.name) +
    '<span class="voice"><span>' + esc(voiceName(v)) + '</span>' +
    trackPackMark(r) +
    (details ? materials.details : '') +
    materials.warning +
    (mixed ? ' · 混合' : '') +
    '</span></div>' +
    (state.writing ? eyeButton(r) : '') +
    buttons +
    btn('options:' + r, ic('more', 16), '音轨选项', 'options') +
    '</div>'
  );
}
function listHeader(){
    const {p,collapsed}=state;
    const extra=p.ref||p.lyrics.length||p.cues?.length||effectsLaneShown();
    return '<div class="btn-row track-summary"><span>音轨 <small>'+p.tracks.length+'</small></span>'+
      btn({'data-a':'add','aria-haspopup':'menu'},ic('plus',16),'添加音轨或录音','icon-btn',!!state.trial)+
      (extra?tool('collapse','',{icon:collapsed?'down':'up',size:15,hint:(collapsed?'展开':'收起')+'原曲、歌词、录音和特效',expanded:!collapsed}):'')+
      tool('overview','',{icon:'layers',size:17,hint:state.gallery?'退出叠层，回到上次编辑的音轨':'叠层 · 取消选轨，按原色查看各声部',name:'叠层',pressed:!!state.gallery,disabled:!!state.trial})+'</div>'
 }
let trackScroll = 0;
let drawnList = '';
function sidebar() {
  prepareBases();
  const box = $('#trackList');
  trackScroll = $('.trackRows')?.scrollTop ?? trackScroll;
  const list = trackRows(
    (head) => '<div class="tr aux">' + head + '</div>',
    (tr, r) =>
      '<div class="tr lane ' +
      (!state.gallery && state.focus === r ? 'focused ' : '') +
      (groupName(tr) ? 'grouped ' : '') +
      (!heard(r, state.p) ? 'mutedTrack ' : '') +
      (state.writing && !visibleTrack(r) ? 'hiddenTrack' : '') +
      '" style="--tc:' + ownColor(r) + '" data-r="' +
      r +
      '">' +
      trackHead(r) +
      '<div class="strip laneInner"></div>' +
      '</div>',
  );
  // Most edits leave the rails alone. Keep focus and hover when they do.
  if (list !== drawnList || !$('.trackRows')) {
    box.innerHTML = '<div class="trackRows">' + list + '</div>';
    drawnList = list;
    $('.trackRows').scrollTop = trackScroll;
  }
  bindBases();
}

export { listHeader, sidebar };
