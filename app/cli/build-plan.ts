import { activityProject, activityScope } from './activity.ts';
import { isDeepStrictEqual } from 'node:util';
import { readFileSync, statSync } from 'node:fs';
import { buildCircuit, checkCircuit, supportBlocks } from '../domain/circuit.ts';
import { localX, localZ, readLayoutRule, LayoutError } from '../domain/layout-rule.ts';
import { readSpatialLayout, spatialConstruction } from '../domain/spatial-layout.ts';
import { validRouting } from '../domain/circuit-check.ts';
import { buildSettings } from '../domain/build-settings.ts';
import { validate, validId } from '../domain/validate.js';
import { voices } from '../domain/catalog.js';
import { pitch, midi } from '../domain/score.js';
import {
  describePlan,
  isNote,
  laneIndex,
  planFormat as format,
  planManifest,
  type PlanManifest as Plan,
} from '../ui/engineering-data.ts';

import type {
  CircuitRouting,
  CircuitOptions,
  CircuitProject,
  CircuitPosition as Point,
  CircuitBlock as Block,
  CircuitIssue as Issue,
} from '../domain/circuit.ts';
export { format };
export type { Point, Block, Plan };
export type Options = CircuitOptions & Required<Pick<CircuitOptions, 'start' | 'end' | 'mode'>>;
export const isRouting = (value: unknown): value is CircuitRouting =>
  typeof value === 'string' && validRouting(value);
export type ProjectMedia = {
  cues?: import('../domain/cues.ts').Cue[];
  tracks: { name: string }[];
  samples?: CircuitProject['samples'];
};
type Build = { plan: Plan; project: ProjectMedia };
type Row = Block & { base?: string; voice?: string; pitch?: string; clicks?: number };
const coord = (b: Point) => [b.x, b.y, b.z].join(',');
const position = (p) => p && [p.x, p.y, p.z].every(Number.isSafeInteger);
const uint = (n) => Number.isSafeInteger(n) && n >= 0;
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
function count(blocks: Block[]): Record<string, number> {
  const totals = new Map<string, number>();
  for (const { id } of blocks) totals.set(id, (totals.get(id) || 0) + 1);
  return Object.fromEntries(totals);
}

// The first repeater of each lane is adjacent to the bus. Return bends
// never reach x=1. Recover old manifests and verify new ones from the blocks.
function readLanes(p: Plan, trackCount: number) {
  const lanes = p.blocks
    .filter((b) => b.id === 'repeater' && localX(p, b) === 1)
    .map((b) => ({
      z: localZ(p, b),
      tracks: new Set<number>(),
      instruments: new Set<number>(),
      hits: 0,
    }))
    .sort((a, b) => a.z - b.z);
  const { line } = laneIndex(
    {
      ...p,
      rule: undefined,
      lanes: lanes.map(({ z }) => ({ z, tracks: [], instruments: [], hits: 0 })),
    },
    [],
  );
  for (const b of p.blocks) {
    if (!isNote(b)) continue;
    const lane = lanes[line({ ...b, z: localZ(p, b) })];
    if (!lane) continue;
    if (b.r !== undefined) {
      if (!uint(b.r) || b.r >= (trackCount || 256)) throw Error('清单中的音轨索引无效');
      lane.tracks.add(b.r);
    }
    lane.instruments.add(b.i);
    lane.hits++;
  }
  const sorted = (values: Set<number>) => [...values].sort((a, b) => a - b);
  return lanes.map(({ z, tracks, instruments, hits }) => ({
    z,
    tracks: sorted(tracks),
    instruments: sorted(instruments),
    hits,
  }));
}

