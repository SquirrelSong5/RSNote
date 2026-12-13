import { act } from './actions.js';
import { shiftClips, moveNotes, del, targets } from './selection.js';
import { findClip, update } from './history.js';
import { autosave } from './projects.js';
import { playing, listenNote, seek } from './audio.js';
import { startResize, resizeNote, endResize } from './articulation.js';
import { clamp, free } from '../domain/score.js';
import {
  viewWidth,
  render,
  renderViewport,
  currentNotes,
  ink,
  chooseTrack,
  openRoll,
  gridX,
} from './workspace.js';
import { state } from './session.js';
import { startTone, clearDrop, locate, writeAt, hoverTone, moveTone, endTone } from './palette.js';
import { tickAt, x, scale, pan } from './timeline.js';
import { dlg, $, $$, tip, pop } from './dom.js';
let lastDown = {};
function pointer(e) {
  if (e.button !== 0 || dlg.open || $('#studio').hidden) return;
  const el = e.target,
    t = tickAt(e),
    r = el.closest('[data-r]'),
    clipEl = el.closest('[data-id]'),
    nEl = el.closest('[data-n]');
  if (el.closest('#popup')) return;
  if (el.closest('[data-voice]')) return startTone(e);
  clearDrop();
  $('#popup').hidden = true;
  if (el.closest('#navigator')) {
    state.followPlayhead = false;
    $('#navigator').setPointerCapture(e.pointerId);
    const r = $('#navigator').getBoundingClientRect(),
      pos = ((e.clientX - r.left) / r.width) * state.total;
    const delta = el.id === 'window' ? pos - state.scroll / state.z : viewWidth() / state.z / 2;
    state.drag = { kind: 'nav', total: state.total, r, delta, x: e.clientX };
    if (el.id !== 'window') {
      state.scroll = clamp(
        (pos - delta) * state.z,
        0,
        Math.max(0, state.total * state.z - viewWidth()),
      );
      render();
    }
    return;
  }
  if (el.closest('[data-mark]') && !state.trial) {
    const m = +el.closest('[data-mark]').dataset.mark;
    state.drag = { kind: 'mark', m, t };
    return;
  }
  if (el.closest('button,input,select')) return;
  if (el.closest('#ruler') && !state.trial) {
    state.drag = { kind: 'range', t };
    return;
  }
  if (state.trial) return;
  if (el.closest('#refwave')) {
    state.drag = { kind: 'wave', t };
    return;
  }
  if (el.closest('#grid')) {
    const k = 24 - Math.floor((e.clientY - $('#grid').getBoundingClientRect().top) / state.rowH);
    if (nEl) {
      let id = nEl.dataset.n;
      if (el.closest('.durationEdge') && !e.shiftKey) return startResize(e, id);
      if (e.shiftKey) {
        state.selected = state.selected.includes(id)
          ? state.selected.filter((v) => v !== id)
          : [...state.selected, id];
        render();
        return;
      }
      if (!state.selected.includes(id)) state.selected = [id];
      let n = currentNotes().find((n) => n.id === id);
      if (!playing) listenNote(n, +nEl.dataset.span);
      render();
      state.drag = { kind: 'notes', t, y: e.clientY };
      return;
    }
    if (state.tool === 'pen' && !e.shiftKey) {
      const h = locate(e, ink());
      if (h) writeAt(h.t, h.k, h.i);
      return;
    }
    state.drag = { kind: 'box', t, k, x: e.clientX, y: e.clientY };
    return;
  }
  if (!r) return;
  let j = +r.dataset.r;
  if (state.writing) {
    chooseTrack(j);
    render();
    autosave();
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
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      state.edit = null;
      state.selected = [];
      state.sel = state.sel.includes(id) ? state.sel.filter((v) => v !== id) : [...state.sel, id];
      state.focus = j;
      render();
      return;
    }
    if (dbl && (!edge || !e.altKey)) {
      chooseTrack(j);
      openRoll(id, t);
      return;
    }
    if (!state.sel.includes(id) || state.sel.length === 1) {
      state.focus = j;
      state.sel = [id];
      state.selected = [];
    }
    state.drag = { kind: 'clip', id, edge, t, alt: e.altKey, j };
    render();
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
document.addEventListener('pointermove', (e) => {
  if (!state.drag) {
    if (!dlg.open && state.writing && e.target.closest('#grid') && !state.trial)
      hoverTone(e, ink());
    else if ($('#dropHint') || $('#ghostCell') || $('.overKey')) clearDrop();
    return;
  }
  let d = state.drag,
    dt = tickAt(e) - d.t;
  if (d.kind === 'resizeNote') return resizeNote(e, d);
  if (d.kind === 'tone') return moveTone(e, d);
  if (d.kind === 'nav') {
    if (!(e.buttons & 1)) return;
    state.scroll = clamp(
      (((e.clientX - d.r.left) / d.r.width) * d.total - d.delta) * state.z,
      0,
      Math.max(0, d.total * state.z - viewWidth()),
    );
    renderViewport();
    return;
  }
  if (d.kind === 'range') {
    state.range = dt ? [Math.min(d.t, d.t + dt), Math.max(d.t, d.t + dt)] : null;
    state.sel = [];
    state.selected = [];
    render();
  }
  if (d.kind === 'clip') {
    const j = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-r]');
    if (j && state.sel.length === 1) d.target = +j.dataset.r;
    const dy =
      d.target != null
        ? $('[data-r="' + d.target + '"]').offsetTop - $('[data-r="' + d.j + '"]').offsetTop
        : 0;
    $$('[data-id]')
      .filter((v) => state.sel.includes(v.dataset.id))
      .forEach((v) => {
        let c = findClip(v.dataset.id);
        if (d.edge) {
          if (d.edge === 'a') v.style.left = x(c.a + dt) + 'px';
          v.style.width = Math.max(1, (c.b - c.a + (d.edge === 'a' ? -dt : dt)) * state.z) + 'px';
        } else {
          v.style.transform = 'translate(' + dt * state.z + 'px,' + dy + 'px)';
          v.style.opacity = 0.65;
        }
      });
  }
  if (d.kind === 'notes')
    $$('.tile.chosen').forEach(
      (n) =>
        (n.style.transform =
          'translate(' +
          dt * state.z +
          'px,' +
          Math.round((e.clientY - d.y) / state.rowH) * state.rowH +
          'px)'),
    );
  if (d.kind === 'box') {
    let b = $('#box');
    if (!b) {
      b = document.createElement('div');
      b.id = 'box';
      document.body.append(b);
    }
    b.style.cssText =
      'left:' +
      Math.min(e.clientX, d.x) +
      'px;top:' +
      Math.min(e.clientY, d.y) +
      'px;width:' +
      Math.abs(e.clientX - d.x) +
      'px;height:' +
      Math.abs(e.clientY - d.y) +
      'px';
  }
});
document.addEventListener('pointerup', (e) => {
  if (!state.drag) return;
  let d = state.drag;
  state.drag = null;
  let t = tickAt(e),
    dt = t - d.t;
  if (dt) lastDown = {};
  if (d.kind === 'nav' && Math.abs(e.clientX - d.x) < 4 && !state.trial) {
    seek(((e.clientX - d.r.left) / d.r.width) * d.total);
    return;
  }
  switch (d.kind) {
    case 'resizeNote':
      return endResize(e, d);
    case 'tone':
      return endTone(e, d);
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
    case 'wave':
      if (!dt) seek(t);
      else update('对齐原曲', () => (state.p.shift += dt));
      break;
    case 'clip':
      if (d.edge && dt) {
        const c = findClip(d.id),
          a = d.edge === 'a' ? Math.max(0, c.a + dt) : c.a,
          b = d.edge === 'b' ? c.b + dt : c.b;
        if (free(state.p.tracks[d.j], a, b, [c.id]))
          update('修剪片段', () => {
            delete c.originalEnd;
            c.a = a;
            c.b = b;
          });
        else tip('无法修剪到该位置');
      } else if (dt || (d.target != null && d.target !== d.j))
        shiftClips(dt, d.alt, state.p.tracks[d.target]);
      render();
      break;
    case 'notes': {
      let dk = Math.round((d.y - e.clientY) / state.rowH);
      if (dt || dk) moveNotes(dt, dk);
      render();
      break;
    }
    case 'box': {
      $('#box')?.remove();
      const k = 24 - Math.floor((e.clientY - $('#grid').getBoundingClientRect().top) / state.rowH);
      state.selected =
        currentNotes()
          .filter(
            (n) =>
              n.t >= Math.min(t, d.t) &&
              n.t <= Math.max(t, d.t) &&
              n.k >= Math.min(k, d.k) &&
              n.k <= Math.max(k, d.k),
          )
          .map((n) => n.id) || [];
      if (!state.selected.length) state.sel = [];
      render();
      break;
    }
  }
});
document.addEventListener('pointercancel', () => {
  state.drag = null;
  clearDrop();
  $('#box')?.remove();
  render();
});
document.addEventListener('contextmenu', (e) => {
  if ($('#studio').hidden || dlg.open || !e.target.closest('#workspace')) return;
  e.preventDefault();
  if (state.trial) return;
  const el = e.target,
    t = tickAt(e),
    r = el.closest('[data-r]'),
    c = el.closest('[data-id]'),
    n = el.closest('[data-n]'),
    m = el.closest('[data-mark]');
  if (n) {
    state.selected = [n.dataset.n];
    return del();
  }
  if (m)
    return pop(e.clientX, e.clientY, [
      ['markname:' + m.dataset.mark, '重命名标记'],
      ['markdel:' + m.dataset.mark, '删除标记'],
    ]);
  if (el.closest('#ruler'))
    return pop(e.clientX, e.clientY, [
      ['mark:' + t, '添加标记'],
      ['origin:' + t, '设为第一拍'],
      ['loop', '循环选区', 'L', !state.range],
    ]);
  if (r && state.writing) return act('options:' + r.dataset.r, r);
  if (r) {
    if (+r.dataset.r !== state.focus) chooseTrack(+r.dataset.r);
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
        ['trial', '试改所选', '', !targets().length],
        ['notevoice', '更换所选音色', '', !targets().length],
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
document.addEventListener(
  'wheel',
  (e) => {
    if (!e.target.closest('#workspace') || dlg.open || e.target.closest('#trackList')) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      scale(state.z * (e.deltaY > 0 ? 0.82 : 1.22), Math.max(0, e.clientX - gridX()));
    } else if (state.writing || e.shiftKey || e.deltaX || e.target.closest('#axis')) {
      e.preventDefault();
      pan(e.deltaX || e.deltaY);
    }
  },
  { passive: false },
);
