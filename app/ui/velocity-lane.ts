import { listenNote, playing } from './audio.js';
import { fitCanvas, rollPalette, timeLines } from './roll-canvas.ts';
import { findParts, ownNotes, velocityEditable as editable, type Part } from './roll-notes.ts';
import { trackColor } from './roll-tracks.ts';
import { drawStatus, viewWidth } from './workspace.js';
import { update } from './history.js';
import { btn, ic } from './dom.js';
import { state } from './session.js';

export const velocityHeights = { min: 44, max: 260, initial: 92 };
const collapsed = 24;
const pad = 7;
// Zero would silence the note. The lane only makes it as quiet as it gets.
const quietest = 0.01;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const clamp = (v: number) => Math.min(1, Math.max(quietest, v));

let shown = true;
let height = velocityHeights.initial;
/** Values under the pointer. The score changes once, when the pointer lets go. */
let draft: Map<string, number> | undefined;
let gesture: {
  id: number; x: number; y: number; group?: Map<string, number>; from: number;
  project: object; revision: string; track: number;
} | undefined;
let audition = 0;
let latest: Part | undefined;

const valueOf = (h: Part) => draft?.get(h.note.id) ?? h.note.a;
const inView = () => ownNotes(state.scroll / state.z - 12 / state.z, (state.scroll + viewWidth()) / state.z)
  .filter((h) => h.note.t * state.z - state.scroll > -12);
const barWidth = () => Math.max(2, Math.min(9, state.z - 1));

/** Takes its space before the roll above measures its own height. */
export function placeVelocity() {
  const box = q('#velocity');
  box.hidden = !state.writing || state.gallery;
  if (!box.hidden && !box.childElementCount) build(box);
}

export function drawVelocity() {
  if (q('#velocity').hidden || !shown) return;
  const lane = q('#velocity-lane');
  const canvas = q<HTMLCanvasElement>('#velocity-lane canvas');
  const width = viewWidth(), tall = lane.clientHeight;
  const g = fitCanvas(canvas, width, tall);
  const c = rollPalette(canvas);
  g.fillStyle = c.bg;
  g.fillRect(0, 0, width, tall);
  timeLines(g, c, width, tall);
  const y = (a: number) => pad + (1 - a) * (tall - 2 * pad);
  g.fillStyle = c.bar;
  for (const tier of [0.25, 0.5, 0.75, 1]) g.fillRect(0, Math.round(y(tier)), width, 1);
  const parts = inView();
  const chosen = new Set(state.selected);
  const some = parts.some((h) => chosen.has(h.note.id));
  const w = barWidth(), tone = trackColor(state.focus);
  // Louder bars first, so a quieter note of the same chord stays visible.
  for (const h of [...parts].sort((a, b) => valueOf(b) - valueOf(a))) {
    const x = Math.round(h.note.t * state.z - state.scroll);
    const top = y(valueOf(h));
    const live = editable(h);
    g.globalAlpha = !live ? 0.3 : some && !chosen.has(h.note.id) ? 0.45 : 1;
    g.fillStyle = live ? tone : c.rest;
    g.fillRect(x, top, w, tall - top);
    g.fillStyle = chosen.has(h.note.id) ? c.chosen : c.edge;
    g.fillRect(x, top, w, 2);
  }
  g.globalAlpha = 1;
  const off = parts.length ? !parts.some(editable)
    : state.p.buildSoundScheme ? state.p.buildSoundScheme === 'vanilla' : state.p.buildRange === 'vanilla';
  lane.classList.toggle('off', off);
  describe(lane, off);
}

function describe(lane: HTMLElement, off: boolean) {
  const picked = state.selected.length ? findParts(state.selected).filter(editable) : [];
  const value = picked.length ? Math.round((picked.reduce((sum, h) => sum + valueOf(h), 0) / picked.length) * 100) : 0;
  lane.ariaDisabled = String(off || !picked.length);
  lane.ariaValueNow = String(value);
  lane.ariaValueText = off ? '游戏原声不分力度' : !picked.length ? '未选音符'
    : value + '%' + (picked.length > 1 ? '，' + picked.length + ' 个音符的平均值' : '');
}