function readWiring(p: Plan) {
  const { routing = 'compact', trackNames = [], trackGroups, width } = p;
  const support =
    p.support === undefined
      ? (p.blocks.find((b) => b.x === p.start.x && b.y === p.start.y - 1 && b.z === p.start.z)
          ?.id ?? 'stone')
      : p.support;
  if (
    !isRouting(routing) ||
    !supportBlocks.includes(support) ||
    (width !== undefined && (!uint(width) || width < 1 || width > 360000)) ||
    (p.layout !== undefined && !['straight', 'snake', 'custom', 'spatial'].includes(p.layout)) ||
    (p.mode !== undefined && !['full', 'natural'].includes(p.mode))
  )
    throw Error('清单中的布线或延音选项无效');
  if (
    !Array.isArray(trackNames) ||
    trackNames.length > 256 ||
    !trackNames.every((name) => typeof name === 'string' && name.length <= 1024)
  )
    throw Error('清单中的轨道名无效');
  if (
    trackGroups !== undefined &&
    (!Array.isArray(trackGroups) ||
      !trackGroups.length ||
      trackGroups.length !== trackNames.length ||
      !trackGroups.every((first, r) => uint(first) && first <= r && trackGroups[first] === first))
  )
    throw Error('清单中的轨道分组索引无效');
  const lanes = p.spatial ? p.lanes : readLanes(p, trackNames.length);
  return { routing, support, width, lanes, trackNames, trackGroups };
}

function checkLayout({ blocks, layout, width, size }: Plan, issues: Issue[]) {
  // Only the bus uses dust on straight lines. A narrow snake falls back to
  // straight and retains its requested width, which no longer limits the run.
  const folded = blocks.some((b) => b.id === 'redstone_wire' && b.x !== 0);
  if (layout === 'straight') {
    if (folded) issues.push({ level: 'error', message: '清单标注为直线，但方块中存在折返' });
    return;
  }
  if (width === undefined) return; // Older manifests did not record width.
  // A repeater and conductor occupy a pair of columns. The last two
  // columns of the odd span are reserved for the first right-hand bend.
  const span = width % 2 ? width : width - 1;
  const actual = blocks.reduce((n, b) => Math.max(n, b.x + 1), 0);
  if (
    layout !== 'snake' ||
    width < 9 ||
    size.x !== actual ||
    (folded ? actual !== span : actual > span - 2)
  )
    issues.push({ level: 'error', message: '清单中的蛇形布线宽度与实际线路不符' });
}

