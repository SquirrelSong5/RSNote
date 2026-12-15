import type { CircuitBlock, CircuitIssue, CircuitPlan, CircuitPosition as Point } from './circuit.ts';
import { voices } from './catalog.js';
import { eventUsesHead, soundEventConflicts, validCircuitScheme, validCircuitSound } from './circuit-sound.ts';
import { headProps } from './head-skin.ts';
import { supportById, supportError } from './support.ts';
import { rangeError, type SoundEvent, type SoundRange } from './sound-plan.ts';
import { LayoutError } from './layout-rule.ts';
import releases from './releases.json' with { type: 'json' };

export const spatialKinds = {
  start: '启动按钮',
  delay: '中继与分支',
  rise: '上行阶梯',
  fall: '下行阶梯',
  note: '音符端',
  custom: '自制模块',
} as const;
const directions = ['east', 'south', 'west', 'north'] as const;
export type SpatialDirection = (typeof directions)[number];
export type SpatialModule = Point & {
  id: string;
  kind: keyof typeof spatialKinds;
  rotation: number;
  delay?: number;
  track?: number;
  piece?: SpatialPiece;
};
export type SpatialPiece = {
  name: string;
  blocks: CircuitBlock[];
  input: Point;
  output: Point;
  direction: SpatialDirection;
  delay: number;
  gameVersion?: string;
  dataVersion?: number;
};
export type SpatialLink = { from: string; port: SpatialDirection; to: string };
export type SpatialLayout = {
  version: 1;
  unit: 'redstone-tick';
  modules: SpatialModule[];
  links: SpatialLink[];
};
const key = ({ x, y, z }: Point) => [x, y, z].join(',');
const at = (x: number, y: number, z: number): Point => ({ x, y, z });
const add = (a: Point, b: Point) => at(a.x + b.x, a.y + b.y, a.z + b.z);
const steps = [at(1, 0, 0), at(0, 0, 1), at(-1, 0, 0), at(0, 0, -1)];
const one = at(0, 1, 0);
const under = at(0, -1, 0);
const around = [...steps, one, under];
const rotate = (p: Point, n: number): Point => {
  const [x, z] = [[p.x, p.z], [-p.z, p.x], [-p.x, -p.z], [p.z, -p.x]][n];
  return at(x, p.y, z);
};
const turn = (direction: SpatialDirection, n: number) =>
  directions[(directions.indexOf(direction) + n) % 4];
const world = (m: SpatialModule, p: Point) => add(m, rotate(p, m.rotation));
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('布局或模块数据格式无效。');
  return value as Record<string, unknown>;
}
function int(value: unknown, min: number, max: number, label: string) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    throw Error(label + '须为 ' + min + ' 至 ' + max + ' 的整数。');
  return value;
}
function point(value: unknown, size = 512) {
  const p = object(value);
  return at(int(p.x, -size, size, '横向坐标'), int(p.y, -size, size, '层高'), int(p.z, -size, size, '纵向坐标'));
}
function id(value: unknown) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(value))
    throw Error('模块标识无效。');
  return value;
}
function direction(value: unknown): SpatialDirection {
  if (!directions.includes(value as SpatialDirection)) throw Error('端口方向无效。');
  return value as SpatialDirection;
}
function tagsMatch(a: Record<string, string>, b: Record<string, string>) {
  return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => a[k] === b[k]);
}
const diode = (facing: SpatialDirection, delay: number) =>
  ({ facing, delay: String(delay), locked: 'false', powered: 'false' });
