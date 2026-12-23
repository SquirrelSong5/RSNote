import { rowTop, rowMidi, keys, allowWrite, tuning, writable } from './roll-pitch.ts';
import { noteAt, onEdge, partRow, velocityKind } from './roll-notes.ts';
import { applyLastLength, noteRecording } from './note-length.ts';
import { preview } from './audio.js';
import { x } from './timeline.js';
import { voiceName } from './instruments.js';
import { $, tip } from './dom.js';
import { fmt, free, vis, clip, note, midi, keyFor, tailText } from '../domain/score.js';
import { curr, update } from './history.js';
import { drumKey } from './workspace.js';
import { state } from './session.js';
function clearDrop() {
  $('#ghostCell')?.remove();
  $('.overKey')?.classList.remove('overKey');
  $('#dropHint')?.remove();
  if ($('#hover')) $('#hover').textContent = '';
}
function locate(e, idx) {
  const area = document.elementFromPoint(e.clientX, e.clientY)?.closest('#grid');
  if (!area) return;
  const rect = area.getBoundingClientRect();
  const part = noteAt(e, area);
  const t = part?.note.t ?? Math.max(0, Math.floor((e.clientX - rect.left + state.scroll) / state.z + 1e-7));
  const m = part ? partRow(part) : rowMidi(e.clientY - rect.top);
  if (m < 0 || m >= keys) return;
  return { area, t, k: part?.note.k ?? keyFor(m, idx), m, part };
}
function hoverTone(e, i) {
  clearDrop();
  const hit = locate(e, i);
  if (!hit) return;
  const { t, k, area, part } = hit;
  area.style.cursor = !part ? '' : onEdge(part, e) ? 'ew-resize' : 'grab';
  $('[data-midi="' + hit.m + '"]')?.classList.add('overKey');
  if (!part && writable(k) && state.tool === 'pen') {
    const box = document.createElement('div');
    box.id = 'ghostCell';
    box.style.cssText =
      'left:' + x(t) + 'px;width:' + Math.max(1, state.z - 1) + 'px;top:' + (rowTop(hit.m) + 1) +
      'px;height:' + (state.rowH - 2) + 'px';
    area.append(box);
  }
  if ($('#hover')) $('#hover').textContent = part ? describeNote(part) : drumKey(k, i) + '　' + fmt(t) + '　' + t + ' 刻';
}
/** One line about a note, for the footer. */
export function describeNote(part) {
  const { note: n, span } = part;
  const kind = velocityKind(part);
  return [
    voiceName(n.i) + ' ' + drumKey(n.k, n.i), fmt(n.t), n.t + ' 刻', n.tail && tailText(n, span),
    '力度 ' + Math.round(n.a * 100) + '%',
    state.pro && tuning(n.k, n.i),
    kind === 'missing' && noteRecording(n).diagnostic,
  ].filter(Boolean).join('　');
}
/** Writes a note with the length of the last one. True when it was added. */
function writeAt(t, k, i) {
  if (!allowWrite(k)) return false;
  const tr = curr(),
    here = tr.clips.find((c) => c.a <= t && t < c.b);
  // Nearby notes form a phrase. Keep gaps and previously trimmed material intact.
  let dest = here;
  if (!dest) {
    const candidates = tr.clips
      .filter((c) => t >= c.a - 10 && t <= c.b + 10)
      .sort(
        (a, b) =>
          Math.min(Math.abs(a.b - t), Math.abs(a.a - t)) -
          Math.min(Math.abs(b.b - t), Math.abs(b.a - t)),
      );
    dest = candidates.find((c) => {
      const a = Math.min(c.a, t),
        b = Math.max(c.b, t + 1);
      return free(tr, a, b, [c.id]) && !c.ns.some((n) => !vis(c, n) && n.t >= a && n.t < b);
    });
  }
  if (dest?.ns.some((n) => n.t === t && midi(n.k,n.i) === midi(k,i) && vis(dest, n))) {
    tip('此格已有音符');
    return false;
  }
  let id;
  update('写入' + voiceName(i) + ' · ' + fmt(t), () => {
    if (!dest) {
      dest = clip(t, Math.min(t + 5, ...tr.clips.filter((c) => c.a > t).map((c) => c.a)));
      tr.clips.push(dest);
    }
    dest.a = Math.min(dest.a, t);
    dest.b = Math.max(t + 1, dest.b);
    const n = note(t, i, k);
    id = n.id;
    dest.ns.push(n);
    applyLastLength(tr, dest, n);
    state.sel = [];
    state.selected = [n.id];
    state.tool = 'pen';
    if (state.mode === 'ref') state.mode = 'mix';
  });
  if (state.selected[0] !== id) return false;
  preview(i, k);
  return true;
}
document.addEventListener('pointerleave', clearDrop);
window.addEventListener('blur', clearDrop);

export { clearDrop, locate, writeAt, hoverTone };
