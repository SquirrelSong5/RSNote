import { all, triggers, heard } from './score.js';
import { voices } from './catalog.js';
import { supportById, supportError } from './support.ts';
import { baseId, finishCircuit, validRouting } from './circuit-check.ts';
export { checkCircuit, supportBlocks } from './circuit-check.ts';
export { writeLitematic, writeStructures } from './circuit-nbt.ts';

export type CircuitPosition = { x: number; y: number; z: number };
export type CircuitBlock = CircuitPosition & {
  id: string;
  props: Record<string, string>;
  /** Absolute score tick and original note data, present on note blocks. */
  t?: number;
  r?: number;
  k?: number;
  i?: number;
  noteId?: string;
};
export type CircuitIssue = Partial<CircuitPosition> & {
  level: 'error' | 'warning' | 'info';
  message: string;
  t?: number;
};
export type CircuitLayout = 'straight' | 'snake';
export type CircuitRouting = 'track' | 'compact' | 'instrument' | 'group';
export type CircuitOptions = {
  start?: number;
  end?: number;
  layout?: CircuitLayout;
  routing?: CircuitRouting;
  support?: string;
  width?: number;
  mode?: 'full' | 'natural';
};
export type CircuitPlan = {
  gameVersion?: string;
  name: string;
  blocks: CircuitBlock[];
  size: CircuitPosition;
  materials: Record<string, number>;
  issues: CircuitIssue[];
  start: CircuitPosition;
  ticks: number;
  hits: number;
  origin: number;
  layout: CircuitLayout;
  routing: CircuitRouting;
  support: string;
  lanes: { z: number; tracks: number[]; instruments: number[]; hits: number }[];
  /** Redstone ticks from pressing the button to score origin and full reset. */
  latency: number;
  reset: number;
};
export type CircuitStructure = CircuitPosition & { name: string; bytes: Uint8Array };
type ScoreNote = {
  id: string;
  t: number;
  i: number;
  k: number;
  a: number;
  tail?: { kind: string; ticks: number; step?: number };
};
export type CircuitProject = {
  name: string;
  gameVersion?: string;
  tracks: {
    group?: string;
    mute?: boolean;
    solo?: boolean;
    clips: { a: number; b: number; ns: ScoreNote[] }[];
  }[];
};
type Trigger = ScoreNote & { r: number };
type Lane = { groups: Trigger[][]; steps: number; z: number; pad: number };

// Each routing key owns a pool. Reset the pair counter independently on
// each new onset, even if other keys occur between notes of the same chord.
function lanesFor(q: CircuitProject, events: Trigger[], start: number, routing: CircuitRouting) {
  const pools = new Map<string | number, { lanes: Lane[]; t: number; count: number }>();
  const lanes: Lane[] = [];
  for (const n of events) {
    let key: string | number = n.r;
    if (routing === 'compact') key = 0;
    if (routing === 'instrument') key = n.i;
    // A numeric track index cannot alias a group named e.g. "2".
    if (routing === 'group') key = q.tracks[n.r].group || n.r;
    let pool = pools.get(key);
    if (!pool) {
      pool = { lanes: [], t: n.t, count: 0 };
      pools.set(key, pool);
    }
    if (pool.t !== n.t) {
      pool.t = n.t;
      pool.count = 0;
    }
    const j = Math.floor(pool.count++ / 2);
    let lane = pool.lanes[j];
    if (!lane) {
      lane = pool.lanes[j] = { groups: [], steps: 0, z: 0, pad: 0 };
      lanes.push(lane);
    }
    const last = lane.groups.at(-1)?.[0].t;
    if (last !== n.t) {
      // The first gap includes bus compensation, computed during scheduling.
      if (last !== undefined) lane.steps += Math.ceil((n.t - last) / 4);
      lane.groups.push([]);
    }
    lane.groups.at(-1).push(n);
  }
  // The last lane needs no bus beyond its entrance.
  return lanes.sort((a, b) => stepsFor(a, start) - stepsFor(b, start));
}

function stepsFor(lane: Lane, start: number) {
  return lane.steps + Math.ceil((lane.groups[0][0].t - start + 1 + lane.pad) / 4);
}