const wire = () => ({ north: 'none', east: 'none', south: 'none', west: 'none', power: '0' });
export function readSpatialPiece(value: unknown): SpatialPiece {
  const p = object(value);
  if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 60 ||
      !Array.isArray(p.blocks) || !p.blocks.length || p.blocks.length > 512)
    throw Error('自制模块需要名称和 1–512 个方块。');
  const blocks = p.blocks.map(value => {
    const b = object(value);
    if (typeof b.id !== 'string' || b.nbt !== undefined || b.sound !== undefined)
      throw Error('模块只接受纯方块数据。');
    const props = object(b.props ?? {}) as Record<string, string>;
    const support = supportById.get(b.id);
    const expected = support?.props;
    let valid = expected && tagsMatch(props, expected.facing && directions.includes(props.facing as SpatialDirection) ?
      { ...expected, facing: props.facing } : expected);
    if (b.id === 'repeater') valid = tagsMatch(props, diode(direction(props.facing), int(Number(props.delay), 1, 4, '中继延迟')));
    if (b.id === 'redstone_wire') valid = props.power === '0' && Object.keys(props).length === 5 &&
      directions.every(side => ['none', 'side', 'up'].includes(props[side]));
    if (!valid) throw Error('模块含有未支持的方块或状态。');
    return { ...point(b, 48), id: b.id, props: { ...props } };
  });
  const input = point(p.input, 48), output = point(p.output, 48);
  const cells = new Map(blocks.map(b => [key(b), b]));
  const repeater = cells.get(key(input)), dust = cells.get(key(output));
  const side = direction(p.direction);
  if (cells.size !== blocks.length || repeater?.id !== 'repeater' || repeater.props.facing !== 'west' ||
      dust?.id !== 'redstone_wire')
    throw Error('自制模块须以朝东中继器输入，以红石粉输出，且方块不能重叠。');
  if (cells.has(key(add(input, steps[2]))) || cells.has(key(add(output, steps[directions.indexOf(side)]))))
    throw Error('模块端口外侧需要留出相邻方块的位置。');
  if (blocks.some(b => (b.id === 'repeater' || b.id === 'redstone_wire') &&
      !supportById.has(cells.get(key(add(b, under)))?.id)))
    throw Error('模块的中继器和红石粉下方需要实体支撑方块。');
  if (p.gameVersion !== undefined && (typeof p.gameVersion !== 'string' || !/^\d+\.\d+(\.\d+)?$/.test(p.gameVersion)))
    throw Error('模块目标 Java 版本无效。');
  return { name: p.name.trim(), blocks, input, output, direction: side,
    delay: int(p.delay, 1, 128, '模块延迟'), gameVersion: p.gameVersion as string | undefined,
    dataVersion: p.dataVersion === undefined ? undefined : int(p.dataVersion, 1, 10000000, '来源数据版本') };
}
export function readSpatialLayout(value: unknown): SpatialLayout {
  function readAt<T>(path: string, read: () => T): T {
    try { return read(); } catch (error) {
      throw new LayoutError('spatial-input', path, error.message);
    }
  }
  const p = readAt('$', () => object(value));
  if (p.version !== 1) throw new LayoutError('spatial-version', '$.version', '请使用第 1 版立体布局。');
  if (p.unit !== 'redstone-tick') throw new LayoutError('spatial-unit', '$.unit', '布局时间单位须为红石刻。');
  if (!Array.isArray(p.modules) || p.modules.length > 2048 ||
      !Array.isArray(p.links) || p.links.length > 6144)
    throw new LayoutError('spatial-input', '$', '布局最多 2048 个模块和 6144 条连接。');
  const modules: SpatialModule[] = p.modules.map((value, index) => readAt('$.modules[' + index + ']', () => {
    const m = object(value);
    if (typeof m.kind !== 'string' || !Object.hasOwn(spatialKinds, m.kind)) throw Error('未知模块类型。');
    return { ...point(m), id: id(m.id), kind: m.kind as SpatialModule['kind'],
      rotation: int(m.rotation, 0, 3, '旋转'), ...(m.kind !== 'start' && m.kind !== 'custom'
        ? { delay: int(m.delay ?? 1, 1, 4, '中继延迟') } : {}),
      ...(m.kind === 'note' && m.track !== undefined ? { track: int(m.track, 0, 4095, '音轨') } : {}),
      ...(m.kind === 'custom' ? { piece: readSpatialPiece(m.piece) } : {}) };
  }));
  if (new Set(modules.map(m => m.id)).size !== modules.length)
    throw new LayoutError('spatial-input', '$.modules', '模块标识重复。');
  if (modules.reduce((total, m) => total + (m.piece?.blocks.length ?? 8), 0) > 40000)
    throw new LayoutError('spatial-bounds', '$.modules', '布局超过 40000 个方块。');
  const links = p.links.map((value, index) => readAt('$.links[' + index + ']', () => {
    const l = object(value);
    return { from: id(l.from), port: direction(l.port), to: id(l.to) };
  }));
  return { version: 1, unit: 'redstone-tick', modules, links };
}

