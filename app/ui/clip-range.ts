import { state } from './session.js';

export type ClipSource = { id: string; j: number; edge?: 'a' | 'b'; single?: boolean };
type Clip = { id: string; a: number; b: number };
type Edges = { first: boolean; last: boolean };
export type MoveRange = { ids: Map<string, Edges>; whole: boolean };

// Resolve the same set before pointer capture and at drag activation. Adjacent
// clips share an outline. A rest or a different track always starts a new one.
export function moveRange(source: ClipSource, copy: boolean): MoveRange {
  const { id, j, edge, single } = source;
  const selection = new Set<string>(state.sel);
  const multi = !edge && !single && selection.size > 1 && selection.has(id);
  const whole = !multi && !single && !copy && !edge;
  const ids = new Map<string, Edges>();
  const tracks = multi ? state.p.tracks : [state.p.tracks[j]];
  for (const tr of tracks) {
    const parts: Clip[] = tr.clips.filter((c: Clip) =>
      multi ? selection.has(c.id) : whole || id === c.id,
    );
    parts.sort((a, b) => a.a - b.a);
    parts.forEach((c, i) =>
      ids.set(c.id, { first: parts[i - 1]?.b !== c.a, last: parts[i + 1]?.a !== c.b }),
    );
  }
  return { ids, whole };
}
export function outline(el: HTMLElement, range: MoveRange) {
  const edges = range.ids.get(el.dataset.id);
  if (!edges) return;
  el.classList.add('move-range');
  el.classList.toggle('first-edge', edges.first);
  el.classList.toggle('last-edge', edges.last);
}
let hovered: HTMLElement,
  mode = '',
  last: PointerEvent;
function clear() {
  for (const el of document.querySelectorAll('.laneInner .move-range'))
    el.classList.remove('move-range', 'first-edge', 'last-edge');
  hovered = undefined;
}
function show(target: Element, mod: MouseEvent | KeyboardEvent) {
  const el = target?.closest<HTMLElement>('.laneInner .clip');
  if (!el || state.trial || state.writing || mod.ctrlKey || mod.metaKey) {
    if (hovered) clear();
    return;
  }
  const edge = target.closest<HTMLElement>('[data-edge]')?.dataset.edge as ClipSource['edge'];
  const key = [mod.shiftKey, mod.altKey, edge].join();
  if (el === hovered && mode === key) return;
  clear();
  hovered = el;
  mode = key;
  const j = Number(el.closest<HTMLElement>('[data-r]').dataset.r);
  const range = moveRange({ id: el.dataset.id, j, edge, single: mod.shiftKey }, mod.altKey);
  for (const clip of document.querySelectorAll<HTMLElement>('.laneInner .clip'))
    outline(clip, range);
}
export function refreshClipHover() {
  if (last && !state.drag && !state.writing)
    show(document.elementFromPoint(last.clientX, last.clientY), last);
}
export function wireClipHover() {
  document.addEventListener('pointermove', (e) => {
    last = e;
    if (!state.drag) show(e.target as Element, e);
  });
  document.addEventListener(
    'pointerdown',
    () => {
      if (hovered) clear();
    },
    true,
  );
  const leave = () => {
    last = undefined;
    if (hovered) clear();
  };
  window.addEventListener('blur', leave);
  document.addEventListener('pointerleave', leave);
  document.addEventListener('scroll', refreshClipHover, true);
  for (const event of ['keydown', 'keyup'])
    document.addEventListener(event, (e: KeyboardEvent) => {
      if (last && !state.drag && ['Shift', 'Alt', 'Meta', 'Control'].includes(e.key))
        show(document.elementFromPoint(last.clientX, last.clientY), e);
    });
}