function eventsFor(q: CircuitProject, start: number, end: number, mode: CircuitOptions['mode']) {
  const events: Trigger[] = [];
  const tracks = q.tracks.map((tr, r) => (heard(r, q) ? tr : { clips: [] }));
  for (const n of mode === 'natural' ? all({ tracks }) : triggers({ tracks })) {
    if (n.a === 0 || n.t < start || n.t >= end) continue;
    if (
      !Number.isInteger(n.t) ||
      n.t > 360000 ||
      !Number.isInteger(n.i) ||
      !voices[n.i] ||
      !Number.isInteger(n.k) ||
      n.k < 0 ||
      n.k > 24
    )
      return '音符的时刻、音色或调音超出范围。';
    events.push(n);
    if (events.length > 100000) return '触发过多，请缩短范围或使用自然音。';
  }
  if (!events.length) return '所选范围内没有触发。';
  return events.sort((a, b) => a.t - b.t);
}

function rowCapacity(width: number) {
  return Math.floor((width - 7) / 2);
}

function rowsFor(steps: number, perRow: number) {
  return Math.max(1, Math.ceil((steps - 2) / perRow));
}

// Estimate depth before bus compensation. Search in eight-block increments
// without scheduling individual repeaters or allocating any circuit blocks.
export function recommendedWidth(
  q: CircuitProject,
  { routing = 'track', layout = 'snake', start = 0, end = Infinity, mode = 'full' }: CircuitOptions,
) {
  if (layout !== 'snake') return 48;
  const events = eventsFor(q, start, end, mode);
  if (typeof events === 'string') return 48;
  const steps = lanesFor(q, events, start, routing).map((lane) => stepsFor(lane, start));
  const stride = 8;
  let low = 48 / stride,
    high = 1024 / stride;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const width = mid * stride;
    const capacity = rowCapacity(width);
    const rows = steps.reduce((sum, n) => sum + rowsFor(n, capacity), 0);
    // Widening cannot shorten the bus once every lane fits in one row.
    if (rows > steps.length && 4 * rows > width) low = mid + 1;
    else high = mid;
  }
  return low * stride;
}

const maxBlocks = 400000;
// Row 0 begins at z=2. Boosters at z=13,25,... add one tick per three rows.
// The first row holds two more repeaters than subsequent rows.
function schedule(lanes: Lane[], start: number, perRow: number, notes: number) {
  function place(latency: number) {
    let row = 0,
      blocks = notes;
    for (const lane of lanes) {
      lane.z = 2 + 4 * row;
      lane.pad = latency - 1 - Math.floor(row / 3);
      if (lane.pad < 0) return false;
      const steps = stepsFor(lane, start);
      const turns = rowsFor(steps, perRow) - 1;
      blocks += 4 * steps + 16 * turns;
      row += turns + 1;
    }
    return blocks + 2 * (lanes.at(-1).z + 1);
  }
  // Increasing latency by one advances each entrance by at most three
  // rows: at +3 the extra booster cancels that tick. Thus feasibility is
  // monotone. Each booster costs at least 12 bus cells plus their supports.
  let low = 1,
    high = 1 + Math.floor(maxBlocks / 24);
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (place(mid)) high = mid;
    else low = mid + 1;
  }
  const blocks = place(low);
  return blocks && blocks <= maxBlocks ? low : 0;
}

