import { rowTop, rowMidi, keys, allowWrite, writable } from './roll-pitch.ts';
import { overviewHit } from './roll-overview.ts';
import { preview } from './audio.js';
import { x } from './timeline.js';
import { trackColor } from './roll-tracks.ts';
import { voiceName } from './instruments.js';
import { $, tip } from './dom.js';
import { fmt, free, vis, clip, note, midi, keyFor } from '../domain/score.js';
import { curr, update } from './history.js';
import { drumKey } from './workspace.js';
import { state } from './session.js';
function clearDrop() {
  $('#ghostCell')?.remove();
  $('.overKey')?.classList.remove('overKey');
  $('.dropTile')?.classList.remove('dropTile');
  $('#dropHint')?.remove();
  if ($('#hover')) $('#hover').textContent = '';
}
function locate(e, idx) {
  const el = document.elementFromPoint(e.clientX, e.clientY),
    area = el?.closest('#grid');
  if (!area) return;
  const tile = el.closest('[data-n]'),
    rect = area.getBoundingClientRect();
  const part = overviewHit(area,e);
  const existing = part?.note;
  const t =
    existing?.t ?? Math.max(0, Math.floor((e.clientX - rect.left + state.scroll) / state.z + 1e-7));
  const m = rowMidi(e.clientY-rect.top);
  if(m<0 || m>=keys)return;
  const k=existing?.k ?? keyFor(m,idx);
  return { area, t, k, m, tile, existing, r: part?.r, i: idx };
}
function hoverTone(e, i) {
  clearDrop();
  const hit = locate(e, i);
  if (!hit) return;
  const { t, k, area, tile } = hit;
  if (tile) tile.classList.add('dropTile');
  $('[data-midi="' + hit.m + '"]')?.classList.add('overKey');
  if (!hit.existing && writable(k) && state.tool === 'pen') {
    const box = document.createElement('div');
    box.id = 'ghostCell';
    area.append(box);
    box.style.cssText =
      '--ink:' +
      trackColor(state.focus) +
      ';left:' +
      x(t) +
      'px;width:' +
      Math.max(1, state.z - 1) +
      'px;top:' +
      (rowTop(hit.m)+1) +
      'px;height:' +
      (state.rowH - 2) +
      'px';
  }
  const v = hit.existing?.i ?? i,
    label = state.p.tracks[hit.r ?? state.focus].name + " · " + voiceName(v) + '　' + drumKey(k, v) + '　' + fmt(t) + '  ·  ' + t + ' 刻';
  if ($('#hover')) $('#hover').textContent = label;
}
function writeAt(t, k, i, play = true) {
  if (!allowWrite(k)) return;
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
  if (dest?.ns.some((n) => n.t === t && midi(n.k,n.i) === midi(k,i) && vis(dest, n))) return tip('此格已有音符');
  update('写入' + voiceName(i) + ' · ' + fmt(t), () => {
    if (!dest) {
      dest = clip(t, Math.min(t + 5, ...tr.clips.filter((c) => c.a > t).map((c) => c.a)));
      tr.clips.push(dest);
    }
    dest.a = Math.min(dest.a, t);
    dest.b = Math.max(t + 1, dest.b);
    const n = note(t, i, k);
    dest.ns.push(n);
    state.sel = [];
    state.selected = [n.id];
    state.tool = 'pen';
    if (state.mode === 'ref') state.mode = 'mix';
  }, !play);
  if(play)preview(i,k);
}
document.addEventListener('pointerleave', clearDrop);
window.addEventListener('blur', clearDrop);

export { clearDrop, locate, writeAt, hoverTone };
