import { rulerStep } from './time-zoom.ts';
import { state } from './session.js';

export function metadata(label: '标记' | '同步歌词', count: number) {
  return `<div class="rail meta">${label}<small>${String(count).padStart(2, '0')}</small></div>`;
}

// Align to the same origin as timeGrid, even when the first bar is offscreen.
export function barNumbers(width: number, x: (t: number) => number) {
  if (!state.beat) return '';
  const { p, z, scroll } = state;
  const bar = (600 / p.bpm) * p.meter;
  const stride = Math.max(1, Math.ceil(42 / (bar * z)));
  const first = Math.max(0, Math.ceil((scroll / z - p.origin) / (bar * stride)));
  let html = '';
  for (let i = 0; i <= width / 42; i++) {
    const j = (first + i) * stride;
    const left = x(p.origin + j * bar);
    if (left >= width) break;
    html += `<b class="bar-index" style="left:${left}px">${String(j + 1).padStart(2, '0')}</b>`;
  }
  return html;
}

// Measure at the CSS minimum, before the fixed lanes take their share of the
// free space. The scrolling lanes grow via flex and use the same maximum.
// Writing keeps the minimum: the free space belongs to the piano roll.
export function shareLaneHeight(axis: HTMLElement) {
  if (state.writing) return;
  const fixed = axis.querySelectorAll<HTMLElement>('.reference, .effects:not(.fx-compact)');
  const rows = document.querySelector<HTMLElement>('#trackList .trackRows')!;
  const lanes = rows.querySelectorAll('.lane').length;
  if (!fixed.length) return;
  const base = fixed[0].getBoundingClientRect().height;
  const space = rows.getBoundingClientRect().height - lanes * base;
  if (!lanes || space <= 0) return;
  const headers = Array.from(rows.querySelectorAll('.aux')).reduce(
    (h, row) => h + row.getBoundingClientRect().height,
    0,
  );
  if (space <= headers) return;
  const height = base + (space - headers) / (lanes + fixed.length);
  for (const row of fixed) row.style.height = height + 'px';
}

type Lines = { kind: 'tick' | 'ten' | 'beat' | 'bar'; lines: number[] };

/** Vertical lines of the current viewport, in pixels from its left edge. */
export function gridLines(width: number): Lines[] {
  const { beat, writing, p, z, scroll } = state;
  // The writing view shows single ticks until they are too close to distinguish.
  const ticks = writing && z >= 4;
  const out: Lines[] = [];
  const every = (kind: Lines['kind'], step: number, from = 0, use = (_: number) => true) => {
    const lines: number[] = [];
    for (let j = Math.max(0, Math.ceil((scroll / z - from) / step)); ; j++) {
      const left = (from + j * step) * z - scroll;
      if (left >= width) break;
      if (use(j)) lines.push(left);
    }
    out.push({ kind, lines });
  };
  if (ticks) {
    every('tick', 1, 0, (j) => j % 10 !== 0);
    every('ten', 10);
  }
  if (beat) {
    const interval = 600 / p.bpm;
    const stride = interval * z >= 9 ? 1 : p.meter * Math.ceil(9 / (p.meter * interval * z));
    // Bars before the first beat still count from the same origin.
    const start = p.origin - Math.ceil(p.origin / (interval * p.meter)) * interval * p.meter;
    if (stride === 1) every('beat', interval, start, (j) => j % p.meter !== 0);
    every('bar', stride === 1 ? interval * p.meter : interval * stride, start);
  } else if (!ticks) every('bar', rulerStep(z));
  return out;
}

export function timeGrid(width: number) {
  return gridLines(width)
    .filter(({ kind }) => kind !== 'tick')
    .map(({ kind, lines }) => lines.map((x) => `<i class="line${kind === 'beat' ? ' faint' : ''}" style="left:${x}px"></i>`).join(''))
    .join('');
}
