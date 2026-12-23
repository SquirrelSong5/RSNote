import { headProps } from './head-skin.ts';
import { rangeError, soundModes, soundRanges, type SoundEvent } from './sound-plan.ts';
import releases from './releases.json' with { type: 'json' };
import { localX, localZ, orient, rotateFacing, readLayoutRule } from './layout-rule.ts';
import { supportById, supportError } from './support.ts';
import { voices } from './catalog.js';
import { eventUsesHead, recordingIdentity, soundEventConflicts, validCircuitScheme, validCircuitSound } from './circuit-sound.ts';
import { checkSpatialCircuit } from './spatial-layout.ts';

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

// Verify the declared path against real cells, including imported manifests.
// Stop as soon as a required cell is missing so sparse plans stay inexpensive.
function inspectRule(plan: CircuitPlan, at: Lookup, issues: CircuitIssue[]) {
  const r = plan.rule;
  const add = (code: string, path: string, message: string, b?: CircuitPosition) => {
    if (issues.length < 64)
      issues.push({
        level: 'error',
        code,
        path,
        message,
        ...(b ? { x: b.x, y: b.y, z: b.z } : {}),
      });
  };
  const release = releases.indexOf(plan.gameVersion);
  if (release < 0) add('unverified', '$.gameVersion', '无法验证目标 Java 正式版');
  else if (release > releases.indexOf('1.16.5'))
    add('target', '$.gameVersion', '需要 Java 1.16.5 或更新正式版');
  else if (release > releases.indexOf('26.1') && plan.blocks.some((b) => note(b) && (b.sound?.slot??b.i) >= 16))
    add('target', '$.gameVersion', '铜号音色需要 Java 26.1 或更新版本');
  const sideways = r.facing === 'north' || r.facing === 'south';
  if (
    plan.size.x !== (sideways ? r.depth : r.width) ||
    plan.size.z !== (sideways ? r.width : r.depth) ||
    plan.size.y !== (plan.blocks.some((b) => b.id === 'player_head') ? 4 : 3)
  )
    add('bounds', '$.size', '施工范围与布局不符');
  const cell = (x: number, z: number) => ({ ...orient(r, { x, z }), y: 2 });
  const remaining = new Set<CircuitBlock>();
  const starts: number[] = [];
  const bindings = new Set<string>();
  for (const b of plan.blocks) {
    const x = localX(plan, b),
      z = localZ(plan, b);
    const j = r.reserved.findIndex(
      (a) => x >= a.x && z >= a.z && x < a.x + a.width && z < a.z + a.depth,
    );
    if (j >= 0) add('reserved', '$.reserved[' + j + ']', '方块占用预留空间', b);
    if (note(b)) {
      const key = b.noteId + '@' + b.t;
      if (!Number.isSafeInteger(b.t) || b.t < plan.origin || b.t > 360000 || bindings.has(key))
        add('binding', '$.blocks', '音符与绝对红石刻绑定重复或无效', b);
      bindings.add(key);
    }
    if (b.y !== 2 || note(b)) continue;
    remaining.add(b);
    if (x === 1 && diode(b)) starts.push(z);
  }
  if (!starts.length || starts.length > r.depth / 4)
    return add('path', '$.zones', '分线入口数无效');
  const bus = Math.max(...starts);
  if (plan.latency !== 1 + Math.floor((bus - 1) / 12))
    add('timing', '$.latency', '启动延迟与实际总线不符');
  if (plan.routing !== 'compact') add('routing', '$.routing', '自定义分区未使用中性全局分线值');
  if (bus >= r.depth) return add('bounds', '$.zones', '总线越界');
  function take(x: number, z: number, id: string, facing?: string) {
    const p = cell(x, z),
      b = at(p);
    if (
      !b ||
      b.id !== id ||
      !remaining.delete(b) ||
      (facing && b.props.facing !== rotateFacing(r, facing))
    ) {
      add('path', '$.zones', '实际线路与声明路径不符', p);
      return false;
    }
    return true;
  }
  for (let z = 0; z <= bus; z++) {
    const boost = z > 1 && z % 12 === 1;
    if (boost && at(cell(0, z))?.props.delay !== '1')
      add('timing', '$.blocks', '总线中继器须为一刻', cell(0, z));
    if (
      !take(
        0,
        z,
        z === 0 ? 'stone_button' : boost ? 'repeater' : 'redstone_wire',
        boost ? 'north' : undefined,
      )
    )
      return;
  }
  const next = r.zones.map((a) => a.z);
  for (let z of starts.sort((a, b) => a - b)) {
    const i = r.zones.findLastIndex((a) => a.z <= z);
    if (i < 0 || next[i] !== z) return add('path', '$.zones', '分线入口与分区不符', cell(1, z));
    const { segments } = r.zones[i];
    next[i] += segments.reduce((n, s) => n + (s.gap ?? 4), 0);
    let x = 0,
      dx = 1,
      j = 0;
    while (true) {
      if (
        !take(x + dx, z, 'repeater', dx === 1 ? 'west' : 'east') ||
        !take(x + 2 * dx, z, plan.support)
      )
        return;
      x += 2 * dx;
      const after = at(cell(x + dx, z));
      if (!after) break;
      if (x !== segments[j].to) continue;
      if (j === segments.length - 1) return add('path', '$.zones', '分线超出路径', after);
      const gap = segments[j++].gap ?? 4;
      if (!take(x + dx, z, 'redstone_wire')) return;
      for (let k = 0; k <= gap; k++) if (!take(x + 2 * dx, z + k, 'redstone_wire')) return;
      z += gap;
      if (
        z >= (r.zones[i + 1]?.z ?? r.depth) ||
        !take(x + dx, z, 'redstone_wire') ||
        !take(x, z, 'redstone_wire')
      ) {
        add('path', '$.zones', '折返超出路径', cell(x, z));
        return;
      }
      dx = -dx;
    }
  }
  if (remaining.size) add('path', '$.blocks', '存在路径外方块', remaining.values().next().value);
}

