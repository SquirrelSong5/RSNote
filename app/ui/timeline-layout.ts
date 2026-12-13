import { state } from './session.js';

// Measure at the CSS minimum, before the fixed lanes take their share of the
// free space. The scrolling lanes grow via flex and use the same maximum.
export function shareLaneHeight(axis: HTMLElement) {
  const fixed = axis.querySelectorAll<HTMLElement>('.reference, .effects');
  const rows = document.querySelector<HTMLElement>('#trackList .trackRows')!;
  const lanes = rows.querySelectorAll('.lane').length;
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

// Render once per viewport. The writing view also shows single ticks and
// ten-tick divisions until they are too close to distinguish.
export function timeGrid(step: number, width: number, x: (t: number) => number) {
  const { beat, writing, p, z, scroll } = state;
  const ticks = writing && z >= 4;
  let html = ticks ? `<i class="tick-grid" style="--z:${z}px;--sx:${-scroll}px"></i>` : '';
  if (ticks && !beat) return html;
  const interval = beat ? 600 / p.bpm : step;
  const baseT = beat ? p.origin : 0;
  const stride = interval * z >= 9 ? 1 : p.meter * Math.ceil(9 / (p.meter * interval * z));
  const firstLine = Math.floor((scroll / z - baseT) / (interval * stride));
  for (let i = 0; i <= Math.ceil(width / 9) + 1; i++) {
    const j = (firstLine + i) * stride;
    const t = baseT + j * interval;
    const left = x(t);
    if (left >= width) break;
    if (t >= 0)
      html += `<i class="line${beat && j % p.meter ? ' faint' : ''}" style="left:${left}px"></i>`;
  }
  return html;
}
