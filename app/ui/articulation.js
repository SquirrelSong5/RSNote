import { bindDisclosures, disclosure } from './disclosure.ts';
import { clearDrop } from './palette.js';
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
  hits,
  spanOf,
} from '../domain/score.js';
import { curr, update } from './history.js';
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
    const step = pulseStep(n, n.tail);
    if (step * state.z >= 3)
      ticks = '<span class="pulseMarks" style="--step:' + step * state.z + 'px"></span>';
    if (span * state.z >= 100) ticks += '<span class="spanTag">' + tailText(n, span) + '</span>';
  } else if (state.z >= 30) ticks = drumKey(n.k, n.i);
  return ticks + '<span class="durationEdge" data-tip="拖动右边缘调整时长 · 点击设置"></span>';
}
function durationDialog() {
  if (!state.writing || state.selected.length !== 1) return tip('请先点选一个音符');
  const item = targets()[0];
  if (!item || item.j !== state.focus) return tip('请切换到所选音符所在的音轨');
  const { n, c } = item,
    limit = roomFor(curr(), c, n);
  if (playing) pause();
  hush();
  const visible = clipSpans(c).get(n.id) ?? 1;
  const ticks = clamp(n.tail ? visible : 12, 2, Math.max(limit, 2));
  let kind = visible > 1 ? n.tail.kind : 'natural';
  const modes = Object.entries(durationNames)
    .map(
      ([value, label]) =>
        '<button type="button" data-kind="' +
        value +
        '" ' +
        (value !== 'natural' && limit < 2 ? 'disabled' : '') +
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
      '<div id="boundary"></div></div>',
    () => {
      const tail = setting();
      if (!check()) return false;
      if (JSON.stringify(tail) !== JSON.stringify(n.tail))
        update('时长 · ' + durationNames[kind], () => commitTail(c, n, tail));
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
    $$('#duration [data-kind]').forEach((b) => {
      b.classList.toggle('on', b.dataset.kind === kind);
      b.setAttribute('aria-pressed', b.dataset.kind === kind);
    });
    $('#modeHelp').textContent = {
      natural: '触发一次，让原版采样自然结束。响多久取决于音色和音高。',
      hold: '按音色和音高补触发同音。试听会减弱补音，原版音符盒每次触发的响度相同。',
      fade: '重复触发同音，逐次降低试听音量。原版红石信号强度不能调音量。',
      repeat: '按指定间隔等强度重复触发。适合鼓点、颤音和节奏型。',
    }[kind];
    len.disabled = natural;
    len.closest('label').hidden = natural;
    interval.disabled = kind !== 'repeat';
    $('#repeatField').hidden = interval.disabled;
    interval.max = Math.max(1, +len.value - 1);
    const valid = check();
    $('#audition').disabled = !valid;
    dlg.querySelector('[type=submit]').disabled = !valid;
    $('#boundary').textContent =
      limit < 2
        ? '下一格已有同音或片段边界。移开后可延长。'
        : limit < maxSpan
          ? '到下一个同音或片段边界，最长 ' + limit + ' 刻。'
          : '每刻 0.1 秒。最后一次触发后仍有自然尾音。';
    $('#secs').textContent = natural
      ? '单次起音'
      : valid
        ? (+len.value / 10).toFixed(1) + ' 秒'
        : '';
    $('#triggerDetails').hidden = !valid;
    if (!valid) {
      $('#planBars').textContent = '时长需为 2 至 ' + limit + ' 的整数，间隔需小于时长。';
      return;
    }
    const tmp = { ...n, tail: setting() },
      plan = hits(tmp),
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
          ' 刻</span><span>试听音量 ' +
          Math.round(h.level * 100) +
          '%</span></div>',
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
function startResize(e, id) {
  const c = curr().clips.find((c) => c.ns.some((n) => n.id === id)),
    n = c.ns.find((n) => n.id === id);
  const span = clipSpans(c).get(id) ?? 1;
  if (playing) pause();
  hush();
  state.selected = [id];
  render();
  state.drag = {
    kind: 'resizeNote',
    x: e.clientX,
    c,
    n,
    span,
    max: roomFor(curr(), c, n),
    ticks: span,
  };
}
function resizeNote(e, d) {
  const raw = d.span + Math.round((e.clientX - d.x) / state.z);
  d.ticks = clamp(raw, 1, d.max);
  d.moved ||= Math.abs(e.clientX - d.x) >= 3;
  const el = $('[data-n="' + d.n.id + '"]');
  if (!el) return;
  const tmp = { ...d.n, tail: resizedTail(d) };
  el.style.width = Math.max(3, d.ticks * state.z - 1.5) + 'px';
  el.innerHTML = noteBody(tmp, d.ticks);
  const label =
    tailText(tmp, d.ticks) +
    '　' +
    d.ticks +
    ' 刻　·　' +
    hits(tmp).length +
    ' 次触发' +
    (raw > d.max ? '　已到边界' : '');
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
function resizedTail(d) {
  if (d.ticks === 1) return undefined;
  const tail = { kind: d.n.tail?.kind ?? 'hold', ticks: d.ticks };
  if (tail.kind === 'repeat') tail.step = Math.min(d.n.tail.step, d.ticks - 1);
  return tail;
}
function endResize(e, d) {
  resizeNote(e, d);
  clearDrop();
  if (!d.moved) {
    render();
    return durationDialog();
  }
  if (d.ticks === d.span) {
    render();
    if (d.max === d.span) tip('已到下一个同音或片段边界');
    return;
  }
  update('调整时长', () => commitTail(d.c, d.n, resizedTail(d)));
  listenNote(d.n, d.ticks);
}

export { startResize, resizeNote, endResize, noteBody, durationButton, durationDialog };
