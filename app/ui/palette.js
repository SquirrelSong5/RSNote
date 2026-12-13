import { overviewHit } from './roll-overview.ts';
import { preview } from './audio.js';
import { x } from './timeline.js';
import { tint, voiceName } from './instruments.js';
import { $, tip } from './dom.js';
import { fmt, free, vis, clip, note } from '../domain/score.js';
import { curr, update } from './history.js';
import { render, currentNotes, drumKey } from './workspace.js';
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
  const existing = tile ? currentNotes().find((n) => n.id === tile.dataset.n) : overviewHit(area, e)?.note;
  const t =
    existing?.t ?? Math.max(0, Math.floor((e.clientX - rect.left + state.scroll) / state.z + 1e-7));
  const k = existing?.k ?? 24 - Math.floor((e.clientY - rect.top) / state.rowH);
  if (k < 0 || k > 24) return;
  return { area, t, k, tile, existing, i: idx };
}
function hoverTone(e, i) {
  clearDrop();
  const hit = locate(e, i);
  if (!hit) return;
  const { t, k, area, tile } = hit;
  if (tile) tile.classList.add('dropTile');
  $('[data-a="hear:' + k + '"]')?.classList.add('overKey');
  if (!hit.existing && state.tool === 'pen') {
    const box = document.createElement('div');
    box.id = 'ghostCell';
    area.append(box);
    box.style.cssText =
      '--ink:' +
      tint(i) +
      ';left:' +
      x(t) +
      'px;width:' +
      Math.max(1, state.z - 1) +
      'px;top:' +
      ((24 - k) * state.rowH + 1) +
      'px;height:' +
      (state.rowH - 2) +
      'px';
  }
  const v = hit.existing?.i ?? i,
    label = voiceName(v) + '　' + drumKey(k, v) + '　' + fmt(t) + '  ·  ' + t + ' 刻';
  if ($('#hover')) $('#hover').textContent = label;
}
function writeAt(t, k, i) {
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
  if (dest?.ns.some((n) => n.t === t && n.k === k && vis(dest, n))) return tip('此格已有音符');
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
  });
  preview(i, k);
}
document.addEventListener('pointerleave', clearDrop);
window.addEventListener('blur', () => {
  clearDrop();
  if (state.drag?.kind === 'resizeNote') {
    state.drag = null;
    render();
  }
});

export { clearDrop, locate, writeAt, hoverTone };
