import {
  readLayoutRule,
  orient,
  rotateFacing,
  type LayoutRule,
  type LayoutZone,
} from './layout-rule.ts';
import { headProps } from './head-skin.ts';
import { eventsFor, planSounds, type SoundEvent, type SoundMode, type SoundPlan, type SoundRange, type SoundRoute, type SoundScheme } from './sound-plan.ts';
import { eventUsesHead } from './circuit-sound.ts';
import { applyRelease, type ReleaseMode } from './note-timing.ts';
import type { Sample } from './samples.ts';
import { voices } from './catalog.js';
import { supportById, supportError } from './support.ts';
import { baseId, finishCircuit, validRouting } from './circuit-check.ts';
import { readSpatialLayout, spatialConstruction, type SpatialLayout } from './spatial-layout.ts';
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
  sound?: SoundEvent;
};
export type CircuitIssue = Partial<CircuitPosition> & {
  level: 'error' | 'warning' | 'info';
  message: string;
  r?:number;
  noteId?:string;
  code?: string;
  path?: string;
  t?: number;
};
export type CircuitLayout = 'straight' | 'snake';
export type CircuitRouting = 'track' | 'compact' | 'instrument' | 'group';
export type CircuitOptions = {
  range?: SoundRange;
  soundMode?: SoundMode;
  soundScheme?: SoundScheme | null;
  rule?: LayoutRule | null;
  spatial?: SpatialLayout | null;
  start?: number;
  end?: number;
  layout?: CircuitLayout;
  routing?: CircuitRouting;
  support?: string;
  width?: number;
  mode?: 'full' | 'natural';
};
export type CircuitPlan = {
  pureVanilla?: boolean;
  range?: SoundRange;
  sounds?: SoundPlan;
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
  layout: CircuitLayout | 'custom' | 'spatial';
  rule?: LayoutRule;
  spatial?: SpatialLayout;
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
  articulation?: string;
  soundRoute?: SoundRoute;
  tail?: { kind: string; ticks: number; step?: number };
};
export type CircuitProject = {
  buildRange?: SoundRange;
  buildSoundMode?: SoundMode;
  buildSoundScheme?: SoundScheme;
  buildRelease?: ReleaseMode;
  samples?: (Partial<Sample> & Pick<Sample, 'ogg'>)[];
  buildRule?: LayoutRule;
  buildSpatial?: SpatialLayout;
  name: string;
  gameVersion?: string;
  tracks: {
    name?: string;
    group?: string;
    mute?: boolean;
    solo?: boolean;
    soundRoute?: SoundRoute;
    /** Notes below full loudness leave the game sounds for a base or head. */
    dynamics?: boolean;
    clips: { a: number; b: number; ns: ScoreNote[] }[];
  }[];
};
type Trigger = SoundEvent;
type TimingTrigger = Pick<Trigger, 't' | 'r' | 'i'>;
type Lane<T extends TimingTrigger = Trigger> = { groups: T[][]; steps: number; z: number; pad: number; zone?: LayoutZone };