function readPlan(input: unknown): Plan {
  let p = input as Plan;
  const compact = p?.format === undefined && p?.schema === undefined;
  if (
    !p ||
    (!compact && (p.format !== format || p.schema !== 1)) ||
    typeof p.name !== 'string' ||
    p.name.length > 1024 ||
    !position(p.size) ||
    !position(p.start) ||
    ![p.size.x, p.size.y, p.size.z].every((n) => n > 0 && n <= 400000) ||
    !Number.isSafeInteger(p.size.x * p.size.y * p.size.z) ||
    (!compact && ![p.origin, p.latency, p.reset, p.hits, p.ticks].every(uint)) ||
    !Array.isArray(p.blocks) ||
    p.blocks.length > 400000 ||
    (p.gameVersion != null &&
      (typeof p.gameVersion !== 'string' ||
        !/^(1\.(1[4-9]|2[01])|2[6-9]\.\d{1,2})(\.\d{1,2})?$/.test(p.gameVersion)))
  )
    throw Error('无效的 rsnote-plan.json 格式或版本');
  let last = -1,
    first = Infinity,
    hits = 0,
    delay = 0,
    offset;
  for (const b of p.blocks) {
    if (
      !position(b) ||
      typeof b.id !== 'string' ||
      !/^(?!__)[a-z0-9_]+$/.test(b.id) ||
      !record(b.props) ||
      !Object.entries(b.props).every(
        ([k, v]) => /^[a-z0-9_]+$/.test(k) && typeof v === 'string' && /^[a-z0-9_]+$/.test(v),
      )
    )
      throw Error('清单中的方块坐标、ID 或状态无效');
    if (b.noteId !== undefined && !validId(b.noteId))
      throw Error('清单中的 noteId 无效 @ ' + coord(b));
    // The desktop compact export is in build order. The first lane starts
    // before any bus booster. Its leading repeaters give the first hit delay.
    if (!hits && b.id === 'repeater' && b.x !== 0) delay += Number(b.props.delay);
    if (b.id === 'note_block') {
      if (
        !uint(b.t) ||
        (!compact && b.t < p.origin) ||
        b.t > 360000 ||
        !uint(b.i) ||
        !voices[b.i] ||
        !Number.isInteger(b.k) || midi(b.k,b.i)<0 || midi(b.k,b.i)>127
      )
        throw Error('音符盒元数据无效 @ ' + coord(b));
      last = Math.max(last, b.t);
      first = Math.min(first, b.t);
      if (!hits++) offset = delay - b.t;
    }
  }
  // Recompute physical checks and material counts even when the file claims success.
  const materials = count(p.blocks);
  if (compact) {
    if (!hits || !uint(first + offset)) throw Error('简版清单缺少可验证的触发时序');
    p = {
      ...p,
      format,
      schema: 1,
      origin: first,
      latency: first + offset,
      reset: last + offset + 10,
      ticks: last - first + 1,
      hits,
      materials,
      issues: [
        { level: 'info', message: '简版清单以最早音符为范围起点，由首条线路推算启动延迟。' },
      ],
    };
  }
  if (p.layout === 'custom' || p.rule !== undefined) {
    if (compact || p.layout !== 'custom' || p.spatial !== undefined)
      throw new LayoutError('unverified', '$.layout', '缺少完整的自定义布局清单');
    p = { ...p, rule: readLayoutRule(p.rule) };
  }
  if (p.layout === 'spatial' || p.spatial !== undefined) {
    if (compact || p.layout !== 'spatial')
      throw new LayoutError('unverified', '$.layout', '缺少完整的三维布局清单');
    p = { ...p, spatial: readSpatialLayout(p.spatial) };
  }
  const wiring = readWiring(p);
  const checked = { ...p, ...wiring };
  const issues: Issue[] = checkCircuit(checked);
  if (!p.rule && !p.spatial) checkLayout(checked, issues);
  if (p.rule) {
    for (const [i, zone] of p.rule.zones.entries()) {
      if (zone.tracks !== '*' && zone.tracks.some((r) => r >= wiring.trackNames.length))
        issues.push({
          level: 'error',
          code: 'unverified',
          path: '$.zones[' + i + '].tracks',
          message: '无法从清单验证分区轨号',
        });
    }
    for (const lane of wiring.lanes) {
      const zone = p.rule.zones.findLast((a) => a.z <= lane.z);
      const groups = wiring.trackGroups;
      if (
        zone?.routing === 'group' &&
        (!groups ||
          lane.tracks.some((r) => r >= groups.length || groups[r] !== groups[lane.tracks[0]]))
      )
        issues.push({
          level: 'error',
          code: groups ? 'routing' : 'unverified',
          path: '$.trackGroups',
          message: '音轨分组冲突或无法验证分组',
          z: lane.z,
        });
    }
  }
  if (wiring.routing === 'group' && !p.spatial) {
    const { trackGroups, lanes } = wiring;
    if (!trackGroups) issues.push({ level: 'error', message: '按分组布线缺少轨道分组索引' });
    else {
      const mixed = lanes.find(({ tracks }) =>
        tracks.some((r) => trackGroups[r] !== trackGroups[tracks[0]]),
      );
      if (mixed) issues.push({ level: 'error', message: '线路混用了不同分组的音轨', z: mixed.z });
    }
  }
  if (p.lanes !== undefined && !isDeepStrictEqual(p.lanes, wiring.lanes))
    issues.push({ level: 'error', message: '分线记录与方块不符' });
  if (p.routing === undefined)
    issues.push({
      level: 'info',
      message: '清单未保存分线方式，按旧版 compact 标注，分线由方块推算。',
    });
  if (!isDeepStrictEqual(materials, p.materials))
    issues.push({ level: 'error', message: '材料统计与方块不符' });
  if (last - p.origin + 1 !== p.ticks)
    issues.push({ level: 'error', message: '总刻数与音符盒不符' });
  if (p.spatial && !issues.some((issue) => issue.level === 'error')) {
    const construction = spatialConstruction(
      p.spatial, p.sounds.events, p.origin, wiring.support, p.gameVersion, p.range,
    );
    issues.push(...construction.issues.filter((issue) => issue.level === 'warning'));
  }
  if (Array.isArray(p.issues))
    for (const i of p.issues)
      if (['warning', 'info'].includes(i?.level) && typeof i.message === 'string' &&
          !(p.spatial && typeof i.code === 'string' && i.code.startsWith('spatial-')))
        issues.push(i);
  const { name, gameVersion, layout, mode, origin, latency, reset, ticks } = p;
  const xyz = ({ x, y, z }) => ({ x, y, z });
  const blocks = p.blocks.map(({ x, y, z, id, props, t, r, i, k, noteId,sound }) => ({
    x,
    y,
    z,
    id,
    props,
    t,
    r,
    i,
    k,
    noteId,sound,
  }));
  return {
    format,
    schema: 1,
    ...wiring,
    range:p.range,pureVanilla:p.pureVanilla,sounds:p.sounds,
    ...(p.rule ? { rule: p.rule } : {}),
    ...(p.spatial ? { spatial: p.spatial } : {}),
    ...describePlan(checked, wiring.trackNames),
    name,
    gameVersion,
    layout,
    mode,
    origin,
    latency,
    reset,
    ticks,
    hits: p.hits,
    revision: typeof p.revision === 'string' ? p.revision : undefined,
    size: xyz(p.size),
    start: xyz(p.start),
    blocks,
    materials,
    issues,
  };
}

