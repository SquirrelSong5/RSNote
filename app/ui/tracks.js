import { currentNotes } from './workspace.js';
import { esc, btn, on, ic, $ } from './dom.js';
import { tint, instrumentMark, cube, shelfButton } from './instruments.js';
import { vis, voice, base, heard } from '../domain/score.js';
import { state } from './session.js';
function trackHead(r) {
  const tr = state.p.tracks[r],
    v = tr.i,
    mixed = tr.clips.some((c) => c.ns.some((n) => vis(c, n) && n.i !== v));
  return (
    '<div class="rail" style="--tone:' +
    tint(v) +
    '"><span class="instrument" title="' +
    voice[v] +
    ' · 底座 ' +
    base[v] +
    '">' +
    instrumentMark(v, 18) +
    cube(v) +
    '</span><div class="name"><b title="' +
    esc(tr.name) +
    '">' +
    esc(tr.name) +
    '</b>' +
    btn(
      'instrument:' + r,
      voice[v] + '<small>' + base[v] + '</small>' + (mixed ? ' · 混合' : ''),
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
function auxHead() {
  const list = state.p.tracks.filter((q) => q.aux);
  return (
    '<div class="rail">' +
    btn(
      'fold',
      ic('down', 15) + '延音辅助　' + list.length,
      '折叠或展开辅助声部',
      state.fold ? 'fold' : '',
    ) +
    '<div class="fill"></div>' +
    btn('auxmute', 'M', '整组静音', on(list.every((q) => q.mute))) +
    '</div>'
  );
}
function listHeader() {
  return (
    '<div class="listHead"><b>音轨</b><small>' +
    state.p.tracks.length +
    '</small><div class="fill"></div>' +
    btn('add', ic('plus', 15) + '添加音轨', '添加音轨', 'add', !!state.trial) +
    '</div>'
  );
}
function sidebar() {
  const box = $('#trackList');
  if (!state.writing) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  const prev = $('.trackRows')?.scrollTop ?? 0;
  if (state.library != null) {
    const y = $('.tones')?.scrollTop;
    box.innerHTML =
      '<div class="listHead">' +
      btn('libraryBack', ic('left') + '返回音轨') +
      '<div class="fill"></div><small>选择音色</small></div>' +
      '<div class="tones">' +
      voice.map((_, i) => shelfButton(i)).join('') +
      '</div>' +
      '<div class="apply"><span>点选后写音，或拖到琴格</span>' +
      btn(
        'applyTone',
        (currentNotes().length ? '整轨换为' : '设为默认音色 · ') + voice[state.library],
        '应用到整条音轨',
        'white',
      ) +
      '</div>';
    if (y != null) $('.tones').scrollTop = y;
    else $('.tone.on').scrollIntoView({ block: 'nearest' });
    return;
  }
  let list = '',
    aux = false;
  state.p.tracks.forEach((tr, r) => {
    if (tr.aux && !aux) {
      list += '<div class="tr aux">' + auxHead() + '</div>';
      aux = true;
    }
    if (tr.aux && state.fold) return;
    list +=
      '<div class="tr lane ' +
      (state.focus === r ? 'focused ' : '') +
      (!heard(r, state.p) ? 'mutedTrack' : '') +
      '" data-r="' +
      r +
      '">' +
      trackHead(r) +
      '</div>';
  });
  box.innerHTML =
    listHeader() +
    (state.p.ref
      ? '<div class="switch monitor">' +
        ['rs', 'ref', 'mix']
          .map((m, i) => btn('mode:' + m, ['红石', '原曲', '叠听'][i], '', on(state.mode === m)))
          .join('') +
        '</div>'
      : '') +
    '<div class="trackRows">' +
    list +
    '</div>';
  $('.trackRows').scrollTop = prev;
}

export { listHeader, auxHead, trackHead, sidebar };
