import { clipSpans, fmt, midi, vis } from '../domain/score.js';
import { velocityKinds, type VelocityKind } from '../domain/loudness.ts';
import { keys, noteLabel, rowMidi, rowTop } from './roll-pitch.ts';
import { trackColor, visibleTrack } from './roll-tracks.ts';
import { voiceName } from './instruments.js';
import { esc } from './dom.js';
import { state } from './session.js';

export type Note = (typeof state.p)['tracks'][number]['clips'][number]['ns'][number];
export type Part = { note: Note; r: number; span: number; end: number; maxEnd: number };
type Row = { own: Part[]; rest: Part[] };

let rows: Row[] | undefined;
let saved: unknown[] = [];
let kindOf: ((n: Note, track: (typeof state.p)['tracks'][number], dynamics?: boolean) => VelocityKind) | undefined;

function shownScore() {
  return state.before && state.trial ? state.trial.s : state.p;
}

/**
 * Notes by MIDI pitch, sorted by time. Rebuilt only when the score or the set
 * of shown tracks changes, never while panning, zooming or playing.
 */
export function noteRows(): Row[] {
  const score = shownScore();
  const shown = score.tracks.map((_, r) => (visibleTrack(r) ? '1' : '0')).join('');
  const key = [state.p, score, score.tracks, state.p.revision, state.gallery ? -1 : state.focus, shown,
    state.trial, state.trial?.proposal?.only, state.p.buildSoundScheme, state.p.buildRange];
  if (rows && key.every((v, j) => saved[j] === v)) return rows;
  saved = key;
  kindOf = undefined;
  rows = Array.from({ length: keys }, () => ({ own: [], rest: [] }));
  score.tracks.forEach((track, r) => {
    if (!visibleTrack(r)) return;
    const side = !state.gallery && r === state.focus ? 'own' : 'rest';
    for (const c of track.clips) {
      const spans = clipSpans(c);
      for (const n of c.ns)
        if (vis(c, n)) {
          const span = spans.get(n.id) ?? 1;
          rows[midi(n.k, n.i)][side].push({ note: n, r, span, end: n.t + span, maxEnd: 0 });
        }
    }
  });
  for (const row of rows)
    for (const list of [row.own, row.rest]) {
      list.sort((a, b) => a.note.t - b.note.t || a.r - b.r);
      let end = 0;
      for (const h of list) h.maxEnd = end = Math.max(end, h.end);
    }
  return rows;
}

/** How a note answers to velocity in the current sound setting. */
export function velocityKind(h: Pick<Part, 'note' | 'r'>) {
  noteRows();
  kindOf ??= velocityKinds(state.p);
  return kindOf(h.note, state.p.tracks[h.r]);
}

/** Whether dragging the velocity of this note can change what the game plays. */
export function velocityEditable(h: Pick<Part, 'note' | 'r'>) {
  noteRows();
  kindOf ??= velocityKinds(state.p);
  return kindOf(h.note, state.p.tracks[h.r], true) !== 'vanilla';
}

/** First note that can still reach past `from`. */
export function firstNote(list: Part[], from: number) {
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const m = (lo + hi) >>> 1;
    if (list[m].maxEnd <= from) lo = m + 1;
    else hi = m;
  }
  return lo;
}
export function between(list: Part[], from: number, to: number) {
  const hits: Part[] = [];
  for (let j = firstNote(list, from); j < list.length && list[j].note.t < to; j++)
    if (list[j].end > from) hits.push(list[j]);
  return hits;
}
/** Notes of the writing track inside a time window, in time order. */
export function ownNotes(from: number, to: number) {
  return noteRows().flatMap((row) => between(row.own, from, to)).sort((a, b) => a.note.t - b.note.t);
}
export function findParts(ids: Iterable<string>) {
  const wanted = new Set(ids);
  return noteRows().flatMap((row) => row.own.filter((h) => wanted.has(h.note.id)));
}
export function hasNotes() {
  return noteRows().some((row) => row.own.length || row.rest.length);
}

