import { licenseBadge, packBadge, playbackButton } from './playback-display.ts';
import { zoomMin } from './time-zoom.ts';
import { ink } from './workspace.js';
import { instrumentMark, cube, voiceName } from './instruments.js';
import { state } from './session.js';
import { btn, ic, on, esc } from './dom.js';
function switcher() {
  return (
    '<div class="switch views">' +
    btn('write', ic('keys') + '写音', '多轨写音', on(state.writing), !!state.trial, state.writing) +
    btn(
      'arrange',
      ic('arrange') + '编排',
      '编排 · 移动和重复片段',
      on(!state.writing),
      !!state.trial,
      !state.writing,
    ) +
    '</div>'
  );
}
const sources = [
  ['rs', '我的编曲', '只听我的编曲，静音原曲'],
  ['ref', '原曲', '只听导入的原曲，方便对照旋律和节奏'],
  ['mix', '一起听', '编曲和原曲一起播放，检查节奏与音高是否对齐'],
];
function monitor() {
  if (!state.p.ref) return '';
  return (
    '<div class="switch monitor" role="group" aria-label="播放来源">' +
    sources
      .map(([id, label, description]) =>
        btn('mode:' + id, label, description, on(state.mode === id), false, state.mode === id),
      )
      .join('') +
    '</div>'
  );
}
function tools() {
  const disabled = !!state.trial || (state.gallery && state.writing);
  const editingTools = state.writing
    ? '<div class="paint">' +
      btn('pencil', ic('pen') + '画笔', '写音 · P', on(state.tool === 'pen'), disabled, state.tool === 'pen') +
      btn(
        { 'data-a': 'brush', 'aria-haspopup': 'dialog' },
        instrumentMark(ink(), 16) +
          cube(ink()) +
          '<span class="brushVoice">' +
          esc(voiceName(ink())) +
          '</span>',
        '更换当前整轨音色 · ' + voiceName(ink()),
        '',
        disabled,
      ) +
      btn('pointer', ic('arrow') + '框选', '框选 · V', on(state.tool === 'select'), disabled, state.tool === 'select') +
      '</div>'
    : btn('split', ic('cut') + '拆分', '在播放头拆分 · S', '', !state.sel.length || disabled) +
      btn('dup', ic('copy') + '复制', '复制片段 · Ctrl D', '', !state.sel.length || disabled);
  return (
    '<div class="viewBox">' +
    switcher() +
    '</div><div class="group">' +
    btn('back', ic('back'), '回到开头或循环起点') +
    btn('play', ic('play'), '播放 / 暂停 · 空格', 'white') +
    btn('loop', ic('loop'), '循环选区 · L', on(state.loop), false, !!state.loop, '循环选区') +
    '<output id="clock"></output>' +
    monitor() +
    playbackButton() +
    packBadge() +
    licenseBadge() +
    '<i></i>' +
    editingTools +
    '</div>' +
    '<div class="group right">' +
    btn('less', ic('minus'), '缩小时间刻度') +
    '<input aria-label="时间缩放" data-tip="拖动调整时间刻度 · Ctrl + 滚轮缩放" type="range" id="zoom" min="' +
    zoomMin() +
    '" max="64" step="any" style="padding-inline:0" value="' +
    state.z +
    '">' +
    btn('more', ic('plus'), '放大时间刻度') +
    '</div>'
  );
}

export { tools };
