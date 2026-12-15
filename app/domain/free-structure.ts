import { nbtRecord, readNbtTag, type NbtCompound, type NbtTag } from './typed-nbt.ts';

export type StructurePoint = { x: number; y: number; z: number };
export type StructureBlock = StructurePoint & { id: string; props: Record<string, string>; nbt?: NbtCompound };
export type StructurePort = StructurePoint & {
  name: string;
  kind: 'anchor' | 'input' | 'output' | 'note';
  track?: number;
  tick?: number;
  noteId?: string;
};
export type FreeStructure = {
  format: 'rsnote-structure';
  version: 1;
  name?: string;
  dataVersion?: number;
  blocks: StructureBlock[];
  ports?: StructurePort[];
};

export class StructureError extends Error {
  name = 'StructureError';
  code: string;
  position?: StructurePoint;
  operation?: number;

  constructor(code: string, message: string, position?: StructurePoint, operation?: number) {
    super(message);
    this.code = code;
    this.position = position;
    this.operation = operation;
  }
}

const axes = ['x', 'y', 'z'] as const;
export const structureKey = ({ x, y, z }: StructurePoint) => [x, y, z].join(',');
const editLimit = 1_000_000;
const bad = (message: string) => new StructureError('invalid-structure', message);

function object(value: unknown) {
  try { return nbtRecord(value); }
  catch { throw bad('结构数据需要对象。'); }
}

function integer(value: unknown, label: string, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    throw bad(label + '需要范围内的整数。');
  return value === 0 ? 0 : value;
}

function point(input: unknown): StructurePoint {
  const p = object(input);
  return { x: integer(p.x, 'X'), y: integer(p.y, 'Y'), z: integer(p.z, 'Z') };
}

function string(value: unknown, label: string) {
  if (typeof value !== 'string' || !value.trim()) throw bad(label + '需要非空文本。');
  return value;
}

function resourceId(value: unknown) {
  const id = string(value, '资源 ID');
  const qualified = id.includes(':') ? id : 'minecraft:' + id;
  if (!/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(qualified)) throw bad('无效的方块资源 ID ' + id);
  return qualified;
}

function properties(input: unknown): Record<string, string> {
  return Object.fromEntries(Object.entries(object(input)).map(([key, value]) => {
    if (!key || typeof value !== 'string') throw bad('方块状态属性需要文本键和值。');
    return [key, value];
  }));
}

function state(input: unknown): Omit<StructureBlock, keyof StructurePoint> {
  const raw = object(input);
  const id = resourceId(raw.id), props = properties(raw.props ?? {});
  if (raw.nbt === undefined) return { id, props };
  const nbt = readNbtTag(raw.nbt);
  if (nbt.type !== 'compound') throw bad('方块实体 NBT 需要 compound。');
  return { id, props, nbt };
}

function ports(input: unknown): StructurePort[] {
  if (!Array.isArray(input)) throw bad('端口需要数组。');
  const names = new Set<string>();
  return Array.from(input, entry => {
    const p = object(entry), name = string(p.name, '端口名称'), position = point(p);
    if (names.has(name)) throw new StructureError('duplicate-port', '重复端口 ' + name, position);
    names.add(name);
    if (p.kind !== 'anchor' && p.kind !== 'input' && p.kind !== 'output' && p.kind !== 'note')
      throw bad('端口类型需为 anchor、input、output 或 note。');
    return { name, kind: p.kind, ...position,
      ...(p.track !== undefined && { track: integer(p.track, '声部轨道', 0) }),
      ...(p.tick !== undefined && { tick: integer(p.tick, '红石刻') }),
      ...(p.noteId !== undefined && { noteId: string(p.noteId, '音符 ID') }) };
  });
}

function cells(input: unknown) {
  if (!Array.isArray(input)) throw bad('方块需要数组。');
  const result = new Map<string, StructureBlock>();
  for (const entry of input) {
    const position = point(entry), key = structureKey(position);
    if (result.has(key)) throw new StructureError('duplicate-block', '重复方块坐标 ' + key, position);
    result.set(key, { ...position, ...state(entry) });
  }
  return result;
}

export function readFreeStructure(input: unknown): FreeStructure {
  const value = object(input);
  if (value.format !== 'rsnote-structure' || value.version !== 1) throw bad('结构格式需要 rsnote-structure 版本 1。');
  return {
    format: 'rsnote-structure', version: 1,
    ...(value.name !== undefined && { name: string(value.name, '结构名称') }),
    ...(value.dataVersion !== undefined && { dataVersion: integer(value.dataVersion, 'Java DataVersion', 1, 2147483647) }),
    blocks: [...cells(value.blocks).values()],
    ...(value.ports !== undefined && { ports: ports(value.ports) }),
  };
}

export function createFreeStructure(name?: string): FreeStructure {
  return readFreeStructure({ format: 'rsnote-structure', version: 1, name, blocks: [] });
}

const airIds = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air']);
export const isStructureAir = (id: string) => airIds.has(id);

