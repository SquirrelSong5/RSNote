import { preview } from './audio.js';
import { x } from './timeline.js';
import { tint } from './instruments.js';
import { $, tip } from './dom.js';
import { voice, fmt, clamp, free, vis, clip, note } from '../domain/score.js';
import { curr, update } from './history.js';
import { chooseTrack, render, currentNotes, revealTrack, drumKey } from './workspace.js';
import { soundPicker } from './picker.js';
import { state } from './session.js';
// Changing a track default requires an explicit action. A drop is always local.
function openLibrary(r) {
  if (!state.writing) return soundPicker('instrument', r);
  chooseTrack(r);
  state.library = curr().i;
  state.tool = 'pen';
  render();
}
function applyTone() {
  const tr = curr(),
    i = state.library;
  if (i == null) return;
  if (currentNotes().length) {
    state.library = null;
    render(true);
    soundPicker('instrument', state.focus, i);
    return;
  }
  update('选择' + voice[i], () => {
    if (tr.name === voice[tr.i]) tr.name = voice[i];
    tr.i = i;
    state.library = null;
  });
  revealTrack();
}
function clearDrop() {
  $('#ghostCell')?.remove();
  $('.overKey')?.classList.remove('overKey');
  $('.dropTile')?.classList.remove('dropTile');
  $('.moving')?.classList.remove('moving');
  document.body.classList.remove('placing');
  $('#dropHint')?.remove();
  if ($('#hover')) $('#hover').textContent = '';
}
function locate(e, idx) {
  const el = document.elementFromPoint(e.clientX, e.clientY),
    area = el?.closest('#grid');
  if (!area) return;
  const tile = el.closest('[data-n]'),
    rect = area.getBoundingClientRect();
  const existing = tile && currentNotes().find((n) => n.id === tile.dataset.n);
  const t =
    existing?.t ?? Math.max(0, Math.floor((e.clientX - rect.left + state.scroll) / state.z + 1e-7));
  const k = existing?.k ?? 24 - Math.floor((e.clientY - rect.top) / state.rowH);
  if (k < 0 || k > 24) return;
  return { area, t, k, tile, existing, i: idx };
}
function hoverTone(e, i, dropping = false) {
  clearDrop();
  const hit = locate(e, i);
  if (dropping) {
    document.body.classList.add('placing');
    $('[data-voice="' + i + '"]')?.classList.add('moving');
  }
  if (!hit) return;
  const { t, k, area, tile } = hit;
  if (tile) tile.classList.add('dropTile');
  $('[data-a="hear:' + k + '"]')?.classList.add('overKey');
  if (!tile && (dropping || state.tool === 'pen')) {
    const box = document.createElement('div');
    box.id = 'ghostCell';
    area.append(box);
    box.style.cssText =
      '--ink:' +
      tint(i) +
      ';left:' +
      x(t) +
      'px;width:' +
      (state.z - 1) +
      'px;top:' +
      ((24 - k) * state.rowH + 1) +
      'px;height:' +
      (state.rowH - 2) +
      'px';
  }
  const v = dropping ? i : (hit.existing?.i ?? i),
    label = voice[v] + '　' + drumKey(k, v) + '　' + fmt(t) + '  ·  ' + t + ' 刻';
  if ($('#hover')) $('#hover').textContent = label;
  if (dropping) {
    const tip = document.createElement('div');
    tip.id = 'dropHint';
    document.body.append(tip);
    tip.textContent = (tile ? '换为 ' : '放入 ') + label;
    tip.style.left = clamp(e.clientX + 15, 5, innerWidth - tip.offsetWidth - 6) + 'px';
    tip.style.top = e.clientY - 40 + 'px';
  }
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
  update('写入' + voice[i] + ' · ' + fmt(t), () => {
    if (!tr.clips.length && state.library === i) {
      if (tr.name === voice[tr.i]) tr.name = voice[i];
      tr.i = i;
    }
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
function startTone(e) {
  if (state.trial) return;
  e.preventDefault();
  state.drag = {
    kind: 'tone',
    i: +e.target.closest('[data-voice]').dataset.voice,
    x: e.clientX,
    y: e.clientY,
    active: false,
  };
}
function moveTone(e, d) {
  if (!d.active && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
  d.active = true;
  hoverTone(e, d.i, true);
}
function endTone(e, d) {
  if (!d.active) {
    state.library = d.i;
    state.tool = 'pen';
    preview(d.i);
    render();
    return;
  }
  const hit = locate(e, d.i);
  clearDrop();
  if (!hit) return;
  const { t, k, i, existing } = hit;
  if (existing) {
    if (existing.i !== i)
      update('单音换为' + voice[i], () => {
        existing.i = i;
        state.selected = [existing.id];
      });
    preview(i, k);
  } else writeAt(t, k, i);
}
document.addEventListener('pointerleave', clearDrop);
window.addEventListener('blur', () => {
  clearDrop();
  if (state.drag?.kind === 'resizeNote') {
    state.drag = null;
    render();
  }
  if (state.drag?.kind === 'tone') state.drag = null;
});
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape' && state.drag?.kind === 'tone') {
      e.stopImmediatePropagation();
      state.drag = null;
      clearDrop();
    }
    if (e.target.matches('[data-voice]') && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      state.library = +e.target.dataset.voice;
      state.tool = 'pen';
      preview(state.library);
      render();
    }
  },
  true,
);

export {
  clearDrop,
  startTone,
  locate,
  writeAt,
  hoverTone,
  moveTone,
  endTone,
  openLibrary,
  applyTone,
};
