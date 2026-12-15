import { recommendedWidth, supportBlocks } from './circuit.ts';
import type { CircuitOptions, CircuitProject } from './circuit.ts';

type Settings = Pick<CircuitOptions, 'routing' | 'layout' | 'width' | 'support'>;
type Project = CircuitProject & {
  revision?: string;
  buildRouting?: Settings['routing'];
  buildLayout?: Settings['layout'];
  buildWidth?: number;
  buildSupport?: string;
};

export function buildSettings(p: Project, options: CircuitOptions = {}) {
  const {
    routing = p.buildRouting ?? 'track',
    layout = p.buildLayout ?? 'snake',
    support = p.buildSupport ?? 'stone',
  } = options;
  if (!['track', 'compact', 'instrument', 'group'].includes(routing))
    throw Error('无效的分线方式 --routing');
  if (layout !== 'snake' && layout !== 'straight') throw Error('无效的布局 --layout');
  const { width = p.buildWidth ?? recommendedWidth(p, { ...options, routing, layout }) } = options;
  if (!Number.isSafeInteger(width) || width < 1 || width > 360000)
    throw Error('宽度须为 1 到 360000 的整数');
  if (!supportBlocks.includes(support)) throw Error('无效的支撑方块 --support');
  return { routing, layout, width, support };
}
