import { clamp, free } from '../domain/score.js';
import { audioRef, seek } from './audio.js';
import { tip } from './dom.js';
import { update } from './history.js';
import { pickClips, shiftClips } from './selection.js';
import { state } from './session.js';
import { graphic, tickAt, wavePath, x } from './timeline.js';
import { gridX, render, renderViewport, viewWidth } from './workspace.js';

const threshold = 5,
  snapRadius = 6,
  margin = 32;
import {moveRange,outline,type ClipSource as Source,type MoveRange} from './clip-range.ts';
const workspace = () => document.getElementById('workspace')!;
const lane = (j: number) => document.querySelector<HTMLElement>(`[data-r="${j}"] .laneInner`);

class TimelineDrag {
  down: PointerEvent;
  pointer: PointerEvent;
  source?: Source;
  copy: boolean;
  range?: MoveRange;
  start = state.scroll;
  previous = { gallery:state.gallery,focus: state.focus, sel: state.sel, selected: state.selected };
  painted?: PointerEvent;
  rows = document.querySelector<HTMLElement>('.trackRows')!;
  top = this.rows.scrollTop;
  valid = true;
  items: ReturnType<typeof pickClips>;
  edges: number[] = [];
  anchors: number[] = [];
  min = -360000;
  max = 360000;
  active = false;
  frame = 0;
  last = 0;
  delta = 0;
  target?: number;
  guide = document.createElement('i');
  badge = document.createElement('span');
  nodes = new Map<string, HTMLElement>();

  constructor(e: PointerEvent, source?: Source) {
    this.down = this.pointer = e;
    this.source = source;
    this.copy = !!source && !source.edge && e.altKey;
    if(source){
      this.range=moveRange(source,this.copy);
      state.gallery=false;
    }
    if (source && (source.single || !state.sel.includes(source.id) || state.sel.length === 1)) {
      state.focus = source.j;
      state.sel = [source.id];
      state.selected = [];
    }
    this.items = source ? pickClips().filter(({ c }) => !source.edge || source.id === c.id) : [];
  }

  activate() {
    this.active = true;
    const { p } = state;
    if(this.range?.whole){
      state.sel=[...this.range.ids.keys()];
      this.items=pickClips();
    }
    const moving = new Set(this.items.map(({ c }) => c.id));
    if (!this.source) {
      this.min -= p.shift;
      this.max -= p.shift;
      this.edges.push(p.shift, p.shift + audioRef.duration * 10);
    } else {
      if (p.ref) this.anchors.push(p.shift, p.shift + audioRef.duration * 10);
      for (const { c } of this.items) {
        const edge = this.source.edge;
        if (edge !== 'b') {
          this.edges.push(c.a);
          this.min = Math.max(this.min, -c.a);
        }
        if (edge !== 'a') {
          this.edges.push(c.b);
          this.max = Math.min(this.max, 360000 - c.b);
        }
        if (edge === 'a') this.max = c.b - c.a - 1;
        else if (edge === 'b') this.min = c.a + 1 - c.b;
        else
          for (const n of c.ns) {
            this.min = Math.max(this.min, -360000 - n.t);
            this.max = Math.min(this.max, 360000 - n.t);
          }
      }
    }
    for (const r of p.tracks)
      for (const c of r.clips) if (this.copy || !moving.has(c.id)) this.anchors.push(c.a, c.b);
    for (const m of p.marks) this.anchors.push(m.t);
    for (const cue of p.cues ?? []) this.anchors.push(cue.t, cue.t + cue.duration * 10);
    this.anchors.sort((a, b) => a - b);
    this.guide.id = 'drag-guide';
    this.guide.style.cssText =
      'position:fixed;pointer-events:none;z-index:100;width:1px;background:#e79229';
    this.badge.style.cssText =
      'position:fixed;pointer-events:none;z-index:101;padding:3px 7px;border-radius:var(--radius-control);color:white;background:#222e;font-size:12px';
    document.body.append(this.guide, this.badge);
    this.bindNodes();
  }

  bindNodes() {
    this.nodes.clear();
    if (!this.source) return;
    const ids = new Set(this.items.map(({ c }) => c.id));
    for (const el of document.querySelectorAll<HTMLElement>('.laneInner .clip')) {
      if (!ids.has(el.dataset.id!)) continue;
      const node = this.copy ? (el.cloneNode(true) as HTMLElement) : el;
      this.nodes.set(el.dataset.id!, node);
    }
  }

