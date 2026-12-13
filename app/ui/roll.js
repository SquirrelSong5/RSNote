import { paintOverview } from './roll-overview.ts';
import { noteBody } from './articulation.js';
import { tint } from './instruments.js';
import { x, selBox } from './timeline.js';
import { trackNotes, pad, pitch, voice, spansFor, pulseStep, fmt } from '../domain/score.js';
import { ink, viewWidth, drumKey } from './workspace.js';
import { state } from './session.js';
import { $, ic } from './dom.js';
function keyboard() {
  const box = $('#lower');
  box.hidden = !state.writing;
  if (!state.writing) {
    box.innerHTML = '';
    return;
  }
  const inst = ink(),
    src = (state.before && state.trial ? state.trial.s : state.p).tracks[state.focus],
    ns = trackNotes(src),
    drum = [7, 8, 9].includes(inst);
  state.rowH = Math.max(26, Math.floor((box.clientHeight * 64) / 25) / 64);
  box.style.setProperty('--keyH', state.rowH + 'px');
  let keys = '',
    rows = '',
    tiles = '';
  for (let k = 24; k >= 0; k--) {
    const label = drum ? '#' + pad(k) : pitch(k, inst),
      sh = drum ? (k % 2 ? ' sharp' : '') : label.includes('♯') ? ' sharp' : '';
    keys +=
      '<button class="pkey' +
      sh +
      '" data-a="hear:' +
      k +
      '" data-tip="试听 ' +
      voice[inst] +
      ' · ' +
      label +
      ' · 调音 ' +
      k +
      ' 次">' +
      (state.pro ? '<small>' + k + '</small>' : '') +
      label +
      '</button>';
    rows += '<div class="pitch' + sh + '"></div>';
  }
  const selection = new Set(state.selected);
  const spans = spansFor(src),
    ghostSpans =
      state.guide >= 0 && state.p.tracks[state.guide]
        ? spansFor(state.p.tracks[state.guide])
        : null;
  const width = viewWidth();
  const layers = [];
  function tile(n, ghost = false) {
    const span = (ghost ? ghostSpans : spans).get(n.id) ?? 1;
    const tag = voice[n.i],
      w = Math.max(1, span * state.z - Math.min(1.5, state.z * 0.25));
    return (
      '<i class="tile ' +
      (ghost
        ? 'ghost'
        : (selection.has(n.id) ? 'chosen ' : '') + (n.i !== inst ? 'different' : '')) +
      '" ' +
      (ghost
        ? ''
        : 'data-n="' +
          n.id +
          '" data-span="' +
          span +
          '" data-step="' +
          (n.tail ? pulseStep(n, n.tail) : 1) +
          '" data-voice-name="' +
          tag +
          '" data-tick="' +
          n.t +
          '" data-key="' +
          n.k +
          '"') +
      ' style="--tone:' +
      tint(n.i) +
      ';left:' +
      (x(n.t) + Math.min(0.6, state.z / 10)) +
      'px;top:' +
      ((24 - n.k) * state.rowH + 1) +
      'px;width:' +
      w +
      'px" aria-label="' +
      tag +
      ' ' +
      drumKey(n.k, n.i) +
      ' ' +
      fmt(n.t) +
      '">' +
      (w >= 3 ? noteBody(n, span, ghost) : '') +
      '</i>'
    );
  }
  function visible(notes, map, ghost) {
    layers.push({notes:notes.filter(n => x(n.t) < width && x(n.t + (map.get(n.id) ?? 1)) > 0), spans:map, ghost});
  }
  if (ghostSpans) visible(trackNotes(state.p.tracks[state.guide]), ghostSpans, true);
  visible(ns, spans, false);
  const dense = layers.reduce((count,layer) => count + layer.notes.length, 0) > 1400;
  if (!dense) for (const layer of layers)
    for (const n of layer.notes) tiles += tile(n, layer.ghost);
  let hint = !ns.length
    ? '<div class="first">' + ic('pen', 19) + '点格子，写下' + voice[inst] + '的第一个音</div>'
    : '';
  const lines = state.beat || state.z < 4 ? state.timeLines : '';
  box.innerHTML =
    '<div id="roll" class="' +
    (drum ? 'drums' : '') +
    '"><div class="keyboard">' +
    keys +
    '</div><div id="grid" class="strip ' +
    state.tool +
    '" style="' + (state.z < 4 ? 'background-image:none;' : '') + '--ink:' +
    tint(inst) +
    ';--z:' +
    state.z +
    'px;--sx:' +
    -state.scroll +
    'px">' +
    rows +
    lines +
    tiles +
    selBox() +
    hint +
    '</div></div>';
  if (dense) paintOverview($('#grid'), layers, selection);
}

export { keyboard };