export const emptySpatialLayout = (): SpatialLayout =>
  ({ version: 1, unit: 'redstone-tick', modules: [], links: [] });

export function spatialPorts(m: SpatialModule) {
  const { kind } = m;
  const output = kind === 'custom' ? m.piece.output : at(
    kind === 'rise' || kind === 'fall' ? 2 : 1,
    kind === 'rise' ? 1 : kind === 'fall' ? -1 : 0, 0);
  const names = kind === 'note' ? [] : kind === 'custom' ? [m.piece.direction]
    : [directions[0], directions[1], directions[3]];
  const input = world(m, m.piece?.input ?? at(0, 0, 0));
  return {
    input: kind === 'start' ? undefined : { position: input, from: world(m, add(m.piece?.input ?? at(0, 0, 0), steps[2])) },
    outputs: names.map(name => ({ name, position: world(m, output),
      target: world(m, add(output, steps[directions.indexOf(name)])),
      facing: turn(name, m.rotation) })),
  };
}

export function exampleSpatialLayout(): SpatialLayout {
  return {
    version: 1, unit: 'redstone-tick',
    modules: [
      { id: 'start', kind: 'start', ...at(0, 2, 0), rotation: 0 },
      { id: 'lower', kind: 'note', ...at(1, 2, -1), rotation: 3, delay: 2 },
      { id: 'rise', kind: 'rise', ...at(2, 2, 0), rotation: 0, delay: 1 },
      { id: 'upper', kind: 'note', ...at(5, 3, 0), rotation: 0, delay: 1 },
      { id: 'turn', kind: 'delay', ...at(4, 3, 1), rotation: 1, delay: 2 },
      { id: 'later', kind: 'note', ...at(4, 3, 3), rotation: 1, delay: 1 },
    ],
    links: [
      { from: 'start', port: 'north', to: 'lower' }, { from: 'start', port: 'east', to: 'rise' },
      { from: 'rise', port: 'east', to: 'upper' }, { from: 'rise', port: 'south', to: 'turn' },
      { from: 'turn', port: 'east', to: 'later' },
    ],
  };
}