  // Measure from the unrounded grab point every time. Never carry a snap into the next frame.
  resolve(raw: number, width: number) {
    let best = Infinity,
      guide: number | undefined;
    this.delta = clamp(Math.round(raw / state.z), this.min, this.max);
    for (const edge of this.edges) {
      const pos = x(edge) + raw;
      if (pos < -snapRadius || pos > width + snapRadius) continue;
      const consider = (t: number) => {
        const distance = Math.abs(x(t) - pos);
        if (distance > snapRadius || distance >= best || x(t) < 0 || x(t) > width) return;
        const dt = Math.round(t - edge);
        // Audio ends and the playing cursor may fall between legal ticks.
        if (dt < this.min || dt > this.max || Math.abs(t - edge - dt) * state.z > 0.5) return;
        best = distance;
        this.delta = dt;
        guide = x(edge + dt);
      };
      let lo = 0,
        hi = this.anchors.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (x(this.anchors[mid]) < pos - snapRadius) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo; i < this.anchors.length && x(this.anchors[i]) <= pos + snapRadius; i++)
        consider(this.anchors[i]);
      consider(state.cursor);
    }
    return guide;
  }

  paint() {
    this.painted = this.pointer;
    const { clientX, clientY } = this.pointer;
    const left = gridX(),
      width = viewWidth();
    const guide = this.resolve(clientX - this.down.clientX + state.scroll - this.start, width);
    const dt = this.delta;
    let valid = true;
    if (!this.source) {
      const shift = state.p.shift + dt;
      const span = document.querySelector<HTMLElement>('#refwave .reference-span')!;
      if (span.style.left !== x(shift) + 'px') {
        span.style.left = x(shift) + 'px';
        document.querySelector('#refwave path')!.setAttribute('d', wavePath(shift));
      }
    } else {
      const edge = this.source.edge;
      if (!edge && this.items.length === 1) {
        const row = document
          .elementFromPoint(clientX, clientY)
          ?.closest<HTMLElement>('.lane[data-r]');
        if (row) this.target = Number(row.dataset.r);
      }
      for (const { c, j } of this.items) {
        const dest = this.target ?? j;
        const a = c.a + (edge === 'b' ? 0 : dt),
          b = c.b + (edge === 'a' ? 0 : dt);
        const ok = free(state.p.tracks[dest], a, b, this.copy ? [] : edge ? [c.id] : state.sel);
        valid &&= ok;
        let el = this.nodes.get(c.id);
        const parent = lane(dest);
        if (!parent) continue;
        // graphic() clips its SVG to the viewport. Reproject only cropped material.
        if ((!el || x(c.a) < 0 || x(c.b) > width || edge) && x(a) < width && x(b) > 0) {
          const html = graphic(
            edge ? { ...c, a, b } : c,
            dest,
            new Set(),
            new Set(state.sel),
            width,
            edge ? 0 : dt * state.z,
          );
          if (html) {
            el?.remove();
            parent.insertAdjacentHTML('beforeend', html);
            el = parent.lastElementChild as HTMLElement;
            this.nodes.set(c.id, el);
          }
        }
        if (!el) continue;
        if (el.parentElement !== parent) parent.append(el);
        el.classList.add('picked');
        outline(el,this.range);
        Object.assign(el.style, {
          left: x(a) + 'px',
          width: (b - a) * state.z + 'px',
          pointerEvents: 'none',
          opacity: '.8',
          zIndex: '2',
        });
        el.style.background = ok ? '' : '#b83535';
      }
    }
    this.valid = valid;
    this.guide.hidden = guide === undefined || !valid;
    if (!this.guide.hidden) {
      this.guide.style.left = left + guide + 'px';
      this.guide.style.top = document.getElementById('ruler')!.getBoundingClientRect().top + 'px';
      this.guide.style.bottom = innerHeight - workspace().getBoundingClientRect().bottom + 'px';
    }
    this.badge.style.left = clamp(clientX + 12, left, innerWidth - 116) + 'px';
    this.badge.style.top = Math.max(0, clientY - 32) + 'px';
    this.badge.textContent = valid
      ? (this.range?.whole?'整轨 · '+this.items.length+' 段　':this.copy?'复制 ':'') + (dt > 0 ? '+' : '') + dt + ' 刻'
      : '位置重叠';
  }

  schedule() {
    if (this.frame) return;
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0;
      if (state.drag !== this) return;
      const px = this.pointer.clientX - gridX();
      const speed =
        clamp((px - viewWidth() + margin) / margin, 0, 1) - clamp((margin - px) / margin, 0, 1);
      const elapsed = this.last ? Math.min(40, now - this.last) : 0;
      const limit = Math.max(0, 360000 * state.z - viewWidth());
      const next = clamp(state.scroll + speed * elapsed * 0.72, 0, limit);
      let vertical = 0;
      if (
        this.items.length === 1 &&
        !this.source.edge &&
        Math.abs(this.pointer.clientY - this.down.clientY) >= threshold
      ) {
        const { top, bottom } = this.rows.getBoundingClientRect();
        const y = this.pointer.clientY;
        if (y < top + margin && this.rows.scrollTop > 0) vertical = -1;
        if (
          y > bottom - margin &&
          this.rows.scrollTop + this.rows.clientHeight < this.rows.scrollHeight
        )
          vertical = 1;
        if (vertical) this.rows.scrollTop += vertical * elapsed * 0.45;
      }
      if (next !== state.scroll) {
        state.scroll = next;
        renderViewport();
        this.bindNodes();
      }
      this.paint();
      const scrolling = vertical || (speed > 0 && next < limit) || (speed < 0 && next > 0);
      this.last = scrolling ? now : 0;
      if (scrolling) this.schedule();
    });
  }

  close() {
    cancelAnimationFrame(this.frame);
    this.badge.remove();
    this.guide.remove();
    state.drag = null;
    const id = this.down.pointerId;
    if (workspace().hasPointerCapture(id)) workspace().releasePointerCapture(id);
  }
}

