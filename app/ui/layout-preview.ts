import type { CircuitPlan } from '../domain/circuit.ts';
import type { LayoutRule } from '../domain/layout-rule.ts';

// Draw the rule in local coordinates, then overlay actual world-space blocks.
export function layoutPreview(rule: LayoutRule, plan: CircuitPlan, selected: number) {
  const { width: w, depth: d } = rule;
  const angle = { east: 0, south: 90, west: 180, north: 270 }[rule.facing];
  const [width, depth] = angle % 180 ? [d, w] : [w, d];
  const size = Math.max(width, depth);
  const handles: string[] = [];
  const routes = rule.zones
    .map((zone, i) => {
      let z = zone.z,
        path = 'M.5 ' + (z + 0.5);
      for (const [j, s] of zone.segments.entries()) {
        if (i === selected)
          handles.push(
            `<circle data-end="${j}" cx="${s.to + 0.5}" cy="${z + 0.5}" r="${Math.max(0.8, size / 64)}" fill="#8de9cf" stroke="#16212e" stroke-width=".18"/>`,
          );
        path += ' H' + (s.to + 0.5);
        if (j < zone.segments.length - 1) {
          z += s.gap ?? 4;
          path += ' V' + (z + 0.5);
        }
      }
      return `<path d="${path}" stroke="${i === selected ? '#8de9cf' : '#80b7ff'}" stroke-dasharray="1 .45" stroke-width=".35" fill="none"/>`;
    })
    .join('');
  const areas = rule.reserved
    .map(
      (a, i) =>
        `<rect data-area="${i}" x="${a.x}" y="${a.z}" width="${a.width}" height="${a.depth}" fill="#eda15c66" stroke="#f7bc84" stroke-width=".2"/>`,
    )
    .join('');
  let wires = '',
    notes = '';
  const step = Math.max(1, Math.ceil(plan.blocks.length / 24000));
  for (const [i, b] of plan.blocks.entries()) {
    if (i % step) continue;
    const mark = 'M' + (b.x + 0.5) + ' ' + (b.z + 0.5) + 'h.01';
    if (b.id === 'note_block') notes += mark;
    else wires += mark;
  }
  const errors = plan.issues
    .filter((b) => b.level === 'error' && Number.isFinite(b.x) && Number.isFinite(b.z))
    .slice(0, 24)
    .map(
      (b) =>
        `<circle cx="${b.x + 0.5}" cy="${b.z + 0.5}" r="${Math.max(1, size / 48)}" fill="none" stroke="#ff796f" stroke-width="${Math.max(0.3, size / 160)}"/>`,
    )
    .join('');
  return `<svg role="img" aria-label="当前全曲结构俯视图，北向上" viewBox="-1 -1 ${width + 2} ${depth + 2}">
 <rect width="${width}" height="${depth}" fill="#243345" stroke="#52687e" stroke-width=".16"/>
 <g data-local transform="translate(${width / 2} ${depth / 2}) rotate(${angle}) translate(${-w / 2} ${-d / 2})">${areas}${routes}${handles.join('')}</g>
 <g pointer-events="none" stroke-linecap="round"><path d="${wires}" stroke="#91aec3" stroke-width=".78"/><path d="${notes}" stroke="#f5da78" stroke-width="1.35"/>${errors}</g></svg>`;
}