function build(box: HTMLElement) {
  box.innerHTML = '<div id="velocity-resize" role="separator" aria-orientation="horizontal" aria-label="力度栏高度" tabindex="0"' +
    ' data-tip="拖动调整高度"></div><div class="velocity-head">' +
    btn('velocity', '力度' + ic('down', 12), '') + '</div>' +
    '<div id="velocity-lane" role="slider" tabindex="0" aria-label="力度" aria-valuemin="1" aria-valuemax="100">' +
    '<canvas aria-hidden="true"></canvas><span class="velocity-off">游戏原声不分力度</span><output hidden></output></div>';
  layout();
  wire(box);
}
function layout() {
  const box = q('#velocity');
  if (!box?.childElementCount) return;
  box.classList.toggle('collapsed', !shown);
  box.style.height = (shown ? height : collapsed) + 'px';
  q('[data-a=velocity]').ariaExpanded = String(shown);
  const handle = q('#velocity-resize');
  handle.ariaValueMin = String(velocityHeights.min);
  handle.ariaValueMax = String(velocityHeights.max);
  handle.ariaValueNow = String(height);
}

/** Change the lane and remember it for every project. */
export async function setVelocityLane(next: { height?: number; shown?: boolean }, redraw: () => void) {
  const before = { height, shown };
  if (next.height !== undefined) height = Math.round(Math.min(velocityHeights.max, Math.max(velocityHeights.min, next.height)));
  if (next.shown !== undefined) shown = next.shown;
  layout();
  redraw();
  if (before.height === height && before.shown === shown) return;
  await window.desktop?.preferences('configure', { velocityHeight: height, velocityShown: shown });
}
export const velocityLane = () => ({ velocityHeight: height, velocityShown: shown });
export const velocityReady = (async () => {
  try {
    const saved = await window.desktop?.preferences('get');
    if (saved?.velocityHeight) height = saved.velocityHeight;
    shown = saved?.velocityShown !== false;
  } catch {
    // Keep the defaults.
  }
})();

function listen() {
  clearTimeout(audition);
  const h = latest;
  latest = undefined;
  if (!h || !draft || playing) return;
  const values = draft;
  // The loudest note sets the scale, so the preview uses the values being drawn.
  const project = {
    ...state.p,
    revision: undefined,
    tracks: state.p.tracks.map((tr, r) => r !== state.focus ? tr : {
      ...tr, dynamics: true,
      clips: tr.clips.map((c) => ({ ...c, ns: c.ns.map((n) => (values.has(n.id) ? { ...n, a: values.get(n.id) } : n)) })),
    }),
  };
  void listenNote({ ...h.note, a: values.get(h.note.id) ?? h.note.a }, h.span, project);
}
function touch(h: Part, a: number) {
  if (draft.get(h.note.id) === a) return;
  draft.set(h.note.id, a);
  latest = h;
  clearTimeout(audition);
  audition = window.setTimeout(listen, 140);
}

/** The lane and the footer show the same number while it changes. */
function showDraft() {
  drawVelocity();
  drawStatus((h: Part) => valueOf(h));
}

function value(clientY: number) {
  const box = q('#velocity-lane').getBoundingClientRect();
  return clamp(1 - (clientY - box.top - pad) / (box.height - 2 * pad));
}
function say(e: { clientX: number } | undefined, a = 0) {
  const out = q('#velocity-lane output');
  out.hidden = !e;
  if (!e) return;
  out.textContent = Math.round(a * 100) + '%';
  const box = q('#velocity-lane').getBoundingClientRect();
  out.style.left = Math.min(box.width - 44, Math.max(2, e.clientX - box.left + 12)) + 'px';
}
function move(e: PointerEvent) {
  const g = gesture;
  const left = q('#velocity-lane').getBoundingClientRect().left;
  const px = e.clientX - left, a = value(e.clientY);
  if (g.group) {
    const change = a - g.from;
    for (const h of findParts(g.group.keys())) touch(h, clamp(g.group.get(h.note.id) + change));
    say(e, a);
  } else {
    // Every bar between two pointer events gets the height of the line drawn.
    const lo = Math.min(g.x, px), hi = Math.max(g.x, px), w = Math.max(6, barWidth());
    for (const h of inView()) {
      const x = h.note.t * state.z - state.scroll;
      if (x > hi || x + w < lo || !editable(h)) continue;
      const at = Math.min(hi, Math.max(lo, x + w / 2));
      touch(h, clamp(g.x === px ? a : g.y + ((a - g.y) * (at - g.x)) / (px - g.x)));
    }
    say(e, a);
  }
  g.x = px;
  g.y = a;
  showDraft();
}
function begin(e: PointerEvent) {
  if (e.button !== 0 || gesture || state.drag || state.trial) return;
  e.preventDefault();
  const lane = q('#velocity-lane');
  lane.focus({ preventScroll: true });
  const px = e.clientX - lane.getBoundingClientRect().left, a = value(e.clientY);
  const w = Math.max(6, barWidth());
  const near = inView().filter((h) => {
    const x = h.note.t * state.z - state.scroll;
    return editable(h) && px >= x - 2 && px <= x + w;
  });
  const chosen = new Set(state.selected);
  const held = state.selected.length > 1 ? near.find((h) => chosen.has(h.note.id)) : undefined;
  draft = new Map();
  gesture = {
    id: e.pointerId, x: px, y: a, from: a, project: state.p, revision: state.p.revision, track: state.focus,
    group: held && new Map(findParts(chosen).filter(editable).map((h) => [h.note.id, h.note.a])),
  };
  state.drag = { kind: 'velocity' };
  lane.setPointerCapture(e.pointerId);
  // Pressing a bar of a group must not jump. A single bar follows the pointer.
  if (!gesture.group) move(e);
}
function commit(label = '调整力度') {
  const values = draft;
  listen();
  draft = undefined;
  if (!values) return;
  const changed = findParts(values.keys()).filter((h) => h.note.a !== values.get(h.note.id));
  if (!changed.length) return showDraft();
  update(label, () => {
    // Setting velocities by hand asks to hear them, also from notes that a
    // game sound would play at one level.
    state.p.tracks[changed[0].r].dynamics = true;
    for (const h of changed) h.note.a = Number(values.get(h.note.id).toFixed(3));
  }, true);
}
function finish(ok: boolean) {
  const g = gesture;
  if (!g) return;
  gesture = undefined;
  state.drag = null;
  say(undefined);
  const lane = q('#velocity-lane');
  if (lane.hasPointerCapture(g.id)) lane.releasePointerCapture(g.id);
  if (ok && state.p === g.project && state.p.revision === g.revision && state.focus === g.track) return commit();
  clearTimeout(audition);
  draft = undefined;
  showDraft();
}