type Pulse = { tick: number; entrance: number };
type Channel = { hits: number; tracks: Set<number>; instruments: Set<number> };

export function checkCircuit(plan: CircuitPlan): CircuitIssue[] {
  if (plan.layout === 'spatial') return checkSpatialCircuit(plan);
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
  const custom = plan.layout === 'custom';
  if (custom) {
    try {
      plan = { ...plan, rule: readLayoutRule(plan.rule) };
    } catch (e) {
      return [{ level: 'error', code: e.code, path: e.path, message: e.message }];
    }
  } else if (
    plan.rule !== undefined ||
    (plan.layout !== undefined && !['straight', 'snake'].includes(plan.layout))
  )
    return [{ level: 'error', code: 'unverified', path: '$.layout', message: '未知的布线模式' }];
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
  const heads = plan.range === 'heads';
  const extended = plan.range === 'extended';
  const mode = plan.sounds?.soundMode ?? 'legacy';
  const scheme = plan.sounds?.soundScheme;
  const mixed = extended && (mode === 'hybrid' || scheme === 'auto' || scheme === 'custom');
  const strict = mode !== 'legacy';
  if(plan.range!==undefined&&!soundRanges.includes(plan.range)) error('未知音域方案');
  if (!soundModes.includes(mode) || (!scheme && ((strict && !heads && !extended) || (mode === 'hybrid' && !extended))))
    error('无效的实录与音域组合');
  if (!validCircuitScheme(plan)) error('声音方案与线路不一致');
  const physicalHeads = plan.blocks.some((b) => b.id === 'player_head');
  if (heads || extended || physicalHeads) {
    const problem = rangeError(physicalHeads ? 'heads' : plan.range, plan.gameVersion);
    if(problem) error(problem);
  }
  const bindings=new Map<string,SoundEvent>();
  const binding=(s:SoundEvent)=>s.noteId+'@'+s.t;
  const same = (a: SoundEvent, b: SoundEvent) =>
    a && b &&
    ['t', 'r', 'noteId', 'k', 'i', 'midi', 'shift', 'slot', 'clicks', 'event', 'sampleTarget', 'unpitched', 'head', 'vanilla', 'durationMs', 'level',
      'route', 'requestedRoute', 'routeSource'].every((k) => a[k] === b[k]) &&
    a.release?.ms === b.release?.ms && a.release?.fadeMs === b.release?.fadeMs &&
    recordingIdentity(a.recording) === recordingIdentity(b.recording);
  if(plan.sounds) {
    if(!Array.isArray(plan.sounds.events)||plan.sounds.range!==plan.range) error('声音清单无效');
    else {
      for (const e of plan.sounds.events) if (e) bindings.set(binding(e), e);
      const conflict = soundEventConflicts(plan);
      if (conflict) error(conflict.message, conflict.s);
    }
  }
  const at = grid(plan, error);
  if (custom) inspectRule(plan, at, issues);
  for (const b of plan.blocks) {
    if (b.y === 2) continue;
    if ((heads || mixed) && b.y === 3 && b.id === 'player_head') {
      const below=at(b,null,-1);
      if (!note(below) || !eventUsesHead(b.sound, plan.range) || !same(b.sound, below.sound) ||
        b.props.rotation !== '0' || b.props.powered !== headProps(plan.gameVersion).powered)
        error('头颅与触发不匹配', b);
      continue;
    }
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
        const top=at(b,null,1),s=b.sound;
        const head = eventUsesHead(s, plan.range);
        if (head ? top?.id !== 'player_head' : !!top) error(head ? '缺少头颅' : '音符盒上方受阻', b);
        const slot=s?.slot??b.i,clicks=s?.clicks??b.k;
        if(s) {
          if(((plan.sounds||extended||heads)&&(!same(s,bindings.get(binding(s)))||!bindings.delete(binding(s))))||
            ((b.noteId!==undefined||extended||heads)&&s.noteId!==b.noteId)||s.r!==b.r||s.t!==b.t||s.k!==b.k||s.i!==b.i||
            !validCircuitSound(plan,s))
            error('触发与声音清单不匹配',b);
        } else if(extended||heads||plan.sounds) error('缺少声音事件',b);
        if (!voices[slot] || below?.id !== baseId(slot) || p.instrument !== (head ? 'custom_head' : voices[slot]?.id))
          error('音色与底座不匹配', b);
        if (['hay_block', 'bone_block'].includes(below?.id) && below.props.axis !== 'y')
          error('音色底座方向错误', b);
        if (below?.id === 'sand' && !conductor(at(b, null, -2))) error('沙子缺少支撑', b);
        if (
          !Number.isInteger(clicks) ||
          clicks < 0 ||
          clicks > 24 ||
          p.note !== String(clicks) ||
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
  if(bindings.size||plan.sounds&&plan.sounds.events?.length!==count) error('声音清单触发数不符');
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
          entrance: localX(plan, n) === 1 ? localZ(plan, n) : pulse.entrance,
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
      const zone = plan.rule?.zones.findLast((z) => z.z <= entrance);
      const policy = zone?.routing ?? routing;
      if (
        custom &&
        (!zone ||
          !b.noteId ||
          !Number.isInteger(b.r) ||
          b.r < 0 ||
          b.r >= 256 ||
          plan.rule.zones.find((z) => z.tracks === '*' || z.tracks.includes(b.r)) !== zone)
      )
        error('缺少原音符标识或触发分区与音轨不符', b);
      if (
        entrance < 0 ||
        (policy === 'track' && channel.tracks.size > 1) ||
        (policy === 'instrument' && channel.instruments.size > 1)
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
  if (custom)
    for (const i of issues) {
      i.code ??= 'circuit';
      i.path ??= '$.blocks';
    }
  return issues;
}