export const partRow = (h: Part) => midi(h.note.k, h.note.i);
export function partBox(h: Part) {
  const { rowH, z, scroll } = state;
  return {
    left: h.note.t * z - scroll,
    top: rowTop(partRow(h)) + 1,
    width: Math.max(1, h.span * z - Math.min(1.4, z * 0.18)),
    height: rowH - 2,
  };
}

const gridAt = (e: { clientX: number; clientY: number }) => {
  const grid = document.querySelector('#grid');
  if (!grid) return;
  const { left, top } = grid.getBoundingClientRect();
  return { x: e.clientX - left, y: e.clientY - top };
};
function under(e: MouseEvent, side: 'own' | 'rest') {
  const at = gridAt(e);
  const row = at && noteRows()[rowMidi(at.y)];
  if (!row) return [];
  // Below one pixel per tick every note under the pixel counts.
  const from = state.z < 1 ? Math.floor(at.x) : at.x;
  const to = state.z < 1 ? from + 1 : at.x + 1e-6;
  return between(row[side], (from + state.scroll) / state.z, (to + state.scroll) / state.z);
}
/** The note of the writing track under the pointer. */
export function noteAt(e: MouseEvent, target: EventTarget | null = e.target): Part | undefined {
  if (!(target as Element)?.closest?.('#grid')) return;
  return under(e, 'own').at(-1);
}
export function ambiguousAt(e: MouseEvent) {
  return under(e, 'own').length > 1;
}
/** Right edge, where a press changes the length instead of moving the note. */
export function onEdge(h: Part, e: MouseEvent) {
  const { left, width } = partBox(h);
  const right = left + width - gridAt(e).x;
  return right <= Math.max(2, Math.min(8, width * 0.32));
}
export function notesInRect(rect: DOMRect) {
  const grid = document.querySelector('#grid');
  if (!grid) return [];
  const { left, top } = grid.getBoundingClientRect();
  return noteRows().flatMap((row, k) => {
    const y = top + rowTop(k);
    if (y > rect.bottom || y + state.rowH < rect.top) return [];
    return between(row.own, (rect.left - left + state.scroll) / state.z, (rect.right - left + state.scroll) / state.z)
      .map((h) => h.note.id);
  });
}

let popup: HTMLElement | undefined, signature = '';
export function closeParts() {
  popup?.remove();
  popup = undefined;
  signature = '';
}
/** Lists the voices only where several notes share one spot. */
export function hoverParts(e: MouseEvent) {
  const hits = [...under(e, 'own'), ...under(e, 'rest')].sort((a, b) => a.r - b.r);
  if (hits.length < 2 && !(state.gallery && hits.length)) return closeParts();
  const key = hits.map((h) => h.note.id).join();
  if (signature === key) return;
  closeParts();
  signature = key;
  popup = document.createElement('div');
  popup.id = 'roll-parts';
  popup.setAttribute('role', 'group');
  popup.setAttribute('aria-label', '同一位置的声部');
  popup.innerHTML = hits.slice(0, 8).map((h) =>
    '<div style="--part:' + trackColor(h.r) + '"><b>' + esc(state.p.tracks[h.r].name) + '</b><span>' +
    esc(voiceName(h.note.i)) + '　' + noteLabel(h.note.k, h.note.i) + '</span><small>' + fmt(h.note.t) + '</small></div>',
  ).join('') + (hits.length > 8 ? '<small>还有 ' + (hits.length - 8) + ' 个</small>' : '');
  document.body.append(popup);
  const y = document.querySelector('#grid').getBoundingClientRect().top + rowTop(partRow(hits[0]));
  popup.style.left = Math.max(4, Math.min(innerWidth - popup.offsetWidth - 6, e.clientX - 30)) + 'px';
  popup.style.top = (y > popup.offsetHeight + 5 ? y - popup.offsetHeight - 2 : y + state.rowH + 2) + 'px';
}
document.addEventListener('pointerdown', closeParts);
document.addEventListener('keydown', closeParts);
document.addEventListener('wheel', closeParts);
document.addEventListener('pointerleave', closeParts);
window.addEventListener('blur', closeParts);
