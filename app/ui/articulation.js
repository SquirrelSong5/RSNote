import { bindDisclosures, disclosure } from './disclosure.ts';
import { tint, instrumentMark, voiceName } from './instruments.js';
import { playing, pause, hush, listening, listenNote } from './audio.js';
import { targets } from './selection.js';
import { drumKey, render } from './workspace.js';
import { state } from './session.js';
import { btn, ic, tip, modal, $, dlg, $$ } from './dom.js';
import {
  clipSpans,
  tailText,
  pulseStep,
  roomFor,
  clamp,
  durationNames,
  fmt,
  commitTail,
  validTail,
  maxSpan,
  spanOf,
} from '../domain/score.js';
import { curr, update } from './history.js';
import { articulationLabel, noteRecording, recordingDiagnostic, recordingHits, recordingTiming, sampleLabel, usesRecording } from './recording-note.ts';
function durationButton(n) {
  const c = curr().clips.find((c) => c.ns.includes(n)),
    span = clipSpans(c).get(n.id) ?? 1;
  return btn(
    'duration',
    ic('clock', 14) + '时长　' + tailText(n, span),
    '音符时长与触发明细 · D',
    'durationBtn',
  );
}
function noteBody(n, span, ghost = false) {
  if (ghost) return '';
  let ticks = '';
  if (span > 1) {
    const step = usesRecording(n) ? 0 : pulseStep(n, n.tail);
    if (step * state.z >= 3)
      ticks = '<span class="pulseMarks" style="--step:' + step * state.z + 'px"></span>';
    if (span * state.z >= 100) ticks += '<span class="spanTag">' + tailText(n, span) + '</span>';
  }
  return ticks + '<span class="durationEdge" data-tip="拖动右边缘调整时长 · 点击设置"></span>';
}
function durationDialog() {
  if (!state.writing || state.selected.length !== 1) return tip('请先点选一个音符');
  const item = targets()[0];
  if (!item || item.j !== state.focus) return tip('请切换到所选音符所在的音轨');
  const { n, c } = item;
  if (playing) pause();
  hush();
  const visible = clipSpans(c).get(n.id) ?? 1;
  let kind = n.tail?.kind ?? 'natural';
  let limit = roomFor(curr(), c, n, kind === 'recording');
  const ticks = clamp(n.tail ? visible : 12, kind === 'recording' ? 1 : 2, Math.max(limit, 2));
  const names = { ...durationNames, recording: '录音时值' };
  const modes = Object.entries(names)
    .map(
      ([value, label]) =>
        '<button type="button" data-kind="' +
        value +
        '" ' +
        (value !== 'natural' && value !== 'recording' && roomFor(curr(), c, n) < 2 ? 'disabled' : '') +
        '>' +
        label +
        '</button>',
    )
    .join('');
  modal(
    '音符时长 · ' + voiceName(n.i) + ' ' + drumKey(n.k, n.i) + '　' + fmt(n.t),
    '<div id="duration"><div class="switch" role="group" aria-label="音符时长模式">' +
      modes +
      '</div><p id="modeHelp"></p>' +
      '<div class="durationFields"><label>时长<input id="ticks" type="number" min="2" max="' +
      limit +
      '" required value="' +
      ticks +
      '">刻</label><output id="secs"></output>' +
      '<label id="repeatField">每隔<input id="interval" type="number" min="1" required value="' +
      Math.min(n.tail?.step ?? 2, ticks - 1) +
      '">刻</label><div class="fill"></div><button type="button" id="audition">' +
      ic('speaker', 14) +
      '试听</button></div>' +
      '<div id="planBars"></div>' +
      disclosure('triggerDetails', '实际触发', '<div class="planList"></div>') +
      '<div id="boundary"></div>' +
      disclosure('duration-recording-details', '录音详情', '<small></small>') +
      '</div>',
    () => {
      const tail = setting();
      if (!check()) return false;
      if (JSON.stringify(tail) !== JSON.stringify(n.tail))
        update('时长 · ' + names[kind], () => commitTail(c, n, tail));
    },
    '应用',
  );
  bindDisclosures(dlg);
  $('#duration').style.setProperty('--tone', tint(n.i));
  dlg.querySelector('.dhead b').insertAdjacentHTML('afterbegin', instrumentMark(n.i, 21));
  const len = $('#ticks'),
    interval = $('#interval');
  function setting() {
    if (kind === 'natural') return undefined;
    const tail = { kind, ticks: +len.value };
    if (kind === 'repeat') tail.step = +interval.value;
    return tail;
  }
  function check() {
    return kind === 'natural' || (validTail(setting()) && +len.value <= limit);
  }
  function draw() {
    hush();
    const natural = kind === 'natural';
    const recording = kind === 'recording';
    limit = roomFor(curr(), c, n, recording);
    len.min = recording ? 1 : 2;
    len.max = limit;
    $$('#duration [data-kind]').forEach((b) => {
      b.classList.toggle('on', b.dataset.kind === kind);
      b.setAttribute('aria-pressed', b.dataset.kind === kind);
    });
    $('#modeHelp').textContent = {
      natural: '触发一次，让原版采样自然结束。响多久取决于音色和音高。',
      hold: '按音色和音高补触发同音。试听会减弱补音，原版音符盒每次触发的响度相同。',
      fade: '重复触发同音，逐次降低试听音量。原版红石信号强度不能调音量。',
      repeat: '按指定间隔等强度重复触发。适合鼓点、颤音和节奏型。',
      recording: '按谱面时值选择整段真实录音。原始音尾可以越过后续音符。',
    }[kind];
    len.disabled = natural;
    len.closest('label').hidden = natural;
    interval.disabled = kind !== 'repeat';
    $('#repeatField').hidden = interval.disabled;
    interval.max = Math.max(1, +len.value - 1);
    const valid = check();
    const tmp = { ...n, tail: setting() };
    const match = valid ? noteRecording(tmp) : null;
    if (match && match.kind !== 'legacy')
      $('#modeHelp').textContent = '按谱面选择整段真实录音。原始音尾可以越过后续音符。';
    $('#audition').disabled = !valid || match?.kind === 'missing';
    dlg.querySelector('[type=submit]').disabled = !valid;
    const boundary = $('#boundary');
    boundary.textContent =
      match?.kind === 'recording' ? '原样 · ' + articulationLabel(match.sample.layer.articulation) + ' · ' +
        recordingTiming(tmp.tail ? tmp.tail.ticks * 100 : undefined, match.sample.recordedDurationMs)
      : match?.kind === 'missing' ? '缺样 · ' + recordingDiagnostic(match.diagnostic)
      : recording ? '可写至 ' + limit + ' 刻。'
      : limit < 2
        ? '下一格已有同音或片段边界。移开后可延长。'
        : limit < maxSpan
          ? '到下一个同音或片段边界，最长 ' + limit + ' 刻。'
          : '每刻 0.1 秒。最后一次触发后仍有自然尾音。';
    const details = $('#duration-recording-details');
    details.hidden = match?.kind !== 'recording';
    details.querySelector('small').textContent = details.hidden ? '' : sampleLabel(match.sample);
    $('#secs').textContent = natural
      ? '单次起音'
      : valid
        ? (+len.value / 10).toFixed(1) + ' 秒'
        : '';
    $('#triggerDetails').hidden = !valid;
    if (!valid) {
      $('#planBars').textContent = '时长需为 ' + len.min + ' 至 ' + limit + ' 的整数，间隔需小于时长。';
      return;
    }
    const plan = recordingHits(tmp, match),
      span = spanOf(tmp);
    $('#planBars').innerHTML = plan
      .map(
        (h) =>
          '<i style="left:' +
          (h.offset / span) * 100 +
          '%;height:' +
          Math.max(3, h.level * 100) +
          '%;width:' +
          Math.min(12, 80 / span) +
          '%"></i>',
      )
      .join('');
    $('#triggerDetails-summary').textContent =
      plan.length +
      ' 次' +
      (plan.length > 1 ? '　·　间隔 ' + plan[1].offset + ' 刻' : '');
    $('.planList').innerHTML = plan
      .map(
        (h, j) =>
          '<div><span>' +
          (j ? '补音 ' + j : '起音') +
          '</span><span>' +
          fmt(n.t + h.offset) +
          '</span><span>第 ' +
          (n.t + h.offset) +
          ' 刻</span><span>' +
          (match?.kind === 'recording' ? '原始录音' : '试听音量 ' + Math.round(h.level * 100) + '%') +
          '</span></div>',
      )
      .join('');
  }
  for (const b of $$('#duration [data-kind]'))
    b.onclick = () => {
      kind = b.dataset.kind;
      draw();
    };
  len.oninput = () => {
    if (+len.value >= 2 && +interval.value >= +len.value) interval.value = +len.value - 1;
    draw();
  };
  interval.oninput = draw;
  $('#audition').onclick = () =>
    listening.length ? hush() : listenNote({ ...n, tail: setting() });
  draw();
}
function prepareResize(id) {
  const c = curr().clips.find((c) => c.ns.some((n) => n.id === id)),
    n = c.ns.find((n) => n.id === id);
  const span = clipSpans(c).get(id) ?? 1;
  if (playing) pause();
  hush();
  state.selected = [id];
  render();
  const recording = usesRecording(n);
  return {
    c,
    n,
    span,
    max: roomFor(curr(), c, n, recording),
    recording,
  };
}
function resizePreview(d, dt) {
  const ticks = clamp(d.span + dt, 1, d.max);
  return { ticks, note: { ...d.n, tail: resizedTail(d, ticks) } };
}
function drawResizeHint(e, d, dt) {
  const { ticks, note: tmp } = resizePreview(d, dt);
  const match = noteRecording(tmp);
  const label =
    tailText(tmp, ticks) +
    '　' +
    ticks +
    ' 刻　·　' +
    recordingHits(tmp, match, ticks).length +
    ' 次触发' +
    (match.kind === 'recording' ? ' · 原样 · ' + articulationLabel(match.sample.layer.articulation)
      : match.kind === 'missing' ? ' · 缺样' : '') +
    (d.span + dt > d.max ? '　已到边界' : '');
  let tip = $('#dropHint');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'dropHint';
    document.body.append(tip);
  }
  tip.textContent = label;
  tip.style.top = Math.max(5, e.clientY - 40) + 'px';
  tip.style.left = clamp(e.clientX + 9, 5, innerWidth - tip.offsetWidth - 6) + 'px';
}
function resizedTail(d, ticks) {
  if (ticks === 1) return undefined;
  if (d.recording) return { kind: 'recording', ticks };
  const tail = { kind: d.n.tail?.kind ?? 'hold', ticks };
  if (tail.kind === 'repeat') tail.step = Math.min(d.n.tail.step, ticks - 1);
  return tail;
}
function endResize(d, dt, moved) {
  if (!moved) {
    render();
    return durationDialog();
  }
  const { ticks, note } = resizePreview(d, dt);
  if (ticks === d.span) {
    render();
    if (d.max === d.span) tip('已到下一个同音或片段边界');
    return;
  }
  update('调整时长', () => commitTail(d.c, d.n, note.tail));
  listenNote(d.n, ticks);
}

export { prepareResize, resizePreview, drawResizeHint, endResize, noteBody, durationButton, durationDialog };