const base = (i: number) => (i >= 16 ? 'waxed_' : '') + voices[i].block;
type Cell = { b: CircuitBlock; owner: string; signal: boolean };
type Arrival = { module: SpatialModule; tick: number };
export function composeSpatialLayout(
  value: SpatialLayout, support = 'stone', gameVersion?: string, range: SoundRange = 'vanilla',
  sounds?: Map<string, SoundEvent>,
) {
  const layout = readSpatialLayout(value);
  const issues: CircuitIssue[] = [];
  const issueCount = { error: 0, warning: 0, info: 0 };
  const report = (code: string, message: string, p?: Point,
    level: CircuitIssue['level'] = 'error', path?: string) => {
    if (issueCount[level]++ < 64)
      issues.push({ ...p && at(p.x, p.y, p.z), code: 'spatial-' + code, message, level, path });
  };
  const cells = new Map<string, Cell>();
  const blocks: CircuitBlock[] = [];
  const owners: string[] = [];
  const clearance = new Map<string, Point>();
  const contacts = new Set<string>();
  const activePair = (a: Point, b: Point) => [key(a), key(b)].sort().join('|');
  const flat = (a: CircuitBlock, b: CircuitBlock, side: SpatialDirection) => {
    if (a.id === 'redstone_wire') a.props[side] = 'side';
    if (b.id === 'redstone_wire') b.props[turn(side, 2)] = 'side';
  };
  const modules = new Map(layout.modules.map(m => [m.id, m]));
  const ports = new Map(layout.modules.map(m => [m.id, spatialPorts(m)]));
  const starts = layout.modules.filter(m => m.kind === 'start');
  const start = starts[0] ?? at(0, 0, 0);
  if (starts.length !== 1) report('source', '布局需要一个启动按钮。', undefined, 'error', '$.modules');
  const material = supportById.get(support);
  if (!material) throw Error('支撑材质无效。');

  for (const [index, m] of layout.modules.entries()) {
    const path = '$.modules[' + index + ']';
    function put(p: Point, id: string, props: Record<string, string>, signal = false, sound?: SoundEvent) {
      const position = world(m, p);
      const { x, y, z } = position;
      const b = { ...position, id, props: { ...props }, ...sound && (id === 'note_block' ?
        { t: sound.t, r: sound.r, i: sound.i, k: sound.k, noteId: sound.noteId, sound } : { sound }) };
      if (Math.max(Math.abs(x), Math.abs(z)) > 576 || y < -64 || y > 319)
        report('bounds', '模块超出可施工空间。', b, 'error', path);
      if (cells.has(key(b))) report('occupied', '模块方块重叠。', b, 'error', path);
      else cells.set(key(b), { b, owner: m.id, signal });
      blocks.push(b);
      owners.push(m.id);
      return b;
    }
    const solid = (p: Point, signal = false) => put(p, support, material.props, signal);
    const part = (p: Point, id: string, props: Record<string, string>) => {
      solid(add(p, under));
      return put(p, id, props, true);
    };
    const air = (p: Point) => {
      const pos = world(m, p);
      clearance.set(key(pos), pos);
    };
    const first = at(0, 0, 0);
    const mid = at(1, 0, 0);
    if (m.kind === 'custom') {
      const piece = m.piece;
      for (const b of piece.blocks) {
        const props = { ...b.props };
        if (props.facing) props.facing = turn(direction(props.facing), m.rotation);
        if (b.id === 'redstone_wire')
          for (const dir of directions) props[turn(dir, m.rotation)] = b.props[dir];
        if (supportById.has(b.id) && gameVersion && supportError(b.id, gameVersion))
          report('target', '自制模块的方块与目标版本不兼容。', m, 'error', path);
        // Solid cells in imported pieces can carry power too.
        put(b, b.id, props, true);
      }
      if (piece.gameVersion && gameVersion && gameVersion !== piece.gameVersion)
        report('target', '自制模块限定 Java ' + piece.gameVersion + '。', m, 'error', path);
      report('unverified', '自制模块「' + piece.name + '」的内部供电与延迟未经游戏验证。', m, 'warning', path);
      continue;
    }
    const gate = m.kind === 'start'
      ? part(first, 'stone_button', { face: 'floor', facing: turn('south', m.rotation), powered: 'false' })
      : part(first, 'repeater', diode(turn('west', m.rotation), m.delay));
    if (m.kind === 'note') {
      solid(mid, true);
      const p = at(1, 0, 1), sound = sounds?.get(m.id);
      const head = sound && eventUsesHead(sound, range);
      const slot = sound?.slot ?? 0, instrument = base(slot), basePos = add(p, under);
      if (!sounds || sound) {
        if (instrument === 'sand') solid(add(basePos, under));
        put(basePos, instrument, ['hay_block', 'bone_block'].includes(instrument) ? { axis: 'y' } : {});
        put(p, 'note_block', { instrument: head ? 'custom_head' : voices[slot].id,
          note: String(sound?.clicks ?? 0), powered: 'false' }, true, sound);
        if (head) put(add(p, one), 'player_head', headProps(gameVersion), false, sound);
        else air(add(p, one));
      }
      continue;
    }
    const dust = part(mid, 'redstone_wire', wire());
    const forward = turn('east', m.rotation);
    flat(gate, dust, forward);
    if (m.kind === 'rise' || m.kind === 'fall') {
      const up = m.kind === 'rise';
      const shifted = part(at(2, up ? 1 : -1, 0), 'redstone_wire', wire());
      dust.props[forward] = up ? 'up' : 'side';
      shifted.props[turn(forward, 2)] = up ? 'side' : 'up';
      air(up ? at(1, 1, 0) : at(2, 0, 0));
    }
  }

  const children = new Map<string, string[]>();
  const occupiedPorts = new Set<string>();
  const incoming = new Set<string>();
  for (const [index, link] of layout.links.entries()) {
    const path = '$.links[' + index + ']';
    const m = modules.get(link.from), n = modules.get(link.to);
    const out = ports.get(link.from)?.outputs.find(p => p.name === link.port);
    const input = ports.get(link.to)?.input;
    if (!m || !n || !out || !input || m === n) {
      report('port', '连接需要接到另一模块的有效输入。', m ?? n, 'error', path);
      continue;
    }
    if (key(out.target) !== key(input.position) || key(out.position) !== key(input.from)) {
      report('port', '输出与输入需要相邻、同高并面对彼此。', input.position, 'error', path);
      continue;
    }
    const portKey = m.id + ':' + link.port;
    if (occupiedPorts.has(portKey) || incoming.has(n.id)) {
      report('port', '端口已连接。', input.position, 'error', path);
      continue;
    }
    occupiedPorts.add(portKey);
    incoming.add(n.id);
    const list = children.get(m.id) ?? [];
    list.push(n.id);
    children.set(m.id, list);
    contacts.add(activePair(out.position, input.position));
    const a = cells.get(key(out.position)), b = cells.get(key(input.position));
    if (a?.owner === m.id && b?.owner === n.id) flat(a.b, b.b, out.facing);
  }

  for (const p of clearance.values())
    if (cells.has(key(p))) report('clearance', '阶梯或音符盒的上方需要留空。', p);
  for (const { b, owner, signal } of cells.values()) {
    if (!signal) continue;
    for (const offset of around) {
      const adjacent = cells.get(key(add(b, offset)));
      if (!adjacent?.signal || owner === adjacent.owner || key(b) >= key(adjacent.b) ||
          contacts.has(activePair(b, adjacent.b))) continue;
      report('interference', '未连接的模块信号方块相邻，可能产生串线或锁定。', b);
    }
    if (b.id !== 'redstone_wire') continue;
    // Nearby dust on another layer may auto-connect even without a declared port.
    for (const side of steps) for (const dy of [one, under]) {
      const nearby = cells.get(key(add(add(b, side), dy)));
      if (nearby?.b.id === b.id && nearby.owner !== owner && key(b) < key(nearby.b))
        report('interference', '相邻层的红石粉可能自动接通。', b);
    }
  }
  const arrivals: Arrival[] = [], visited = new Set<string>();
  const traverse = (source: SpatialModule, propagate: boolean) => {
    const queue = [{ module: source, tick: 0 }];
    for (let i = 0; i < queue.length; i++) {
      const { module, tick } = queue[i];
      if (visited.has(module.id)) continue;
      visited.add(module.id);
      if (propagate && module.kind === 'note') arrivals.push({ module, tick });
      for (const id of children.get(module.id) ?? []) {
        const next = modules.get(id);
        queue.push({ module: next, tick: tick + (next.piece?.delay ?? next.delay ?? 0) });
      }
    }
  };
  if (starts.length) traverse(starts[0], true);
  const disconnected = layout.modules.filter(m => !visited.has(m.id));
  const modulePath = new Map(layout.modules.map((m, i) => [m.id, '$.modules[' + i + ']']));
  for (const m of disconnected.filter(m => !incoming.has(m.id))) {
    report('disconnected', '模块未接到启动按钮。', m, 'error', modulePath.get(m.id));
    traverse(m, false);
  }
  for (const m of disconnected) {
    if (visited.has(m.id)) continue;
    report('cycle', '线路存在循环连接。', m, 'error', modulePath.get(m.id));
    traverse(m, false);
  }
  return { blocks, owners, issues, start: at(start.x, start.y, start.z), arrivals };
}