export function loadPlan(
  path: string,
  options: Options,
  update?: (project: ReturnType<typeof validate>['project']) => void,
): Build {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > 128 * 1048576) throw Error('输入文件无效或超过 128 MiB');
  const data = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  if (/\.json$/i.test(path)) {
    const plan = readPlan(data);
    return { plan, project: { tracks: plan.trackNames.map((name) => ({ name })) } };
  }
  if (!/\.(rsn|bak)$/i.test(path)) throw Error('需要 .rsn、.bak 或清单 .json');
  activityProject(path);
  const { project } = validate(data);
  if (options.start || Number.isFinite(options.end)) activityScope({ start: options.start, end: Number.isFinite(options.end) ? options.end : undefined });
  update?.(project);
  return { project, plan: projectPlan(project, options) };
}

export function projectPlan(project: ReturnType<typeof validate>['project'], options: Options): Plan {
  if ((project.buildSpatial || project.buildRule) && !options.layout && (options.routing || options.width))
    throw new LayoutError(
      'conflict',
      project.buildSpatial ? '$.buildSpatial' : '$.buildRule',
      '请指定 --layout 切换到内置布局后再修改分线或宽度',
    );
  const config = {
    ...options,
    ...buildSettings(project, options),
    ...(options.layout
      ? { rule: null, spatial: null }
      : !project.buildSpatial && project.buildRule
        ? { width: project.buildRule.width }
        : {}),
  };
  return planManifest(buildCircuit(project, config), project, config);
}

