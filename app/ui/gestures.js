import {wireClipHover} from './clip-range.ts';
import {wireKeys} from './piano-input.ts';
import {wireControls} from './track-controls.ts';
import { selectRail } from './roll-tracks.ts';
import { closeParts, hoverParts, noteAt, onEdge } from './roll-notes.ts';
import { beginErase, wireErase } from './erase.ts';
import { lengthMenu, rememberLength } from './note-length.ts';
import { fitCommand } from './adapt-context.ts';
import { referenceMenu } from './actions.js';
import { trackMenu } from './track-menu.ts';
import { update } from './history.js';
import { playing, listenNote, seek } from './audio.js';
import { clamp, fmt } from '../domain/score.js';
import {
  viewWidth,
  render,
  renderViewport,
  ink,
  chooseTrack,
  openRoll,
  gridX,
} from './workspace.js';
import { state } from './session.js';
import { clearDrop, locate, writeAt, hoverTone, describeNote } from './palette.js';
import { tickAt, scale, x } from './timeline.js';
import { zoomMin } from './time-zoom.ts';
import { editorWheel, wheelFactor, wirePan } from './editor-wheel.ts';
import { dlg, $, pop } from './dom.js';
import { beginBox, moveBox, finishBox } from './box-selection.ts';
import { beginDrag, dragging, moveDrag, finishDrag, cancelDrag } from './timeline-drag.ts';
import { beginRollDrag, cancelRollDrag, rollDrag, wireRollDrag } from './roll-drag.ts';
wireClipHover();
wireKeys();
wireControls();
wireRollDrag();
wireErase();
wirePan();
let lastDown = {};
function pointer(e, clickOnly = false) {
  if (e.button === 2 && !e.altKey && e.target.closest('#grid') && !dlg.open) {
    $('#popup').hidden = true;
    return beginErase(e);
  }
  if (dragging() || rollDrag() || state.drag?.kind || e.button !== 0 || dlg.open || $('#studio').hidden) return;
  const el = e.target,
    t = tickAt(e),
    r = el.closest('[data-r]'),
    clipEl = el.closest('[data-id]'),
    part = noteAt(e);
  if (el.closest('#popup, #velocity')) return;
  clearDrop();
  $('#popup').hidden = true;
  if (el.closest('#navigator')) {
    beginNav(e);
    return;
  }
  if (el.closest('[data-mark]') && !state.trial) {
    const m = +el.closest('[data-mark]').dataset.mark;
    state.drag = { kind: 'mark', m, t };
    return;
  }
  if (el.closest('button,input,select')) return;
  if (e.ctrlKey && !state.trial && !clickOnly && beginBox(e, (down) => pointer(down, true))) {
    lastDown = {};
    return;
  }
  if (clickOnly && el.classList.contains('trackRows')) return seek(t);
  if ((el.closest('#ruler') || (!state.writing && el.classList.contains('trackRows') && e.clientX>=gridX())) && !state.trial) {
    state.drag = { kind: 'range', t };
    return;
  }
  if (state.trial) return;
  if (el.closest('#refwave')) {
    beginDrag(e);
    return;
  }
  if (el.closest('#grid')) {
    if (part) {
      const { note: n, span } = part;
      const { id } = n;
      state.sel = [];
      if (!clickOnly && !e.shiftKey && onEdge(part, e)) return beginRollDrag(e, id);
      if (e.shiftKey) {
        state.selected = state.selected.includes(id)
          ? state.selected.filter((v) => v !== id)
          : [...state.selected, id];
        render();
        return;
      }
      if (!state.selected.includes(id)) state.selected = [id];
      rememberLength(n);
      if (!playing) listenNote(n, span);
      render();
      if (!clickOnly) beginRollDrag(e);
      return;
    }
    if (state.tool === 'pen' && !e.shiftKey) {
      const h = locate(e, ink());
      if (h && writeAt(h.t, h.k, ink()) && !clickOnly) beginRollDrag(e, undefined, true);
      return;
    }
    if (!clickOnly) beginBox(e);
    return;
  }
  if (!r) return;
  let j = +r.dataset.r;
  if (state.writing) {
    selectRail(e,j);
    return;
  }
  const stamp = performance.now(),
    dbl =
      lastDown.r === j &&
      lastDown.id === clipEl?.dataset.id &&
      stamp - lastDown.time < 460 &&
      Math.abs(e.clientX - lastDown.x) < 5 &&
      Math.abs(e.clientY - lastDown.y) < 5;
  lastDown = dbl ? {} : { r: j, id: clipEl?.dataset.id, time: stamp, x: e.clientX, y: e.clientY };
  if (clipEl) {
    const id = clipEl.dataset.id,
      edge = el.dataset.edge;
    if(e.shiftKey&&!edge&&!e.ctrlKey&&!e.metaKey&&!clickOnly){
      lastDown={};
      beginDrag(e,{id,j,single:true});
      return;
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      state.gallery=false;
      state.edit = null;
      state.selected = [];
      state.sel = state.sel.includes(id) ? state.sel.filter((v) => v !== id) : [...state.sel, id];
      state.focus = j;
      render();
      return;
    }
    if (dbl && !edge && !e.altKey) {
      chooseTrack(j);
      openRoll(id, t);
      return;
    }
    beginDrag(e, { id, edge, j });
    return;
  }
  const lane = el.closest('.laneInner');
  chooseTrack(j);
  state.sel = [];
  state.selected = [];
  if (lane) {
    if (dbl) return openRoll(null, t);
    state.edit = null;
    seek(t);
  } else render();
}
document.addEventListener('pointerdown', pointer);
// The window of the whole-song strip moves the view. Its edges zoom.
function beginNav(e) {
  const nav = $('#navigator'), r = nav.getBoundingClientRect(), w = $('#window').getBoundingClientRect();
  const at = ((e.clientX - r.left) / r.width) * state.total;
  const start = state.scroll / state.z, span = viewWidth() / state.z;
  const inside = e.clientX >= w.left && e.clientX <= w.right;
  const reach = Math.min(8, w.width / 4);
  const edge = !inside ? '' : e.clientX < w.left + reach ? 'a' : e.clientX > w.right - reach ? 'b' : '';
  state.followPlayhead = false;
  nav.setPointerCapture(e.pointerId);
  state.drag = { kind: 'nav', total: state.total, r, x: e.clientX, edge, fixed: edge === 'a' ? start + span : start,
    delta: inside ? at - start : span / 2 };
  if (!inside) moveNav(e, state.drag);
}
function moveNav(e, d) {
  const at = clamp((e.clientX - d.r.left) / d.r.width, 0, 1) * d.total;
  if (d.edge) {
    const from = d.edge === 'a' ? Math.min(at, d.fixed - 1) : d.fixed;
    const span = Math.abs((d.edge === 'b' ? Math.max(at, d.fixed + 1) : from) - d.fixed);
    const z = clamp(viewWidth() / span, zoomMin(), 64);
    const keep = d.edge === 'a' ? viewWidth() : 0;
    scale(z, keep, d.fixed);
    return;
  }
  state.scroll = clamp((at - d.delta) * state.z, 0, Math.max(0, d.total * state.z - viewWidth()));
  renderViewport();
}
function describeAt(e){
  const el=e.target, track=el.closest('[data-r]'), cue=el.closest('[data-cue]'), clip=el.closest('[data-id]');
  const t=tickAt(e),position=fmt(t)+' · '+t+' 刻';
  if(cue){
    const c=state.p.cues[+cue.dataset.cue];
    return [c.name,fmt(c.t)+' – '+fmt(c.t+Math.round(c.duration*10)),Math.round(c.volume*100)+'%'].join('　');
  }
  if(clip)return [state.p.tracks[+track.dataset.r].name,clip.dataset.tip,position].join('　');
  const part=noteAt(e);
  if(part)return describeNote(part);
  if(track){
    const tr=state.p.tracks[+track.dataset.r];
    return tr.name+'　'+(el.closest('.laneInner')?position:tr.clips.length+' 个片段');
  }
  if(el.closest('.strip')||(el.closest('.trackRows')&&!state.writing&&e.clientX>=gridX()))return position;
  return el.closest('[data-tip]')?.dataset.tip||'';
}
document.addEventListener('pointermove', (e) => {
  if (rollDrag()) return;
  if (!state.drag) {
    if (e.target.closest('#roll-parts')) return;
    if (!dlg.open && !state.trial && e.target.closest('#grid')) hoverParts(e);
    else closeParts();
    if (!dlg.open && !state.gallery && state.writing && e.target.closest('#grid') && !state.trial)
      hoverTone(e, ink());
    else {
      if ($('#ghostCell') || $('.overKey')) clearDrop();
      const hover=$('#hover');
      if(hover&&!dlg.open&&state.p){
        const text=e.target.closest('#workspace')?describeAt(e):'';
        if(hover.textContent!==text)hover.textContent=text;
      }
    }
    return;
  }
  if (dragging()) return moveDrag(e);
  let d = state.drag,
    dt = tickAt(e) - d.t;
  if (d.kind === 'nav') {
    if (e.buttons & 1) moveNav(e, d);
    return;
  }
  if (d.kind === 'range') {
    state.range = dt ? [Math.min(d.t, d.t + dt), Math.max(d.t, d.t + dt)] : null;
    state.sel = [];
    state.selected = [];
    render();
  }
  if (d.kind === 'box') moveBox(e, d);
});
document.addEventListener('pointerup', (e) => {
  if (!state.drag || rollDrag()) return;
  if (dragging()) {
    if (finishDrag(e)) lastDown = {};
    return;
  }
  let d = state.drag;
  if (d.kind === 'box' && (e.pointerId !== d.down.pointerId || e.button !== 0)) return;
  state.drag = null;
  if (d.kind === 'box') return finishBox(e, d);
  let t = tickAt(e),
    dt = t - d.t;
  if (dt) lastDown = {};
  if (d.kind === 'nav' && Math.abs(e.clientX - d.x) < 4 && !d.edge && !state.trial) {
    seek(((e.clientX - d.r.left) / d.r.width) * d.total);
    return;
  }
  switch (d.kind) {
    case 'mark':
      if (dt) update('移动标记', () => (state.p.marks[d.m].t = t));
      else seek(state.p.marks[d.m].t);
      break;
    case 'range':
      if (!dt) {
        state.range = null;
        seek(t);
      } else {
        state.range = [Math.min(t, d.t), Math.max(t, d.t)];
        state.selected = [];
        state.sel = [];
        render();
      }
      break;
  }
});
document.addEventListener('pointercancel', (e) => {
  if (cancelRollDrag(e)) return;
  if (dragging()) return cancelDrag(e);
  state.drag = null;
  clearDrop();
  $('#box')?.remove();
  render();
});
document.addEventListener('contextmenu', (e) => {
  if ($('#studio').hidden || dlg.open || !e.target.closest('#workspace')) return;
  e.preventDefault();
  if (state.trial || state.drag) return;
  const el = e.target,
    t = tickAt(e),
    r = el.closest('[data-r]'),
    c = el.closest('[data-id]'),
    m = el.closest('[data-mark]');
  const reference = el.closest('.reference');
  if (reference) return referenceMenu(reference.querySelector('.options'), e.clientX, e.clientY);
  if (el.closest('#grid')) {
    // The right button erases. Alt opens the length menu of the note.
    const part = e.altKey ? noteAt(e) : undefined;
    if (!part) return;
    if (!state.selected.includes(part.note.id)) {
      state.selected = [part.note.id];
      state.sel = [];
      render();
    }
    return lengthMenu(e.clientX, e.clientY);
  }
  if (el.closest('#velocity')) return;
  if (m)
    return pop(e.clientX, e.clientY, [
      ['markname:' + m.dataset.mark, '重命名标记'],
      ['markdel:' + m.dataset.mark, '删除标记'],
    ]);
  if (el.closest('#ruler,[aria-label="标记"] .labels'))
    return pop(e.clientX, e.clientY, [
      ['mark:' + t, '添加标记'],
      ['origin:' + t, '设为第一拍'],
      ['loop', '循环选区', 'L', !state.range],
      null,
      fitCommand,
    ]);
  if (r && (state.writing || el.closest('.rail'))) return trackMenu(+r.dataset.r, r);
  if (r) {
    // Right-clicking another member of a multi-track selection must keep the group.
    if (c && state.sel.includes(c.dataset.id)) state.focus = +r.dataset.r;
    else if (+r.dataset.r !== state.focus) chooseTrack(+r.dataset.r);
    if (c && !state.range && !state.sel.includes(c.dataset.id)) {
      state.sel = [c.dataset.id];
      state.selected = [];
    }
    render();
    pop(
      e.clientX,
      e.clientY,
      [
        ['selectrange', '选择范围内的轨道与音符', '', !state.range],
        null,
        c && ['split:' + t, '在这里拆分'],
        ['dup', '复制片段', 'Ctrl D', !state.sel.length],
        ['del', '删除所选', 'Del', !state.sel.length && !state.selected.length],
        null,
        ['trackname', '重命名音轨'],
        ['instrument:' + state.focus, '整轨换音色'],
        ['droptrack', '删除音轨', '', state.p.tracks.length === 1],
      ].filter((v) => v !== undefined && v !== false),
    );
  }
});
function zoomAt(e, nav) {
  const next = state.z * wheelFactor(e.deltaY);
  if (nav) {
    const { left, width } = nav.getBoundingClientRect();
    if (!width) return;
    const t = clamp((e.clientX - left) / width, 0, 1) * state.total,
      offset = x(t),
      w = viewWidth();
    // Keep the point within the window fixed, or bring an offscreen point to the center.
    scale(next, offset >= 0 && offset <= w ? offset : w / 2, t);
  } else {
    const offset = e.clientX - gridX();
    if (offset < 0 || offset > viewWidth()) return;
    scale(next, offset);
  }
}
document.addEventListener('wheel', (e) => editorWheel(e, zoomAt), { passive: false });
