import { voiceName } from './instruments.js';
import { fmt, heard, midi, pitch, tailText } from '../domain/score.js';
import { leavePiano, limitedByDefault, noteLabel, piano, positionPiano } from './roll-pitch.ts';
import { between, closeParts, hasNotes, noteRows, ownNotes, partBox, velocityKind, type Part } from './roll-notes.ts';
import { paintRoll } from './roll-canvas.ts';
import { trackColor } from './roll-tracks.ts';
import { drawVelocity, placeVelocity } from './velocity-lane.ts';
import { selBox } from './timeline.js';
import { ink, viewWidth } from './workspace.js';
import { $, ic, esc } from './dom.js';
import { state } from './session.js';

let shell = '';
let pulse = '';
let settle = 0;
let anchor = 0;
// Assistive technology and tests reach notes through real elements. More than
// this many in view cannot be told apart anyway.
const reachable = 300;

/** Full pass after an edit: keys, notes and the accessible note elements. */
export function drawRoll() {
  const box = $('#lower') as HTMLElement;
  $('#editor').hidden = !state.writing;
  if (!state.writing) {
    leavePiano();
    return;
  }
  closeParts();
  const inst = ink();
  const next = [inst, limitedByDefault()].join();
  if (!$('#roll')) {
    box.innerHTML = '<div id="roll"><div class="keyboard"></div><div id="grid" class="strip" role="group" aria-label="音符">' +
      '<div class="roll-view"><canvas id="roll-canvas" aria-hidden="true"></canvas></div><div id="notes"></div></div></div>';
    box.addEventListener('scroll', paint);
    shell = '';
  }
  if (shell !== next) {
    const focused = (document.activeElement as HTMLElement)?.closest<HTMLElement>('.pkey')?.dataset.midi;
    $('.keyboard').innerHTML = piano(inst);
    if (focused) $('[data-midi="' + focused + '"]')?.focus({ preventScroll: true });
    shell = next;
  }
  const grid = $('#grid') as HTMLElement;
  grid.classList.toggle('select', state.tool !== 'pen');
  grid.style.setProperty('--ink', trackColor(state.focus));
  for (const el of grid.querySelectorAll('.region, .headLine, .first')) el.remove();
  grid.insertAdjacentHTML('beforeend', selBox() + (hasNotes() ? ''
    : '<div class="first">' + ic('pen', 19) + '点格子，写下' + esc(voiceName(inst)) + '的第一个音</div>'));
  pulse = '';
  drawRollView();
  reach();
}

/** Pan, zoom and playback only repaint the canvas. */
export function drawRollView() {
  const box = $('#lower') as HTMLElement;
  placeVelocity();
  positionPiano(box);
  const hint = $('.first') as HTMLElement;
  if (hint) hint.style.top = box.scrollTop + box.clientHeight / 2 + 'px';
  $('#notes').style.transform = 'translateX(' + (anchor - state.scroll) + 'px)';
  paint();
  drawVelocity();
  clearTimeout(settle);
  settle = window.setTimeout(reach, 140);
}
function paint() {
  const box = $('#lower') as HTMLElement;
  const canvas = $('#roll-canvas') as HTMLCanvasElement;
  if (canvas && state.writing) paintRoll(canvas, viewWidth(), box.clientHeight, box.scrollTop);
}

function label({ note: n, span, r }: Part) {
  const missing = velocityKind({ note: n, r }) === 'missing';
  return voiceName(n.i) + ' ' + noteLabel(n.k, n.i) + ' ' + fmt(n.t) + (n.tail ? ' ' + tailText(n, span) : '') +
    ' 力度 ' + Math.round(n.a * 100) + '%' + (missing ? ' 缺录音' : '');
}
/** Rebuilds the invisible elements that stand for the notes in view. */
function reach() {
  clearTimeout(settle);
  const layer = $('#notes') as HTMLElement;
  if (!layer || !state.writing || !state.p) return;
  const chosen = new Set(state.selected);
  let parts = ownNotes(state.scroll / state.z, (state.scroll + viewWidth()) / state.z);
  if (parts.length > reachable) parts = parts.filter((h) => chosen.has(h.note.id)).slice(0, reachable);
  anchor = state.scroll;
  layer.style.transform = '';
  layer.innerHTML = parts.map((h) => {
    const b = partBox(h), n = h.note;
    return `<i class="tile${chosen.has(n.id) ? ' chosen' : ''}" role="img" data-n="${esc(n.id)}" data-tick="${n.t}" data-span="${h.span}" data-voice-name="${esc(voiceName(n.i))}" data-key="${n.k}"
      aria-label="${esc(label(h))}" style="left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px"></i>`;
  }).join('');
}

/** Keys, chord names and notes at the playhead. Runs once per tick. */
export function lightNotes() {
  const tick = Math.floor(state.cursor);
  const next = [tick, state.mode, state.scroll, state.z].join();
  if (pulse === next) return;
  const moved = pulse.split(',')[0] !== String(tick);
  pulse = next;
  if (!moved) return;
  for (const el of document.querySelectorAll<HTMLElement>('#roll .sounding, [data-chord].sounding')) {
    el.classList.remove('sounding');
    if (el.hasAttribute('data-chord')) el.textContent = '—';
  }
  if (state.mode !== 'ref') {
    const chords = new Map<number, string[]>();
    for (const row of noteRows())
      for (const list of [row.own, row.rest])
        for (const { note: n, r } of between(list, tick, tick + 1)) {
          if (!heard(r, state.p)) continue;
          chords.set(r, [pitch(n.k, n.i), ...(chords.get(r) ?? [])]);
          $('#roll [data-midi="' + midi(n.k, n.i) + '"]')?.classList.add('sounding');
        }
    for (const [r, chord] of chords) {
      const el = $('[data-chord="' + r + '"]');
      if (!el) continue;
      el.textContent = chord.join(' ');
      el.classList.add('sounding');
    }
  }
  paint();
}