export function summary(p: Plan) {
  const {
    name,
    gameVersion,
    layout,
    mode,
    size,
    start,
    origin,
    latency,
    ticks,
    reset,
    hits,
    issues,
  } = p;
  return {
    name,
    revision: p.revision,
    range:p.range??'vanilla',pureVanilla:p.pureVanilla,
    soundMode: p.sounds?.soundMode ?? 'legacy',
    soundScheme: p.sounds?.soundScheme ?? null,
    ...(p.sounds?.stats ? { stats: p.sounds.stats } : {}),
    ...(p.sounds?.allocation ? { allocation: p.sounds.allocation } : {}),
    gameVersion,
    routing: p.routing,
    ...(p.rule ? { rule: p.rule } : {}),
    ...(p.spatial ? { spatial: p.spatial } : {}),
    support: p.support,
    width: p.width,
    lanes: p.lanes,
    trackNames: p.trackNames,
    trackGroups: p.trackGroups,
    instruments: p.instruments,
    hints: p.hints,
    layout,
    mode,
    size,
    start,
    origin,
    latency,
    ticks,
    reset,
    hits,
    blockCount: p.blocks.length,
    valid: !issues.some((i) => i.level === 'error'),
    issues,
  };
}
export function layers(plan: Plan, y: number | undefined, tune: boolean) {
  if (y !== undefined && y >= plan.size.y) throw Error('层号超出蓝图范围');
  const groups = new Map<number, Row[]>();
  const cells = new Map(plan.blocks.map((b) => [coord(b), b]));
  for (const b of plan.blocks) {
    if (y !== undefined && b.y !== y) continue;
    if (tune && !['note_block', 'repeater'].includes(b.id)) continue;
    if (!groups.has(b.y)) groups.set(b.y, []);
    let entry: Row = b;
    if (b.id === 'note_block') {
      const base = cells.get(coord({ ...b, y: b.y - 1 }))?.id;
      entry = { ...b, base, voice: voices[b.i].id, pitch: pitch(b.k, b.i), clicks: b.sound?.clicks??b.k };
    }
    if (b.id === 'repeater') entry = { ...b, clicks: Number(b.props.delay) - 1 };
    groups.get(b.y).push(entry);
  }
  return [...groups]
    .sort(([a], [b]) => a - b)
    .map(([y, blocks]) => ({
      y,
      materials: count(blocks),
      blocks: blocks.sort((a, b) => a.z - b.z || a.x - b.x),
    }));
}

// A single written note may expand into multiple pulses. Match by source ID
// independently of physical coordinates so a layout change alone stays silent.
function scoreEvents(plan: Plan) {
  const notes = new Map<string, { t: number; r: number; i: number; k: number }[]>();
  for (const { id, noteId, t, r, i, k } of plan.blocks) {
    if (id !== 'note_block' || !noteId) continue;
    if (!notes.has(noteId)) notes.set(noteId, []);
    notes.get(noteId).push({ t, r, i, k });
  }
  for (const pulses of notes.values()) pulses.sort((a, b) => a.t - b.t);
  return notes;
}
function scoreDiff(a: Plan, b: Plan) {
  const previous = scoreEvents(a),
    next = scoreEvents(b);
  const added: string[] = [],
    removed: string[] = [],
    changed = [];
  for (const [noteId, after] of next) {
    const before = previous.get(noteId);
    if (!before) added.push(noteId);
    else if (!isDeepStrictEqual(before, after)) changed.push({ noteId, before, after });
  }
  for (const id of previous.keys()) if (!next.has(id)) removed.push(id);
  return { added, removed, changed };
}
export function diff(a: Plan, b: Plan) {
  const old = new Map(a.blocks.map((block) => [coord(block), block]));
  const added = [],
    changed = [];
  for (const after of b.blocks) {
    const key = coord(after),
      before = old.get(key);
    if (!before) added.push(after);
    else if (before.id !== after.id || !isDeepStrictEqual(before.props, after.props))
      changed.push({ before, after });
    old.delete(key);
  }
  const removed = [...old.values()];
  const materials: Record<string, number> = {};
  for (const id of new Set([...Object.keys(a.materials), ...Object.keys(b.materials)])) {
    const delta = (b.materials[id] ?? 0) - (a.materials[id] ?? 0);
    if (delta) materials[id] = delta;
  }
  return {
    before: summary(a),
    after: summary(b),
    score: scoreDiff(a, b),
    counts: { added: added.length, removed: removed.length, changed: changed.length },
    added,
    removed,
    changed,
    materials,
  };
}
