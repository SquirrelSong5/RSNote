import { supportById, supportError } from './support.ts';
import { voices } from './catalog.js';

import type { CircuitBlock, CircuitPlan, CircuitIssue, CircuitPosition } from './circuit.ts';

type Report = (message: string, b?: Partial<CircuitBlock>) => void;
type Lookup = (b: CircuitPosition, side?: string, dy?: number) => CircuitBlock | undefined;

export const baseId = (i: number) => (i >= 16 ? 'waxed_' : '') + voices[i].block;
const directions: Record<string, [number, number]> = {
  north: [0, -1],
  south: [0, 1],
  west: [-1, 0],
  east: [1, 0],
};
const sides = Object.keys(directions);
const opposite: Record<string, string> = {
  north: 'south',
  south: 'north',
  west: 'east',
  east: 'west',
};
const dust = (b?: CircuitBlock) => b?.id === 'redstone_wire';
const diode = (b?: CircuitBlock) => b?.id === 'repeater';
const button = (b?: CircuitBlock) => b?.id === 'stone_button';
const note = (b?: CircuitBlock) => b?.id === 'note_block';
export const validRouting = (value: string) =>
  ['track', 'compact', 'instrument', 'group'].includes(value);
export { supportBlocks } from './support.ts';

function grid(plan: CircuitPlan, error: Report): Lookup {
  const cells = new Map<number, CircuitBlock>();
  const key = (x: number, y: number, z: number) => (z * plan.size.x + x) * plan.size.y + y;
  for (const b of plan.blocks) {
    const { x, y, z } = b;
    if (
      ![x, y, z].every(Number.isSafeInteger) ||
      x < 0 ||
      x >= plan.size.x ||
      y < 0 ||
      y >= plan.size.y ||
      z < 0 ||
      z >= plan.size.z
    )
      error('方块越界', b);
    const index = key(x, y, z);
    if (cells.has(index)) error('方块重叠', b);
    cells.set(index, b);
  }
  return ({ x, y, z }, side, dy = 0) => {
    if (side) {
      const [dx, dz] = directions[side];
      x += dx;
      z += dz;
    }
    y += dy;
    if (x >= 0 && x < plan.size.x && z >= 0 && z < plan.size.z && y >= 0 && y < plan.size.y)
      return cells.get(key(x, y, z));
  };
}

// Flat Java dust auto-extends a single connection to the opposite side.
function shape(b: CircuitBlock, at: Lookup) {
  const connected = sides.filter((s) => {
    const n = at(b, s);
    return dust(n) || button(n) || (diode(n) && [s, opposite[s]].includes(n.props.facing));
  });
  if (connected.length === 1) connected.push(opposite[connected[0]]);
  return Object.fromEntries(sides.map((s) => [s, connected.includes(s) ? 'side' : 'none']));
}

export function connectWires(plan: CircuitPlan) {
  const at = grid(plan, () => {});
  for (const b of plan.blocks) if (dust(b)) Object.assign(b.props, shape(b, at));
}

type Pulse = { tick: number; entrance: number };
type Channel = { hits: number; tracks: Set<number>; instruments: Set<number> };

export function checkCircuit(plan: CircuitPlan): CircuitIssue[] {
  return inspect(plan, false);
}

// Reuse the sparse grid and the computed dust shapes during construction.
export function finishCircuit(plan: CircuitPlan) {
  plan.issues.push(...inspect(plan, true));
}

