import { piano, positionPiano, leavePiano } from './roll-pitch.ts';
import { viewportParts, bindRoll, bounds, blend } from './roll-overview.ts';
import { trackColor } from './roll-tracks.ts';
import { noteBody } from './articulation.js';
import { voiceName } from './instruments.js';
import { selBox } from './timeline.js';
import { fmt,pitch } from '../domain/score.js';
import { ink, viewWidth, drumKey } from './workspace.js';
import { state } from './session.js';
import { $, ic, esc } from './dom.js';
function keyboard() {
  const box = $('#lower');
  box.hidden = !state.writing;
  if (!state.writing) {
    leavePiano();
    box.innerHTML = '';
    return;
  }
  const inst = ink();
  const selection = new Set(state.selected);
  const { parts, dense, empty } = viewportParts(viewWidth());
  const top = positionPiano(box,parts);
  const {keyboard:keys,lines:rows}=piano(inst);
  let tiles = '';
  for (const h of parts) {
    const { note: n, r, span } = h;
    const chosen = selection.has(n.id);
    if (dense && (!chosen || selection.size > 100)) continue;
    const b = bounds(h);
    const tag = esc(voiceName(n.i));
    const label = esc(state.p.tracks[r].name) + ' · ' + tag + ' ' + drumKey(n.k,n.i) + ' ' + fmt(n.t);
    tiles += `<i class="tile ${h.lanes>1?"stacked":""} ${b.height<12?'compact':''} ${chosen?'chosen':''} ${r===state.focus?'ink-track':''}"
      data-n="${esc(n.id)}" data-track="${r}" data-span="${span}" data-voice-name="${tag}"
      data-tick="${n.t}" data-key="${n.k}" aria-label="${label}"
      style="--tone:${trackColor(r)};left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px;line-height:${b.height}px">${blend(h)}${b.width>=12?'<span class="tone-label" style="--ratio:'+Math.min(1,(b.width-2)/(pitch(n.k,n.i).length*6.1))+'">'+pitch(n.k,n.i)+'</span>':''}${b.width>=4?noteBody(n,span):''}</i>`;
  }
  let hint = empty
    ? '<div class="first">' + ic('pen', 19) + '点格子，写下' + esc(voiceName(inst)) + '的第一个音</div>'
    : '';
  box.innerHTML =
    '<div id="roll"><div class="keyboard">' +
    keys +
    '</div><div id="grid" class="strip ' +
    state.tool +
    '" style="--ink:' +
    trackColor(state.focus) +
    ';--z:' +
    state.z +
    'px">' +
    rows +
    state.timeLines +
    tiles +
    selBox() +
    hint +
    '</div></div>';
  box.scrollTop=top;
  const hintEl=box.querySelector('.first');
  if(hintEl)hintEl.style.top=(box.scrollTop+box.clientHeight/2)+'px';
  bindRoll($('#grid'), parts, selection);
}

export { keyboard };