export function spatialConstruction(
  layout: SpatialLayout, sounds: SoundEvent[], origin: number, support: string,
  gameVersion?: string, range: SoundRange = 'vanilla', trackCount = Infinity,
) {
  const geometry = composeSpatialLayout(layout, support, gameVersion, range);
  const latency = geometry.arrivals.reduce((best, entry) => Math.min(best, entry.tick), Infinity);
  const slots = new Map<number, Arrival[]>();
  const assignments = new Map<string, SoundEvent>();
  const issues = [...geometry.issues];
  let errorCount = issues.filter(i => i.level === 'error').length;
  const addIssue = (code: string, message: string, event?: SoundEvent, path?: string) => {
    if (errorCount++ < 64) issues.push({ code: 'spatial-' + code, level: 'error', message, path,
      ...event && { t: event.t, r: event.r, noteId: event.noteId } });
  };
  for (const { module, tick } of geometry.arrivals) {
    const t = tick - latency + origin;
    if (module.track >= trackCount) addIssue('track', '音符端绑定了工程中不存在的音轨。', undefined,
      '$.modules[' + layout.modules.findIndex(m => m.id === module.id) + '].track');
    const list = slots.get(t) ?? [];
    list.push({ module, tick });
    slots.set(t, list);
  }
  // Reserve explicit track bindings first, then distribute unbound slots at the same tick.
  for (const s of sounds) {
    const list = slots.get(s.t) ?? [];
    const entry = list.find(a => a.module.track === s.r && !assignments.has(a.module.id)) ??
      list.find(a => a.module.track === undefined && !assignments.has(a.module.id));
    if (entry) assignments.set(entry.module.id, s);
    else addIssue('timing', '第 ' + (s.r + 1) + ' 轨第 ' + s.t + ' 刻缺少可用的音符端。', s);
  }
  const result = composeSpatialLayout(layout, support, gameVersion, range, assignments);
  // Retain signed work coordinates in the layout snapshot. Exporters get a compact positive origin.
  const min = at(Infinity, Infinity, Infinity);
  for (const b of result.blocks) {
    min.x = Math.min(min.x, b.x);
    min.y = Math.min(min.y, b.y);
    min.z = Math.min(min.z, b.z);
  }
  const shift = at(-min.x, -min.y, -min.z);
  const size = at(0, 0, 0), materials: Record<string, number> = {};
  const blocks = result.blocks.map(b => {
    const p = add(b, shift);
    size.x = Math.max(size.x, p.x + 1);
    size.y = Math.max(size.y, p.y + 1);
    size.z = Math.max(size.z, p.z + 1);
    materials[b.id] = (materials[b.id] ?? 0) + 1;
    return { ...b, ...p };
  });
  const ticks = sounds.reduce((n, s) => Math.max(n, s.t - origin + 1), 0);
  const reset = geometry.arrivals.reduce((n, a) => Math.max(n, a.tick), 0) + 10;
  const target = rangeError(sounds.some((s) => eventUsesHead(s, range)) ? 'heads' : range, gameVersion);
  if (target) addIssue('target', target);
  if (releases.indexOf(gameVersion) > releases.indexOf('26.1') &&
      sounds.some(s => s.slot >= 16 && !eventUsesHead(s, range)))
    addIssue('target', '铜号音色需要兼容的 Java 版本。');
  for (const issue of result.issues) if (issue.level === 'error' && !issues.some(i =>
    i.code === issue.code && i.x === issue.x && i.y === issue.y && i.z === issue.z)) issues.push(issue);
  return {
    blocks, size, materials, issues: issues.map(i => i.x === undefined || !blocks.length ? i : { ...i, ...add(i as Point, shift) }),
    hits: assignments.size, ticks,
    start: blocks.length ? add(result.start, shift) : result.start,
    latency: Number.isFinite(latency) ? latency : 0, reset,
    lanes: blocks.filter(b => b.id === 'note_block').map(b =>
      ({ z: b.z, tracks: [b.r], instruments: [b.i], hits: 1 })),
  };
}

