import { voice } from '../domain/score.js';
import { ink } from './workspace.js';
import { instrumentMark, cube } from './instruments.js';
import { state } from './session.js';
import { btn, ic, on, esc } from './dom.js';
function switcher() {
  return (
    '<div class="switch views">' +
    btn('write', ic('keys') + '写音', '写音 · 编辑当前音轨', on(state.writing), !!state.trial) +
    btn(
      'arrange',
      ic('arrange') + '编排',
      '编排 · 移动和重复片段',
      on(!state.writing),
      !!state.trial,
    ) +
    '</div>'
  );
}
function tools() {
  const adv = state.beat,
    disabled = !!state.trial;
  const editingTools = state.writing
    ? '<div class="paint">' +
      btn('pencil', ic('pen') + '画笔', '写音 · P', on(state.tool === 'pen'), disabled) +
      btn(
        'brush',
        instrumentMark(ink(), 16) + cube(ink()) + voice[ink()] + ic('down', 12),
        '选择写入音色',
        on(state.library != null),
        disabled,
      ) +
      '</div>' +
      btn('pointer', ic('arrow') + '框选', '框选 · V', on(state.tool === 'select'), disabled)
    : btn('split', ic('cut') + '拆分', '在播放头拆分 · S', '', !state.sel.length || disabled) +
      btn('dup', ic('copy') + '复制', '复制片段 · Ctrl D', '', !state.sel.length || disabled);
  const ref =
    state.writing && state.p.tracks.length > 1
      ? '<select id="ghost" title="在琴格中淡显另一条音轨"><option value="-1">参照音 · 关</option>' +
        state.p.tracks
          .map((r, i) =>
            i === state.focus
              ? ''
              : '<option value="' +
                i +
                '" ' +
                (state.guide === i ? 'selected' : '') +
                '>参照 · ' +
                esc(r.name) +
                '</option>',
          )
          .join('') +
        '</select>'
      : '';
  return (
    '<div class="viewBox">' +
    switcher() +
    '</div><div class="group">' +
    btn('back', ic('back'), '回到开头或循环起点') +
    btn('play', ic('play'), '播放 / 暂停 · 空格', 'white') +
    btn('loop', ic('loop'), '循环选区 · L', on(state.loop)) +
    '<output id="clock"></output><i></i>' +
    editingTools +
    '</div>' +
    '<div class="group right">' +
    ref +
    (adv ? btn('tempo', state.p.bpm + ' BPM　' + state.p.meter + '/4', '速度和拍号') : '') +
    btn('beat', (state.beat ? '节拍' : '红石刻') + ic('down', 13), '切换刻线与节拍线') +
    '<i></i>' +
    btn('less', ic('minus'), '缩小时间刻度') +
    '<input aria-label="时间缩放" type="range" id="zoom" min="' +
    (state.writing ? 7 : 1) +
    '" max="64" value="' +
    state.z +
    '">' +
    btn('more', ic('plus'), '放大时间刻度') +
    '</div>'
  );
}

export { tools };
