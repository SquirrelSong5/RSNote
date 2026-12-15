import { state as s } from './session.js';
import { ink } from './workspace.js';
import { keyFor, pitch, fmt } from '../domain/score.js';
import { preview, hush, hushAfter } from './audio.js';
import { clearDrop, writeAt } from './palette.js';
import { rowMidi, rowTop, writable, allowWrite } from './roll-pitch.ts';
import { closeParts } from './roll-overview.ts';
import { trackColor } from './roll-tracks.ts';

const get = (q: string) => document.querySelector<HTMLElement>(q);
let gesture: {
  id: number;
  area: HTMLElement;
  kind: 'keys' | 'place';
  voice: number;
  track: number;
  last?: number;
  at?: number;
  t?: number;
  k?: number;
  played?: number;
  sliding?: boolean;
};
let release: number;
let pending: number;
function silence(quick = false) {
  clearTimeout(pending);
  clearTimeout(release);
  const left =
    quick && gesture?.at && !gesture.sliding ? 120 - (performance.now() - gesture.at) : 0;
  if (gesture) {
    gesture.played = gesture.at = undefined;
  }
  if (left > 0) release = hushAfter(left);
  else hush();
}
function trigger(m: number, k: number) {
  const g = gesture!;
  if (m === g.last) return;
  clearTimeout(release);
  clearTimeout(pending);
  if (g.last !== undefined) g.sliding = true;
  g.last = m;
  if (g.played === m) return;
  const play = () => {
    if (gesture !== g || g.last !== m || s.focus !== g.track || ink() !== g.voice) return;
    g.at = performance.now();
    g.played = m;
    preview(g.voice, k);
  };
  const delay = g.at ? 30 - (performance.now() - g.at) : 0;
  if (delay > 0) pending = window.setTimeout(play, delay);
  else play();
}
function clean() {
  for (const el of document.querySelectorAll('.pkey.pressed')) el.classList.remove('pressed');
  get('#piano-tag')?.remove();
  get('#draft-note')?.remove();
}
function tag(m: number, k: number, t?: number) {
  const g = gesture!;
  const grid = get('#grid')!;
  get('.pkey[data-midi="' + m + '"]')?.classList.add('pressed');
  const hint = document.createElement('span');
  hint.id = 'piano-tag';
  hint.textContent = pitch(k, g.voice) + (t == null ? '' : '  ·  ' + fmt(t));
  const x = t == null ? 0 : t * s.z - s.scroll;
  hint.style.left =
    Math.max(3, Math.min(grid.clientWidth - 118, x + (t == null ? 2 : Math.min(s.z + 4, 30)))) +
    'px';
  hint.style.top = rowTop(m) + 'px';
  grid.append(hint);
}
function move(e: PointerEvent) {
  const g = gesture!;
  const point = document.elementFromPoint(e.clientX, e.clientY);
  const grid = get('#grid');
  if (!grid || s.focus !== g.track || ink() !== g.voice || !g.area.isConnected) return stop(false);
  clean();
  if (g.kind === 'keys') {
    const b = point?.closest<HTMLElement>('.pkey');
    if (!b) {
      silence();
      g.last = undefined;
      return;
    }
    const m = Number(b.dataset.midi),
      k = keyFor(m, g.voice);
    tag(m, k);
    trigger(m, k);
    return;
  }
  g.k = undefined;
  if (!point?.closest('#grid')) {
    silence();
    g.last = undefined;
    return;
  }
  const box = grid.getBoundingClientRect();
  const m = rowMidi(e.clientY - box.top);
  if (m < 0 || m > 127) return;
  const k = keyFor(m, g.voice);
  const t = Math.max(0, Math.floor((e.clientX - box.left + s.scroll) / s.z + 1e-7));
  if (!writable(k)) {
    silence();
    g.last = undefined;
    return;
  }
  g.t = t;
  g.k = k;
  tag(m, k, t);
  const tile = document.createElement('i');
  tile.id = 'draft-note';
  tile.style.cssText =
    'left:' +
    (t * s.z - s.scroll) +
    'px;top:' +
    (rowTop(m) + 1) +
    'px;width:' +
    Math.max(1, s.z - 1) +
    'px;height:' +
    (s.rowH - 2) +
    'px;background:' +
    trackColor(g.track);
  grid.append(tile);
  trigger(m, k);
}
function stop(commit: boolean) {
  const g = gesture;
  if (!g) return;
  clearTimeout(pending);
  gesture = undefined;
  clean();
  if (g.area.hasPointerCapture(g.id)) g.area.releasePointerCapture(g.id);
  if (!commit) {
    silence();
    return;
  }
  if (
    g.kind === 'place' &&
    g.k !== undefined &&
    !s.trial &&
    s.focus === g.track &&
    g.area.isConnected
  ) {
    writeAt(g.t, g.k, g.voice, false);
    if (g.last !== g.played) preview(g.voice, g.k);
  }
}
function begin(e: PointerEvent, kind: 'keys' | 'place') {
  if (gesture || s.drag || s.trial || !s.writing || e.button !== 0 || !e.isPrimary) return;
  const area = get('#lower')!;
  e.preventDefault();
  clearDrop();
  closeParts();
  gesture = { kind, id: e.pointerId, area, voice: ink(), track: s.focus };
  area.setPointerCapture(e.pointerId);
  move(e);
}
export function beginPlace(e: PointerEvent) {
  const m = rowMidi(e.clientY - get('#grid')!.getBoundingClientRect().top);
  if (allowWrite(keyFor(m, ink()))) begin(e, 'place');
}
export function wireKeys() {
  const key = (m: number) =>
    document.querySelector<HTMLButtonElement>('.pkey[data-midi="' + m + '"]');
  const cancel = (e: Event) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  document.addEventListener(
    'keydown',
    (e) => {
      const btn = (e.target as Element).closest<HTMLButtonElement>('.pkey');
      if (!btn || e.altKey || e.ctrlKey || e.metaKey) return;
      const m = Number(btn.dataset.midi);
      if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
        cancel(e);
        const next = key(
          e.key === 'Home' ? 127 : e.key === 'End' ? 0 : m + (e.key === 'ArrowUp' ? 1 : -1),
        );
        if (next) {
          btn.tabIndex = -1;
          next.tabIndex = 0;
          next.focus();
        }
      } else if (e.key === ' ' || e.key === 'Enter') {
        cancel(e);
        if (!e.repeat) btn.click();
      }
    },
    true,
  );
  document.addEventListener(
    'click',
    (e) => {
      const btn = (e.target as Element).closest<HTMLButtonElement>('.pkey');
      if (btn) {
        btn.classList.add('pressed');
        setTimeout(() => btn.classList.remove('pressed'), 180);
      }
    },
    true,
  );

  document.addEventListener(
    'pointerdown',
    (e) => {
      if (gesture) {
        e.stopImmediatePropagation();
        return;
      }
      if ((e.target as HTMLElement).closest('.pkey') && e.button === 0) {
        e.stopImmediatePropagation();
        begin(e, 'keys');
      }
    },
    true,
  );
  document.addEventListener(
    'pointermove',
    (e) => {
      if (gesture?.id !== e.pointerId) return;
      e.stopImmediatePropagation();
      if (!(e.buttons & 1)) return stop(false);
      move(e);
    },
    true,
  );
  document.addEventListener(
    'pointerup',
    (e) => {
      if (gesture?.id !== e.pointerId || e.button !== 0) return;
      e.stopImmediatePropagation();
      if (gesture.kind === 'place') move(e);
      else silence(true);
      stop(true);
    },
    true,
  );
  for (const name of ['lostpointercapture', 'pointercancel'])
    document.addEventListener(
      name,
      (e: any) => {
        if (gesture?.id === e.pointerId) stop(false);
      },
      true,
    );
  window.addEventListener('blur', () => stop(false));
  window.addEventListener('resize', () => stop(false));
  document.addEventListener(
    'wheel',
    (e) => {
      if (gesture) {
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    },
    { capture: true, passive: false },
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (!gesture) return;
      if (e.key === 'Escape') stop(false);
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
  document.addEventListener(
    'click',
    (e) => {
      if (e.detail && (e.target as Element).closest('.pkey')) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );
}