export function checkSpatialCircuit(plan: CircuitPlan): CircuitIssue[] {
  const fail = (message: string): CircuitIssue[] => [{ level: 'error', code: 'spatial-manifest', message }];
  try {
    if (!plan.sounds || !Array.isArray(plan.sounds.events) || plan.sounds.range !== plan.range ||
        !Number.isSafeInteger(plan.origin) || plan.origin < 0 || !plan.sounds.events.length)
      return fail('立体蓝图缺少有效的乐谱触发清单。');
    const problem = supportError(plan.support, plan.gameVersion);
    if (problem) return fail(problem);
    if (!validCircuitScheme(plan)) return fail('声音方案与线路不一致。');
    const ids = new Set<string>();
    for (const s of plan.sounds.events) {
      if (!s || !Number.isSafeInteger(s.t) || s.t < plan.origin || s.t > 360000 ||
          !Number.isSafeInteger(s.r) || s.r < 0 || !voices[s.i] || !voices[s.slot] ||
          typeof s.noteId !== 'string' || !Number.isInteger(s.k) || !Number.isInteger(s.clicks) ||
          s.clicks < 0 || s.clicks > 24 || ids.has(s.noteId + '@' + s.t))
        return fail('立体蓝图的音符时刻、身份或调音无效。');
      ids.add(s.noteId + '@' + s.t);
      if (!validCircuitSound(plan, s)) return fail('立体蓝图的发声事件、底座或调音与乐谱不符。');
    }
    const conflict = soundEventConflicts(plan);
    if (conflict) return fail(conflict.message);
    const expected = spatialConstruction(plan.spatial, plan.sounds.events, plan.origin, plan.support,
      plan.gameVersion, plan.range);
    const errors = expected.issues.filter(i => i.level === 'error');
    if (errors.length) return errors;
    if (key(expected.size) !== key(plan.size) || key(expected.start) !== key(plan.start) ||
        expected.hits !== plan.hits || expected.ticks !== plan.ticks ||
        expected.latency !== plan.latency || expected.reset !== plan.reset ||
        expected.blocks.length !== plan.blocks.length || !Array.isArray(plan.lanes) ||
        expected.lanes.length !== plan.lanes.length || expected.lanes.some((lane, i) => {
          const actual = plan.lanes[i];
          return lane.z !== actual?.z || lane.hits !== actual.hits ||
            lane.tracks.join() !== actual.tracks?.join() || lane.instruments.join() !== actual.instruments?.join();
        }))
      return fail('立体蓝图的范围、启动点、触发或时序与布局不符。');
    const cells = new Map(plan.blocks.map(b => [key(b), b]));
    for (const b of expected.blocks) {
      const actual = cells.get(key(b));
      if (!actual || actual.id !== b.id || !tagsMatch(actual.props, b.props) ||
          actual.noteId !== b.noteId || actual.t !== b.t || actual.r !== b.r ||
          actual.k !== b.k || actual.i !== b.i ||
          JSON.stringify(actual.sound) !== JSON.stringify(b.sound))
        return fail('立体蓝图的实体方块或音符与布局不符。');
    }
    return [];
  } catch {
    return fail('立体蓝图包含无效模块、连接或实体数据。');
  }
}
