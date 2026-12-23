import { clamp, clipSpans, commitTail, durationNames, hits, roomFor, tailText } from '../domain/score.js';
import { articulationLabel, recordingRequest, selectRecording } from '../domain/recording-layers.ts';
import type { Sample } from '../domain/samples.ts';
import { hush, listenNote, pause, playing } from './audio.js';
import { targets } from './selection.js';
import { $, pop, tip } from './dom.js';
import { curr, update } from './history.js';
import { render } from './workspace.js';
import { state } from './session.js';

type Track = (typeof state.p)['tracks'][number];
type Clip = Track['clips'][number];
type Note = Clip['ns'][number];
type Tail = Note['tail'];
type Kind = 'hold' | 'fade' | 'repeat';

// What the next note looks like: the length of the last note written, resized
// or picked, and the last way chosen to sustain a long one.
const fresh = () => ({ ticks: 1, kind: 'hold' as Kind, step: 2 });
let last = fresh();
let project: object;
function memory() {
  if (project !== state.p) {
    project = state.p;
    last = fresh();
  }
  return last;
}
export function rememberLength(n: Note) {
  const m = memory();
  m.ticks = n.tail?.ticks ?? 1;
  if (!n.tail || n.tail.kind === 'recording') return;
  m.kind = n.tail.kind as Kind;
  if (n.tail.kind === 'repeat') m.step = n.tail.step;
}

export function noteRecording(n: Note) {
  return selectRecording<Sample>(state.p.samples, n.i, recordingRequest(n));
}
export function usesRecording(n: Note) {
  if (n.tail?.kind === 'recording') return true;
  return !!state.p.samples?.length && noteRecording(n).kind !== 'legacy';
}
function strikes(n: Note, span: number) {
  const match = noteRecording(n);
  return match.kind === 'legacy' ? hits(n, span).length : match.kind === 'recording' ? 1 : 0;
}

function tailFor(n: Note, ticks: number, kind: Kind = n.tail?.kind as Kind): Tail {
  if (usesRecording(n)) return ticks > 1 ? { kind: 'recording', ticks } : undefined;
  if (ticks < 2) return undefined;
  const m = memory();
  const tail: Tail = { kind: kind ?? m.kind, ticks };
  if (tail.kind === 'repeat') tail.step = Math.min(n.tail?.step ?? m.step, ticks - 1);
  return tail;
}
/** Gives a note just added to a clip the length of the previous one. */
export function applyLastLength(tr: Track, c: Clip, n: Note) {
  const { ticks } = memory();
  if (ticks > 1) commitTail(c, n, tailFor(n, Math.min(ticks, roomFor(tr, c, n, usesRecording(n)))));
}

export function prepareResize(id: string) {
  const c: Clip = curr().clips.find((c: Clip) => c.ns.some((n) => n.id === id));
  const n = c.ns.find((n) => n.id === id);
  if (playing) pause();
  hush();
  state.selected = [id];
  render();
  return { c, n, span: clipSpans(c).get(id) ?? 1, max: roomFor(curr(), c, n, usesRecording(n)) };
}
type Resize = ReturnType<typeof prepareResize>;
export function resizePreview(d: Resize, dt: number) {
  const ticks = clamp(d.span + dt, 1, d.max);
  return { ticks, note: { ...d.n, tail: tailFor(d.n, ticks) } };
}
export function drawResizeHint(e: { clientX: number; clientY: number }, d: Resize, dt: number) {
  const { ticks, note } = resizePreview(d, dt);
  const match = noteRecording(note);
  let hint = $('#dropHint') as HTMLElement;
  if (!hint) {
    hint = document.createElement('div');
    hint.id = 'dropHint';
    document.body.append(hint);
  }
  hint.textContent = [
    tailText(note, ticks), ticks + ' 刻',
    match.kind === 'recording' ? articulationLabel(match.sample.layer.articulation)
      : match.kind === 'missing' ? '缺录音' : strikes(note, ticks) > 1 ? '敲 ' + strikes(note, ticks) + ' 次' : '',
    d.span + dt > d.max ? '已到边界' : '',
  ].filter(Boolean).join('　·　');
  hint.style.top = Math.max(5, e.clientY - 40) + 'px';
  hint.style.left = clamp(e.clientX + 9, 5, innerWidth - hint.offsetWidth - 6) + 'px';
}
export function endResize(d: Resize, dt: number, moved: boolean) {
  const { ticks, note } = resizePreview(d, dt);
  if (!moved || ticks === d.span) {
    render();
    if (moved && d.max === d.span) tip('已到下一个同音或片段边界');
    return;
  }
  update('调整时长', () => commitTail(d.c, d.n, note.tail));
  rememberLength(d.n);
  void listenNote(d.n, ticks);
}

const recordedName = '录音时值';
/** One-level menu for the selected notes. A choice applies at once. */
export function lengthMenu(x: number, y: number, trigger?: HTMLElement) {
  const notes: Note[] = targets().map(({ n }) => n);
  if (!state.writing || !notes.length) return tip('请先点选音符');
  const recorded = notes.every(usesRecording);
  const kinds = new Set(notes.map((n) => n.tail?.kind ?? 'natural'));
  const names = recorded ? { natural: durationNames.natural, recording: recordedName } : durationNames;
  pop(x, y, Object.entries(names).map(([kind, name]) =>
    ['length:' + kind, name, '', false, kinds.size === 1 && kinds.has(kind)]), trigger);
}
/** Opens the menu beside the selection, for the keyboard. */
export function lengthMenuAtSelection() {
  const tile = document.querySelector<HTMLElement>('#notes [data-n="' + CSS.escape(state.selected[0] ?? '') + '"]');
  const box = (tile ?? document.querySelector('#lower')).getBoundingClientRect();
  lengthMenu(box.left, tile ? box.bottom + 2 : box.top + 20);
}
export function setLength(kind: 'natural' | 'recording' | Kind) {
  const items = targets();
  const m = memory();
  const changes = items.map(({ n, c, j }) => {
    if (kind === 'natural') return { c, n, tail: undefined };
    const room = roomFor(state.p.tracks[j], c, n, usesRecording(n));
    const span = n.tail?.ticks ?? (m.ticks > 1 ? m.ticks : 4);
    return { c, n, tail: tailFor(n, Math.min(span, room), kind === 'recording' ? undefined : kind) };
  }).filter(({ n, tail }) => JSON.stringify(tail) !== JSON.stringify(n.tail));
  if (kind !== 'natural' && kind !== 'recording') m.kind = kind;
  if (!changes.length) return;
  if (kind !== 'natural' && changes.every(({ n, tail }) => !tail && !n.tail)) return tip('后面紧挨着同音，放不下长音');
  update('长音 · ' + (kind === 'recording' ? recordedName : durationNames[kind]), () => {
    for (const { c, n, tail } of changes) commitTail(c, n, tail);
  });
  if (changes.length === 1) void listenNote(changes[0].n, changes[0].tail?.ticks);
}
