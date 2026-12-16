import type { CliActivity } from '../domain/cli-activity.ts';
import { state } from './session.js';
import { rowTop } from './roll-pitch.ts';
import { visibleTrack } from './roll-tracks.ts';
import { gridX, renderViewport, viewWidth } from './workspace.js';
import { ic } from './dom.js';

const get = (id: string) => document.getElementById(id);
const lane = (r: number) =>
  document.querySelector<HTMLElement>('#trackList .lane[data-r="' + (r - 1) + '"]');
export function target(a: CliActivity) {
  return a.side === 'before' ? a.before[0] : (a.after[0] ?? a.before[0]);
}
export function hasLocation(a: CliActivity) {
  return (
    a.status !== 'failed' &&
    a.status !== 'timeout' &&
    !!(a.tracks.length || a.start != null || a.end != null || target(a))
  );
}

// Keep the writing track, playhead, zoom, selection and undo stack unchanged.
export function panTo(a: CliActivity) {
  const n = target(a),
    tick = n?.t ?? a.start ?? (a.end != null ? 0 : null);
  const row = lane(n?.track ?? a.tracks[0]);
  if (tick != null) {
    state.scroll = Math.max(0, tick * state.z - viewWidth() * 0.28);
    renderViewport();
  }
  if (row) row.scrollIntoView({ block: 'nearest' });
  if (state.writing && n && state.p.tracks[n.track - 1] && visibleTrack(n.track - 1)) {
    const box = get('lower');
    box.scrollTop = rowTop(n.midi) + state.rowH / 2 - box.clientHeight / 2;
  }
}

let previous = '';
export function drawMarks(layer: HTMLElement, events: CliActivity[]) {
  if (!events.length) {
    previous = '';
    layer.replaceChildren();
    return;
  }
  const viewport = get(state.writing ? 'lower' : 'trackList');
  const view = viewport.getBoundingClientRect(),
    left = gridX(),
    right = left + viewWidth();
  const top = view.top,
    bottom = top + viewport.clientHeight;
  const x = (t: number) => left + t * state.z - state.scroll;
  const grid = get('grid')?.getBoundingClientRect();
  const list = get('trackList').getBoundingClientRect();
  let html = '';
  const rect = (l: number, t: number, w: number, h: number) =>
    'left:' + l + 'px;top:' + t + 'px;width:' + w + 'px;height:' + h + 'px';
  for (const [idx, a] of events.entries()) {
    if (!hasLocation(a)) continue;
    const notes = a.side === 'before' || !a.after.length ? a.before : a.after;
    const proposal =
      a.side !== 'before' &&
      a.after.length > 0 &&
      (a.command === 'propose' || a.dryRun || (!a.inPlace && !a.writtenCopy));
    const writing = a.side !== 'before' && a.after.length > 0;
    const tone = proposal ? 'preview' : writing ? 'written' : 'reading';
    let marks = '',
      pin = '';
    const rows = new Set([...a.tracks, ...notes.map((n) => n.track)]);
    for (const r of rows) {
      const b = lane(r)?.querySelector('.rail')?.getBoundingClientRect();
      if (!b || b.top < list.top || b.bottom > list.bottom) continue;
      marks +=
        '<div class="cli-rail" style="' + rect(b.left, b.top, b.width, b.height) + '"></div>';
    }
    if (grid && state.writing && notes.length && (a.after.length || notes.length === 1)) {
      for (const n of notes) {
        if (!state.p.tracks[n.track - 1] || !visibleTrack(n.track - 1)) continue;
        const l = Math.max(left, x(n.t) - 2),
          r = Math.min(right, x(n.t + n.d) + 1);
        const t = Math.max(top, grid.top + rowTop(n.midi) - 1),
          b = Math.min(bottom, grid.top + rowTop(n.midi) + state.rowH + 1);
        if (r <= l || b <= t) continue;
        marks += '<div class="cli-hit" style="' + rect(l, t, r - l, b - t) + '"></div>';
        if (!idx && notes.length === 1) {
          const anchor = Math.max(left, Math.min(r - 4, right - 24));
          const flip = anchor > right - 25 && anchor > left + 25,
            above = b + 23 > bottom;
          pin =
            '<div class="cli-pin ' +
            (flip ? 'flip ' : '') +
            (above ? 'above' : '') +
            '" style="left:' +
            anchor +
            'px;top:' +
            (above ? t + 2 : b - 3) +
            'px">' +
            ic('cliPointer', 22) +
            '</div>';
        }
      }
    } else {
      const start = a.start ?? (notes.length ? Math.min(...notes.map((n) => n.t)) : 0);
      const end = a.end ?? (notes.length ? Math.max(...notes.map((n) => n.t + n.d)) : undefined);
      if (end == null && a.start == null) {
        html = '<div class="' + tone + '">' + marks + '</div>' + html;
        continue;
      }
      const l = Math.max(left, x(start)),
        r = end == null ? right : Math.min(right, x(end));
      if (r <= l) continue;
      const spans =
        state.writing || !rows.size
          ? [{ top, bottom }]
          : Array.from(rows, (r) => lane(r)?.getBoundingClientRect());
      for (const area of spans) {
        if (!area) continue;
        const t = Math.max(top, area.top),
          b = Math.min(bottom, area.bottom);
        if (t >= b) continue;
        marks += '<div class="cli-scope" style="' + rect(l, t, r - l, b - t) + '"></div>';
      }
    }
    html = '<div class="' + tone + (idx ? ' secondary' : '') + '">' + marks + pin + '</div>' + html;
  }
  if (previous !== html) {
    previous = html;
    layer.innerHTML = html;
  }
}