export function buildCircuit(
  q: CircuitProject,
  {
    start = 0,
    end = Infinity,
    layout = 'straight',
    routing = 'compact',
    support = 'stone',
    width = 48,
    mode = 'full',
  }: CircuitOptions = {},
): CircuitPlan {
  const plan: CircuitPlan = {
    name: q.name,
    gameVersion: q.gameVersion,
    blocks: [],
    size: { x: 0, y: 0, z: 0 },
    materials: {},
    issues: [],
    start: { x: 0, y: 2, z: 0 },
    ticks: 0,
    hits: 0,
    origin: start,
    layout,
    routing,
    support,
    lanes: [],
    latency: 0,
    reset: 0,
  };
  const issue = (level: CircuitIssue['level'], message: string) =>
    plan.issues.push({ level, message });
  function fail(message: string) {
    issue('error', message);
    return plan;
  }
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !(end === Infinity || Number.isSafeInteger(end)) ||
    end <= start
  )
    return fail('请选择有效的红石刻范围。');
  if (!['full', 'natural'].includes(mode) || !['straight', 'snake'].includes(layout))
    return fail('未知的布线或延音模式。');
  if (!validRouting(routing)) return fail('未知的分线方式。');
  const problem = supportError(support, q.gameVersion);
  if (problem) return fail(problem);
  const supportProps = supportById.get(support).props;
  if (!Number.isSafeInteger(width) || width < 1 || width > 360000)
    return fail('布线宽度须为 1 到 360000 的整数。');
  const events = eventsFor(q, start, end, mode);
  if (typeof events === 'string') return fail(events);
  const lanes = lanesFor(q, events, start, routing);
  if (layout === 'snake' && width < 9) {
    plan.layout = 'straight';
    issue('warning', '折返至少需要 9 格宽，已改用直线。');
  }
  const perRow = plan.layout === 'snake' ? rowCapacity(width) : Infinity;
  const right = 2 * perRow + 4;
  const notes = events.reduce((total, n) => total + (baseId(n.i) === 'sand' ? 3 : 2), 0);
  plan.latency = schedule(lanes, start, perRow, notes);
  if (!plan.latency) return fail('线路过大，请缩短范围、增加折返宽度或减少声部。');
  const bus = lanes.at(-1).z;

  plan.hits = events.length;
  plan.ticks = events.at(-1).t - start + 1;
  plan.reset = plan.latency + plan.ticks - 1 + 10;
  function put(
    x: number,
    y: number,
    z: number,
    id: string,
    props: CircuitBlock['props'] = id === support ? { ...supportProps } : {},
    extra?: Pick<CircuitBlock, 't' | 'r' | 'i' | 'k' | 'noteId'>,
  ) {
    plan.blocks.push({ x, y, z, id, props, ...extra });
    plan.materials[id] = (plan.materials[id] ?? 0) + 1;
    plan.size.x = Math.max(plan.size.x, x + 1);
    plan.size.y = Math.max(plan.size.y, y + 1);
    plan.size.z = Math.max(plan.size.z, z + 1);
  }
  function part(x: number, z: number, id: string, props?: CircuitBlock['props']) {
    put(x, 1, z, support);
    put(x, 2, z, id, props);
  }
  const wire = (x: number, z: number) => part(x, z, 'redstone_wire', { power: '0' });
  const repeater = (x: number, z: number, facing: string, delay: number) =>
    part(x, z, 'repeater', {
      facing,
      delay: String(delay),
      locked: 'false',
      powered: 'false',
    });
  part(0, 0, 'stone_button', { face: 'floor', facing: 'south', powered: 'false' });
  for (let z = 1; z <= bus; z++)
    if (z > 1 && z % 12 === 1) repeater(0, z, 'north', 1);
    else wire(0, z);

  for (const lane of lanes) {
    const tracks = new Set<number>(),
      instruments = new Set<number>();
    let hits = 0;
    let x = 0,
      z = lane.z,
      dx = 1,
      now = start - 1 - lane.pad;
    for (const group of lane.groups) {
      while (now < group[0].t) {
        if (dx === 1 ? x === right : x === 4) {
          // Eight dust, no tick cost. Keep two columns clear of the bus.
          wire(x + dx, z);
          for (let k = 0; k <= 4; k++) wire(x + 2 * dx, z + k);
          z += 4;
          wire(x + dx, z);
          wire(x, z);
          dx = -dx;
        }
        const delay = Math.min(4, group[0].t - now);
        repeater(x + dx, z, dx === 1 ? 'west' : 'east', delay);
        x += 2 * dx;
        part(x, z, support);
        now += delay;
      }
      for (const [j, { id, t, r, i, k }] of group.entries()) {
        tracks.add(r);
        instruments.add(i);
        hits++;
        const side = z + (j ? 1 : -1);
        const base = baseId(i);
        if (base === 'sand') put(x, 0, side, support);
        put(x, 1, side, base, ['hay_block', 'bone_block'].includes(base) ? { axis: 'y' } : {});
        put(
          x,
          2,
          side,
          'note_block',
          { instrument: voices[i].id, note: String(k), powered: 'false' },
          { t, r, i, k, noteId: id },
        );
      }
    }
    plan.lanes.push({
      z: lane.z,
      tracks: [...tracks].sort((a, b) => a - b),
      instruments: [...instruments].sort((a, b) => a - b),
      hits,
    });
  }
  finishCircuit(plan);
  if (events.some((n) => n.i >= 16) && q.gameVersion?.startsWith('1.'))
    issue('warning', '铜号音色需要 Java 26.1 或更新版本。');
  else if (/^1\.1[45](\.|$)/.test(q.gameVersion))
    issue('warning', '导出的红石粉状态面向 Java 1.16.5 或更新版本。');
  if (Math.max(plan.size.x, plan.size.z) > 48)
    issue('warning', '请保持整条线路在模拟距离内，沿线跟随试听，远处的音符可能听不到。');
  return plan;
}