function bounds(points: StructurePoint[]) {
  if (!points.length) return null;
  const min = point(points[0]), max = { ...min };
  for (const p of points) for (const axis of axes) {
    min[axis] = Math.min(min[axis], p[axis]);
    max[axis] = Math.max(max[axis], p[axis]);
  }
  return { min, max };
}

const activeIds = new Set(['minecraft:command_block', 'minecraft:chain_command_block', 'minecraft:repeating_command_block',
  'minecraft:structure_block', 'minecraft:jigsaw', 'minecraft:spawner', 'minecraft:trial_spawner', 'minecraft:mob_spawner']);
const activeActions = new Set(['run_command', 'open_url']);

function activeText(text: string) {
  if (!/^[\s]*[\[{]/.test(text)) return false;
  let component: unknown;
  try { component = JSON.parse(text); } catch { return false; }
  const pending = [component];
  while (pending.length) {
    const item = pending.pop();
    if (Array.isArray(item)) {
      for (const child of item) pending.push(child);
    } else if (item && typeof item === 'object') {
      const value = item as Record<string, unknown>;
      if (typeof value.action === 'string' && activeActions.has(value.action)) return true;
      for (const child of Object.values(value)) pending.push(child);
    }
  }
  return false;
}

function activeTag(tag: NbtTag): boolean {
  if (tag.type === 'string') return activeText(tag.value);
  if (tag.type === 'list') return tag.value.some(activeTag);
  if (tag.type !== 'compound') return false;
  const value = tag.value, id = value.id, action = value.action;
  if ((id?.type === 'string' && activeIds.has(id.value.includes(':') ? id.value : 'minecraft:' + id.value)) ||
      (action?.type === 'string' && activeActions.has(action.value))) return true;
  return Object.entries(value).some(([key, item]) => /^(Command|SpawnData|SpawnPotentials)$/i.test(key) ||
    activeTag(item));
}

function activeContent(blocks: StructureBlock[]) {
  return blocks.filter(b => activeIds.has(b.id) || (b.nbt && activeTag(b.nbt)))
    .map(b => ({ ...point(b), id: b.id }));
}

export function assertActiveContentAllowed(input: FreeStructure, allowActive = false) {
  const active = activeContent(input.blocks);
  if (active.length && allowActive !== true) {
    const first = active[0];
    throw new StructureError('active-content', '结构含需明确授权的主动内容 ' + first.id +
      '，共 ' + active.length + ' 处，首处坐标 ' + structureKey(first), point(first));
  }
}

export function inspectFreeStructure(input: unknown) {
  const structure = readFreeStructure(input);
  const counts = new Map<string, number>();
  let explicitAir = 0, blockEntities = 0;
  for (const b of structure.blocks) {
    counts.set(b.id, (counts.get(b.id) ?? 0) + 1);
    if (isStructureAir(b.id)) explicitAir++;
    if (b.nbt) blockEntities++;
  }
  return {
    name: structure.name, dataVersion: structure.dataVersion, bounds: bounds(structure.blocks),
    blocks: structure.blocks.length, explicitAir, blockEntities, materials: Object.fromEntries(counts),
    ports: structure.ports ?? [], activeContent: activeContent(structure.blocks),
    timing: 'unverified' as const,
  };
}

function selection(raw: Record<string, unknown>, optional = false) {
  if (optional && raw.from === undefined && raw.to === undefined) return null;
  return bounds([point(raw.from), point(raw.to)]);
}

function selected(p: StructurePoint, box: ReturnType<typeof bounds>) {
  return !box || axes.every(axis => p[axis] >= box.min[axis] && p[axis] <= box.max[axis]);
}

function* densePoints({ min, max }: NonNullable<ReturnType<typeof bounds>>) {
  const volume = axes.reduce((n, axis) => n * (max[axis] - min[axis] + 1), 1);
  if (volume > editLimit) throw new StructureError('edit-volume', '单次密集编辑最多 1,000,000 个方块。');
  for (let x = min.x; x <= max.x; x++) for (let y = min.y; y <= max.y; y++) {
    for (let z = min.z; z <= max.z; z++) yield { x, y, z };
  }
}

function translate(p: StructurePoint, from: StructurePoint, to: StructurePoint) {
  const shift = (axis: typeof axes[number]) =>
    integer(Number(BigInt(p[axis]) - BigInt(from[axis]) + BigInt(to[axis])), axis);
  return { x: shift('x'), y: shift('y'), z: shift('z') };
}

function conflict(value: unknown) {
  if (value === undefined || value === 'error') return 'error';
  if (value === 'overwrite' || value === 'skip') return value;
  throw bad('冲突策略需要 error、overwrite 或 skip。');
}

export function editFreeStructure(input: unknown, operations: unknown): FreeStructure {
  const structure = readFreeStructure(input);
  if (!Array.isArray(operations)) throw bad('结构编辑批次需要操作数组。');
  const blocks = new Map(structure.blocks.map(b => [structureKey(b), b]));
  let markers = structure.ports;
  let dataVersion = structure.dataVersion;
  const air = { id: 'minecraft:air', props: {} };

  for (const [index, op] of operations.entries()) {
    try {
      const raw = object(op);
      switch (raw.op) {
        case 'set':
          for (const [key, b] of cells(raw.blocks)) blocks.set(key, b);
          break;
        case 'clear':
        case 'forget': {
          const clearing = raw.op === 'clear';
          function remove(p: StructurePoint) {
            const key = structureKey(p);
            if (clearing) blocks.set(key, { ...p, ...air });
            else blocks.delete(key);
          }
          if (raw.positions !== undefined) {
            if (!Array.isArray(raw.positions) || raw.from !== undefined || raw.to !== undefined)
              throw bad('清除需要 positions 数组或一对范围坐标。');
            for (const p of raw.positions) remove(point(p));
          } else {
            const box = selection(raw);
            if (clearing) for (const p of densePoints(box)) remove(p);
            else for (const b of blocks.values()) if (selected(b, box)) remove(b);
          }
          break;
        }
        case 'fill': {
          const b = state(raw.block);
          for (const p of densePoints(selection(raw))) blocks.set(structureKey(p), { ...p, ...b });
          break;
        }
        case 'replace': {
          const box = selection(raw, true), match = object(raw.match), id = resourceId(match.id);
          const props = Object.entries(properties(match.props ?? {})), replacement = state(raw.block);
          for (const [key, b] of blocks) {
            if (b.id === id && selected(b, box) && props.every(([k, v]) => Object.hasOwn(b.props, k) && b.props[k] === v))
              blocks.set(key, { ...point(b), ...replacement });
          }
          break;
        }
        case 'copy':
        case 'move':
        case 'paste': {
          const pasted = raw.op === 'paste' ? readFreeStructure(raw.structure) : null;
          if (pasted?.dataVersion !== undefined) dataVersion = Math.max(dataVersion ?? 0, pasted.dataVersion);
          const box = pasted ? null : selection(raw), at = point(raw.at);
          const origin = pasted ? point(raw.origin ?? { x: 0, y: 0, z: 0 }) : box.min;
          const policy = conflict(raw.conflict), moving = raw.op === 'move';
          const source = pasted?.blocks ?? [...blocks.values()].filter(b => selected(b, box));
          const sourcePorts = (pasted ? pasted.ports ?? [] : markers ?? []).filter(p => selected(p, box));
          const byTarget = new Map(source.map(b => {
            const location = translate(b, origin, at);
            return [structureKey(location), { old: structureKey(b), location, block: b }];
          }));
          const movingFrom = new Set(moving ? source.map(structureKey) : []);
          const skipped = new Set<string>();
          const queue: string[] = [];
          for (const [key, item] of byTarget) {
            if (!blocks.has(key) || movingFrom.has(key)) continue;
            if (policy === 'error') throw new StructureError('placement-conflict', '目标位置已占用 ' + key, item.location);
            if (policy === 'skip') queue.push(key);
          }
          for (const key of queue) {
            if (skipped.has(key)) continue;
            skipped.add(key);
            const previous = byTarget.get(key).old;
            if (moving && byTarget.has(previous)) queue.push(previous);
          }
          if (moving) for (const [key, item] of byTarget) {
            if (!skipped.has(key)) blocks.set(item.old, { ...point(item.block), ...air });
          }
          for (const [key, item] of byTarget) {
            if (!skipped.has(key)) blocks.set(key, { ...item.block, ...item.location });
          }
          if (sourcePorts.length) {
            const moved = sourcePorts.filter(p => !skipped.has(structureKey(translate(p, origin, at))));
            if (moving) {
              const movedSet = new Set(moved);
              markers = markers.map(p => movedSet.has(p) ? { ...p, ...translate(p, origin, at) } : p);
            } else {
              const names = new Set((markers ?? []).map(p => p.name));
              markers = [...(markers ?? []), ...moved.map(p => {
                let name = p.name;
                for (let i = 2; names.has(name); i++) name = p.name + '.' + i;
                names.add(name);
                return { ...p, ...translate(p, origin, at), name };
              })];
            }
          }
          break;
        }
        case 'ports': {
          if (raw.append !== undefined && typeof raw.append !== 'boolean') throw bad('append 需要布尔值。');
          const changes = ports(raw.ports);
          markers = raw.append ? ports([...(markers ?? []), ...changes]) : changes;
          break;
        }
        default: throw bad('未知结构操作 ' + String(raw.op));
      }
    } catch (error) {
      const message = '操作 ' + (index + 1) + '：' + (error instanceof Error ? error.message : String(error));
      if (error instanceof StructureError) throw new StructureError(error.code, message, error.position, index);
      throw new StructureError('invalid-operation', message, undefined, index);
    }
  }
  return { ...structure, blocks: [...blocks.values()], ...(markers !== undefined && { ports: markers }),
    ...(dataVersion !== undefined && { dataVersion }) };
}