// Each routing key owns a pool. Reset the pair counter independently on
// each new onset, even if other keys occur between notes of the same chord.
function lanesFor<T extends TimingTrigger>(q: CircuitProject, events: T[], start: number, routing: CircuitRouting) {
  const pools = new Map<string | number, { lanes: Lane<T>[]; t: number; count: number }>();
  const lanes: Lane<T>[] = [];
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

function stepsFor(lane: Lane<TimingTrigger>, start: number) {
  return lane.steps + Math.ceil((lane.groups[0][0].t - start + 1 + lane.pad) / 4);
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
  {
    routing = 'track', layout = 'snake', start = 0, end = Infinity, mode = 'full',
    range = q.buildRange,
    soundMode = range === 'vanilla' ? 'legacy' : q.buildSoundMode ?? 'legacy',
    soundScheme = q.buildSoundScheme,
  }: CircuitOptions,
) {
  if (layout !== 'snake') return 48;
  const events = eventsFor({ ...q, buildSoundScheme: soundScheme ?? undefined }, start, end, mode, soundMode);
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

// Each lane reserves the whole declared path. This makes the bus delay
// independent of the music and avoids a fixed-point search for compensation.
function scheduleRule(plan: CircuitPlan, q: CircuitProject, events: Trigger[], notes: number) {
  const { zones, depth } = plan.rule;
  const assigned = new Map<number, number>();
  const parts = zones.map((zone, index) => {
    if (zone.tracks !== '*') for (const r of zone.tracks) assigned.set(r, index);
    return [] as Trigger[];
  });
  for (const n of events) parts[assigned.get(n.r) ?? zones.length - 1].push(n);
  const lanes: Lane[] = [];
  function capacity(index: number, path: string, message: string, x: number, z: number) {
    plan.issues.push({
      level: 'error',
      code: 'capacity',
      path: '$.zones[' + index + ']' + path,
      message,
      ...orient(plan.rule, { x, z }),
      y: 2,
    });
    return [];
  }
  for (const [index, zone] of zones.entries()) {
    const stride = zone.segments.reduce((n, s) => n + (s.gap ?? 4), 0);
    let z = zone.z;
    for (const lane of lanesFor(q, parts[index], plan.origin, zone.routing)) {
      if (z + 1 >= depth || z >= (zones[index + 1]?.z ?? depth))
        return capacity(index, '.z', '分区容不下更多分线，请增大分区或调整分线方式', 0, z);
      lanes.push({ ...lane, z, zone });
      z += stride;
    }
  }
  const bus = lanes.at(-1).z;
  const boosters = (z: number) => Math.floor((z - 1) / 12);
  plan.latency = 1 + boosters(bus);
  let blocks = notes + 2 * (bus + 1);
  for (const lane of lanes) {
    lane.pad = plan.latency - 1 - boosters(lane.z);
    let remaining = stepsFor(lane, plan.origin),
      x = 0,
      z = lane.z;
    blocks += remaining * 4;
    const index = zones.indexOf(lane.zone);
    for (const [j, s] of lane.zone.segments.entries()) {
      remaining -= Math.abs(s.to - x) / 2;
      x = s.to;
      if (remaining <= 0) break;
      if (j === lane.zone.segments.length - 1)
        return capacity(
          index,
          '.segments[' + j + '].to',
          '线路还需 ' + remaining + ' 个中继器位置，请延长路径',
          x,
          z,
        );
      const gap = s.gap ?? 4;
      z += gap;
      blocks += 2 * (gap + 4);
      if (z + 1 >= depth || z >= (zones[index + 1]?.z ?? depth))
        return capacity(index, '.segments[' + j + ']', '折返超出分区可用深度', x, z);
    }
    if (blocks > maxBlocks) return capacity(index, '.segments', '超过 400000 方块生成上限', x, z);
  }
  return lanes;
}

export function buildCircuit(
  q: CircuitProject,
  {
    start = 0,
    end = Infinity,
    range: requestedRange,
    soundMode,
    soundScheme,
    rule = q.buildRule,
    spatial = q.buildSpatial,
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
  if (spatial) {
    plan.layout = 'spatial';
    plan.routing = 'compact';
    try {
      plan.spatial = readSpatialLayout(spatial);
    } catch (e) {
      plan.issues.push({ level: 'error', code: e.code ?? 'spatial-input', path: e.path, message: e.message });
      return plan;
    }
  } else if (rule !== undefined && rule !== null) {
    plan.layout = 'custom';
    // Global routing is neutral. Each zone has its own routing contract.
    plan.routing = 'compact';
    try {
      plan.rule = readLayoutRule(rule);
    } catch (e) {
      plan.issues.push({ level: 'error', code: e.code, path: e.path, message: e.message });
      return plan;
    }
  }
  const issue = (level: CircuitIssue['level'], message: string, code?: string) =>
    plan.issues.push(code ? { level, code, message } : { level, message });
  function fail(message: string) {
    if (plan.rule) plan.issues.push({ level: 'error', code: 'input', path: '$', message });
    else issue('error', message);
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
  if (problem) {
    if (!plan.rule) return fail(problem);
    plan.issues.push({ level: 'error', code: 'support', path: '$.buildSupport', message: problem });
    return plan;
  }
  const supportProps = supportById.get(support).props;
  if (!Number.isSafeInteger(width) || width < 1 || width > 360000)
    return fail('布线宽度须为 1 到 360000 的整数。');
  if (plan.rule) {
    for (const [index, zone] of plan.rule.zones.entries()) {
      if (zone.tracks === '*') continue;
      const j = zone.tracks.findIndex((r) => r >= q.tracks.length);
      if (j >= 0) {
        plan.issues.push({
          level: 'error',
          code: 'track',
          path: '$.zones[' + index + '].tracks[' + j + ']',
          message: '当前工程没有第 ' + (zone.tracks[j] + 1) + ' 轨，请先重新映射',
        });
        return plan;
      }
    }
  }
  plan.sounds = planSounds({ ...q, buildRule: plan.rule }, {
    start, end, mode, range: requestedRange, soundMode, soundScheme,
  });
  const { range, events } = plan.sounds;
  plan.range = range;
  plan.pureVanilla = plan.sounds.soundScheme
    ? plan.sounds.soundScheme === 'vanilla'
    : (requestedRange ?? q.buildRange) === 'vanilla';
  if(!plan.sounds.issues.some(i=>i.level==='error')) applyRelease(q,plan.sounds);
  for(const issue of plan.sounds.issues) plan.issues.push(issue);
  if(plan.issues.some(i=>i.level==='error')) return plan;
  if (plan.spatial) {
    const { issues, ...construction } = spatialConstruction(plan.spatial, plan.sounds.events,
      start, support, q.gameVersion, range, q.tracks.length);
    return { ...plan, ...construction, issues: [...plan.issues, ...issues] };
  }
  const notes = plan.sounds.events.reduce(
    (total, n) => total + 2 + Number(eventUsesHead(n, range)) + Number(baseId(n.slot) === 'sand'),
    0,
  );
  const lanes = plan.rule
    ? scheduleRule(plan, q, events, notes)
    : lanesFor(q, events, start, routing);
  if (!lanes.length) return plan;
  if (!plan.rule && layout === 'snake' && width < 9) {
    plan.layout = 'straight';
    issue('warning', '折返至少需要 9 格宽，已改用直线。');
  }
  const perRow = plan.layout === 'snake' ? rowCapacity(width) : Infinity;
  const right = 2 * perRow + 4;
  if (!plan.rule) plan.latency = schedule(lanes, start, perRow, notes);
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
    extra?: Pick<CircuitBlock, 't' | 'r' | 'i' | 'k' | 'noteId' | 'sound'>,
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
    let segment = 0;
    let x = 0,
      z = lane.z,
      dx = 1,
      now = start - 1 - lane.pad;
    for (const group of lane.groups) {
      while (now < group[0].t) {
        const path = lane.zone?.segments[segment];
        if (x === (path?.to ?? (dx === 1 ? right : 4))) {
          // gap + 4 dust, no tick cost. Keep two columns clear of the bus.
          const gap = path?.gap ?? 4;
          segment++;
          wire(x + dx, z);
          for (let k = 0; k <= gap; k++) wire(x + 2 * dx, z + k);
          z += gap;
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
      for (const [j, hit] of group.entries()) {
        const { noteId, t, r, i, k } = hit, sound = hit;
        const head = eventUsesHead(sound, range);
        tracks.add(r);
        instruments.add(i);
        hits++;
        const side = z + (j ? 1 : -1);
        const base = baseId(sound.slot);
        if (base === 'sand') put(x, 0, side, support);
        put(x, 1, side, base, ['hay_block', 'bone_block'].includes(base) ? { axis: 'y' } : {});
        put(
          x,
          2,
          side,
          'note_block',
          { instrument: head ? 'custom_head' : voices[sound.slot].id, note: String(sound.clicks), powered: 'false' },
          { t, r, i, k, noteId, sound },
        );
        if (head) put(x, 3, side, 'player_head', headProps(plan.gameVersion), { sound });
      }
    }
    plan.lanes.push({
      z: lane.z,
      tracks: [...tracks].sort((a, b) => a - b),
      instruments: [...instruments].sort((a, b) => a - b),
      hits,
    });
  }
  if (plan.rule) {
    const r = plan.rule;
    const sideways = r.facing === 'north' || r.facing === 'south';
    plan.size = { x: sideways ? r.depth : r.width, y: plan.size.y, z: sideways ? r.width : r.depth };
    Object.assign(plan.start, orient(r, plan.start));
    for (const b of plan.blocks) {
      Object.assign(b, orient(r, b));
      if ((b.id === 'stone_button' || b.id === 'repeater') && b.props.facing)
        b.props.facing = rotateFacing(r, b.props.facing);
    }
  }
  finishCircuit(plan);
  if (/^1\.1[45](\.|$)/.test(q.gameVersion))
    issue('warning', '导出的红石粉状态面向 Java 1.16.5 或更新版本。');
  if (Math.max(plan.size.x, plan.size.z) > 48)
    issue('warning', '请保持整条线路在模拟距离内，沿线跟随试听，远处的音符可能听不到。', 'distance');
  return plan;
}