export const dragging = () => state.drag instanceof TimelineDrag;
export function beginDrag(e: PointerEvent, source?: Source) {
  e.preventDefault();
  workspace().setPointerCapture(e.pointerId);
  state.drag = new TimelineDrag(e, source);
}
export function moveDrag(e: PointerEvent) {
  const d: TimelineDrag = state.drag;
  if (e.pointerId !== d.down.pointerId) return;
  if (!(e.buttons & 1)) return cancelDrag(e);
  d.pointer = e;
  if (!d.active) {
    if (Math.hypot(e.clientX - d.down.clientX, e.clientY - d.down.clientY) < threshold) return;
    d.activate();
  }
  d.schedule();
}
export function finishDrag(e: PointerEvent) {
  const d: TimelineDrag = state.drag;
  if (e.pointerId !== d.down.pointerId || e.button !== 0) return false;
  if (!d.active && Math.hypot(e.clientX - d.down.clientX, e.clientY - d.down.clientY) >= threshold)
    d.activate();
  if (d.active && (e.clientX !== d.painted?.clientX || e.clientY !== d.painted?.clientY)) {
    d.pointer = e;
    d.paint();
  }
  d.close();
  const { source, delta: dt, target } = d;
  if (!d.active) {
    if(source?.single){
      const old=d.previous.sel;
      state.sel=old.includes(source.id)?old.filter(id=>id!==source.id):[...old,source.id];
      state.edit=null;
    }
    if (source) render();
    else seek(tickAt(d.down));
    return false;
  }
  if (!dt && (target === undefined || target === source?.j)) {
    if(d.range?.whole)Object.assign(state,d.previous);
    render();
  }
  else if (!d.valid) {
    tip('目标位置已有片段');
    render();
  }
  // LRC timestamps are absolute project ticks, independent of the reference offset.
  else if (!source) update('对齐原曲', () => (state.p.shift += dt));
  else if (source.edge) {
    const { c } = d.items[0];
    const a = c.a + (source.edge === 'a' ? dt : 0),
      b = c.b + (source.edge === 'b' ? dt : 0);
    update('修剪片段', () => {
      delete c.originalEnd;
      c.a = a;
      c.b = b;
    });
  } else {
    shiftClips(dt, d.copy, state.p.tracks[target]);
  }
  return true;
}
export function cancelDrag(e?: PointerEvent) {
  if (!dragging()) return;
  const d: TimelineDrag = state.drag;
  if (e && e.pointerId !== d.down.pointerId) return;
  d.close();
  Object.assign(state, d.previous);
  d.rows.scrollTop = d.top;
  state.scroll = d.start;
  renderViewport();
}
window.addEventListener('blur', () => cancelDrag());
document.addEventListener('lostpointercapture', cancelDrag);
document.addEventListener(
  'keydown',
  (e) => {
    if (!dragging()) return;
    if (e.key === 'Escape') cancelDrag();
    e.preventDefault();
    e.stopImmediatePropagation();
  },
  true,
);