function wire(box: HTMLElement) {
  const lane = q('#velocity-lane');
  lane.addEventListener('pointerdown', begin);
  lane.addEventListener('pointermove', (e) => {
    if (gesture?.id !== e.pointerId) return;
    if (e.buttons & 1) move(e);
    else finish(true);
  });
  lane.addEventListener('pointerup', (e) => {
    if (gesture?.id === e.pointerId && e.button === 0) finish(true);
  });
  for (const type of ['pointercancel', 'lostpointercapture'] as const)
    lane.addEventListener(type, (e) => {
      if (gesture?.id === e.pointerId) finish(false);
    });
  window.addEventListener('blur', () => finish(false));
  document.addEventListener('keydown', (e) => {
    if (!gesture) return;
    if (e.key === 'Escape') finish(false);
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  lane.addEventListener('keydown', (e) => {
    const step = { ArrowUp: 0.05, ArrowDown: -0.05, PageUp: 0.25, PageDown: -0.25, Home: -1, End: 1 }[e.key];
    if (!step || e.ctrlKey || e.metaKey || e.altKey || state.trial) return;
    e.preventDefault();
    e.stopPropagation();
    const picked = findParts(state.selected).filter(editable);
    if (!picked.length) return;
    draft ??= new Map();
    for (const h of picked) touch(h, clamp(valueOf(h) + step));
    showDraft();
  });
  // A held key is one change.
  lane.addEventListener('keyup', () => {
    if (draft && !gesture) commit();
  });
  lane.addEventListener('blur', () => {
    if (draft && !gesture) commit();
  });

  const handle = q('#velocity-resize');
  const resize = (next: number) => {
    height = Math.round(Math.min(velocityHeights.max, Math.max(velocityHeights.min, next)));
    layout();
    box.dispatchEvent(new CustomEvent('lane-resize', { bubbles: true }));
  };
  const save = () => window.desktop?.preferences('configure', { velocityHeight: height, velocityShown: shown }).catch(() => {});
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !shown) return;
    e.preventDefault();
    e.stopPropagation();
    handle.setPointerCapture(e.pointerId);
    const y = e.clientY, before = height;
    const drag = (m: PointerEvent) => resize(before + y - m.clientY);
    const up = () => {
      handle.removeEventListener('pointermove', drag);
      void save();
    };
    handle.addEventListener('pointermove', drag);
    handle.addEventListener('lostpointercapture', up, { once: true });
  });
  handle.addEventListener('keydown', (e) => {
    const step = { ArrowUp: 10, ArrowDown: -10 }[e.key];
    if (!step || !shown) return;
    e.preventDefault();
    e.stopPropagation();
    resize(height + step);
    void save();
  });
}