// A verifier for this single-plane, single-source grammar. Each dust component
// must have one driver. A ten-tick button pulse traverses these gates unchanged
// in width (all delays <= 4), so both edges can be propagated together.
function inspect(plan: CircuitPlan, connect: boolean): CircuitIssue[] {
  const issues: CircuitIssue[] = [];
  function error(message: string, b: Partial<CircuitBlock> = {}) {
    if (issues.length < 64) {
      const { x, y, z, t } = b;
      issues.push({ level: 'error', message, x, y, z, t });
    }
  }
  // Earlier manifests used stone everywhere and omitted the support field.
  const { support = 'stone', routing = 'compact' } = plan;
  if (!validRouting(routing)) error('未知的分线方式');
  if (plan.layout !== undefined && !['straight', 'snake'].includes(plan.layout))
    error('未知的布线模式');
  const problem = supportError(support, plan.gameVersion);
  if (problem) {
    error(problem);
    return issues;
  }
  const conductor = (b?: CircuitBlock) => b?.id === support;
  const expectedProps = supportById.get(support).props;
  const keys = Object.keys(expectedProps);
  const wrongState = (b: CircuitBlock) =>
    Object.keys(b.props).length !== keys.length ||
    keys.some((k) => b.props[k] !== expectedProps[k]);
  const at = grid(plan, error);
  for (const b of plan.blocks) {
    if (b.y === 2) continue;
    const above = at(b, null, 1);
    if ((b.y === 0 && (!conductor(b) || above?.id !== 'sand')) || (b.y === 1 && !above) || b.y > 2)
      error('支撑层或线路外存在多余方块', b);
    if (conductor(b) && wrongState(b)) error('支撑方块状态错误', b);
  }
  const start = at(plan.start);
  if (!button(start)) error('缺少启动按钮', plan.start);
  const active = plan.blocks.filter((b) => b.y === 2);
  const source = new Map<CircuitBlock, CircuitBlock | Pulse | undefined>(),
    wires = new Set<CircuitBlock>();
  let count = 0;
  for (const b of active) {
    const p = b.props,
      below = at(b, null, -1);
    if (!note(b) && !conductor(below)) error('缺少实体支撑或支撑材质不符', b);
    if (button(b)) {
      if (b !== start || p.face !== 'floor' || p.powered !== 'false')
        error('启动按钮位置或初始状态错误', b);
    } else if (diode(b)) {
      if (
        !sides.includes(p.facing) ||
        !/^[1-4]$/.test(p.delay) ||
        p.powered !== 'false' ||
        p.locked !== 'false'
      ) {
        error('中继器状态错误', b);
        continue;
      }
      const input = at(b, p.facing),
        output = at(b, opposite[p.facing]);
      if (!conductor(input) && !dust(input)) error('中继器输入断开', b);
      if (!conductor(output) && !dust(output)) error('中继器输出断开', b);
      source.set(b, input);
      for (const s of sides) {
        const n = at(b, s);
        if (diode(n) && n.props.facing === s) error('相邻中继器可能锁定或干扰线路', b);
      }
    } else if (conductor(b) || note(b)) {
      if (conductor(b) && wrongState(b)) error('导电方块状态错误', b);
      const drivers: CircuitBlock[] = [];
      for (const s of sides) {
        const n = at(b, s);
        if (note(b) ? conductor(n) : diode(n) && n.props.facing === s) drivers.push(n);
        if (button(n) || (note(b) && (dust(n) || (diode(n) && n.props.facing === s))))
          error('存在额外的直接供电路径', b);
      }
      if (drivers.length !== 1) error(drivers.length ? '多个信号串接' : '缺少驱动方块', b);
      source.set(b, drivers[0]);
      if (note(b)) {
        count++;
        if (at(b, null, 1)) error('音符盒上方受阻', b);
        if (!voices[b.i] || below?.id !== baseId(b.i) || p.instrument !== voices[b.i]?.id)
          error('音色与底座不匹配', b);
        if (['hay_block', 'bone_block'].includes(below?.id) && below.props.axis !== 'y')
          error('音色底座方向错误', b);
        if (below?.id === 'sand' && !conductor(at(b, null, -2))) error('沙子缺少支撑', b);
        if (
          !Number.isInteger(b.k) ||
          b.k < 0 ||
          b.k > 24 ||
          p.note !== String(b.k) ||
          p.powered !== 'false'
        )
          error('调音或音符盒初始状态错误', b);
      }
    } else if (dust(b)) {
      const expected = shape(b, at);
      if (connect) Object.assign(p, expected);
      if (p.power !== '0' || sides.some((s) => p[s] !== expected[s]))
        error('红石粉连接形状或初始强度错误', b);
      wires.add(b);
    } else error('线路层含不支持的方块', b);
  }
  if (count !== plan.hits || !count) error('音符盒数量与触发数不符');

  for (const first of wires) {
    const component = [first],
      inputs: [CircuitBlock, CircuitBlock][] = [];
    wires.delete(first);
    for (const b of component)
      for (const s of sides) {
        const n = at(b, s);
        if (wires.delete(n)) component.push(n);
        if (button(n) || conductor(n) || (diode(n) && n.props.facing === s)) inputs.push([b, n]);
      }
    if (inputs.length !== 1) {
      error(inputs.length ? '红石粉串线，存在多个电源' : '红石粉断线', first);
      continue;
    }
    const [[entry, driver]] = inputs;
    const queue: [CircuitBlock, number][] = [[entry, 15]];
    source.set(entry, driver);
    for (const [b, power] of queue) {
      if (power <= 0) error('红石粉信号衰减至零', b);
      for (const s of sides) {
        const n = at(b, s);
        if (dust(n) && !source.has(n)) {
          source.set(n, b);
          queue.push([n, power - 1]);
        }
      }
    }
  }

  // Replace each upstream link with its pulse once resolved. A missing link
  // also marks an in-progress path, so cycles never recurse or grow forever.
  const channels = new Map<number, Channel>();
  source.set(start, { tick: 0, entrance: -1 });
  const path: CircuitBlock[] = [];
  let last = -1;
  for (const b of active) {
    let current = b;
    let pulse: Pulse | undefined;
    path.length = 0;
    while (current) {
      const next = source.get(current);
      if (!next) break;
      if (!('x' in next)) {
        pulse = next;
        break;
      }
      path.push(current);
      source.set(current, undefined);
      current = next;
    }
    if (!pulse) {
      error('信号无法从按钮到达或存在反馈环', b);
      continue;
    }
    while (path.length) {
      const n = path.pop();
      if (diode(n))
        pulse = {
          tick: pulse.tick + Number(n.props.delay),
          entrance: n.x === 1 ? n.z : pulse.entrance,
        };
      source.set(n, pulse);
    }
    const { tick, entrance } = pulse;
    if (note(b)) {
      if (tick !== plan.latency + b.t - plan.origin)
        error('触发错拍，实际为第 ' + (tick - plan.latency + plan.origin) + ' 刻', b);
      let channel = channels.get(entrance);
      if (!channel) {
        channel = { hits: 0, tracks: new Set(), instruments: new Set() };
        channels.set(entrance, channel);
      }
      channel.hits++;
      channel.tracks.add(b.r);
      channel.instruments.add(b.i);
      if (
        entrance < 0 ||
        (routing === 'track' && channel.tracks.size > 1) ||
        (routing === 'instrument' && channel.instruments.size > 1)
      )
        error('线路入口或分线方式与触发不符', b);
    }
    last = Math.max(last, tick);
  }
  // Old compact manifests did not record lanes.
  if (plan.lanes !== undefined && !Array.isArray(plan.lanes)) error('分线记录格式错误');
  else if (plan.lanes?.length) {
    const matches = (values: number[], actual: Set<number>) =>
      Array.isArray(values) &&
      values.length === actual.size &&
      values.every((v) => actual.delete(v));
    for (const lane of plan.lanes) {
      const channel = channels.get(lane?.z);
      if (
        !channel ||
        channel.hits !== lane.hits ||
        !matches(lane.tracks, channel.tracks) ||
        !matches(lane.instruments, channel.instruments)
      )
        error('分线记录与实际线路不符', { z: lane?.z });
      channels.delete(lane?.z);
    }
    if (channels.size) error('缺少分线记录');
  } else if (routing !== 'compact') error('缺少分线记录');
  if (last + 10 !== plan.reset) error('复位时间与实际线路不符');
  return issues;
}
