import { assertActiveContentAllowed, readFreeStructure, StructureError,
  type FreeStructure, type StructurePoint, type StructurePort } from './free-structure.ts';
import { readNbt, writeNbt, type NbtCompound, type NbtTag } from './typed-nbt.ts';

const axes = ['x', 'y', 'z'] as const;
const zero = { x: 0, y: 0, z: 0 };
const failure = (message: string) => new StructureError('invalid-java-structure', message);
const compound = (value: NbtCompound['value']): NbtCompound => ({ type: 'compound', value });
const text = (value: string): NbtTag => ({ type: 'string', value });
const number = (value: number): NbtTag => ({ type: 'int', value });
const long = (value: number): NbtTag => ({ type: 'long', value: String(value) });
const list = (value: NbtCompound[]): NbtTag => ({ type: 'list', element: 'compound', value });

function fields(tag: NbtTag | undefined, name: string) {
  if (tag?.type !== 'compound') throw failure(name + ' 需要 compound 标签。');
  return tag.value;
}

function entries(tag: NbtTag | undefined, element: 'compound' | 'list', name: string) {
  if (tag?.type !== 'list' || (tag.element !== element && !(tag.element === 'end' && !tag.value.length)))
    throw failure(name + ' 需要 ' + element + ' 列表。');
  return tag.value;
}

function coordinates(tag: NbtTag | undefined, name: string) {
  if (tag?.type !== 'list' || tag.element !== 'int' || tag.value.length !== 3)
    throw failure(name + ' 需要三个 int 坐标。');
  const [x, y, z] = tag.value.map(item => item.type === 'int' ? item.value : NaN);
  return { x, y, z };
}

function portablePoint(tag: NbtTag | undefined) {
  if (tag?.type !== 'longArray' || tag.value.length !== 3) throw failure('RSNote 坐标需要三个 long。');
  const [x, y, z] = tag.value.map(Number);
  if (![x, y, z].every(Number.isSafeInteger)) throw failure('RSNote 坐标超过安全整数范围。');
  return { x, y, z };
}

function portableCoordinates(p: StructurePoint): NbtTag {
  return { type: 'longArray', value: axes.map(axis => String(p[axis])) };
}

function readPort(tag: NbtTag) {
  const { name, kind, pos, track, tick, noteId } = fields(tag, 'Port');
  if (name?.type !== 'string' || kind?.type !== 'string' ||
      (track && track.type !== 'long') || (tick && tick.type !== 'long') || (noteId && noteId.type !== 'string'))
    throw failure('无效的 RSNote 端口标签。');
  return { name: name.value, kind: kind.value, ...portablePoint(pos),
    ...(track && { track: Number(track.value) }), ...(tick && { tick: Number(tick.value) }),
    ...(noteId && { noteId: noteId.value }) };
}

function writePort(p: StructurePort) {
  return compound({ name: text(p.name), kind: text(p.kind), pos: portableCoordinates(p),
    ...(p.track !== undefined && { track: long(p.track) }), ...(p.tick !== undefined && { tick: long(p.tick) }),
    ...(p.noteId !== undefined && { noteId: text(p.noteId) }) });
}

export function readFreeStructureNBT(bytes: Uint8Array): FreeStructure {
  const { tag } = readNbt(bytes);
  const root = tag.value;
  if (root.DataVersion?.type !== 'int') throw failure('Java 结构需要 DataVersion。');
  if (root.entities && entries(root.entities, 'compound', 'entities').length)
    throw failure('自由结构仅保存方块和方块实体。此模板另含实体。');
  if (root.palette && root.palettes) throw failure('Java 结构包含两种调色板字段。');
  const palettes = root.palettes ? entries(root.palettes, 'list', 'palettes') : [root.palette];
  if (palettes.length !== 1) throw failure('模板含多个可变调色板，需要先选定一个再导入。');
  const palette = entries(palettes[0], 'compound', 'palette').map(state => {
    const { Name, Properties } = fields(state, 'palette');
    if (Name?.type !== 'string') throw failure('调色板需要方块名称。');
    const props = Object.fromEntries(Object.entries(Properties ? fields(Properties, 'Properties') : {}).map(([key, v]) => {
      if (v.type !== 'string') throw failure('方块属性需要 string 标签。');
      return [key, v.value];
    }));
    return { id: Name.value, props };
  });
  const size = coordinates(root.size, 'size');
  if (axes.some(axis => size[axis] < 0)) throw failure('Java 结构 size 不能为负。');
  const extra = root.RSNote ? fields(root.RSNote, 'RSNote') : null;
  if (extra && (extra.version?.type !== 'int' || extra.version.value !== 1))
    throw failure('无效的 RSNote 结构元数据版本。');
  const origin = extra ? portablePoint(extra.origin) : zero;
  const blocks = entries(root.blocks, 'compound', 'blocks').map(raw => {
    const { pos, state, nbt } = fields(raw, 'block');
    const p = coordinates(pos, 'pos');
    if (axes.some(axis => p[axis] < 0 || p[axis] >= size[axis])) throw failure('方块坐标超出 Java 结构 size。');
    if (state?.type !== 'int' || state.value < 0 || !palette[state.value]) throw failure('无效的调色板索引。');
    if (nbt && nbt.type !== 'compound') throw failure('方块实体需要 compound 标签。');
    return { x: p.x + origin.x, y: p.y + origin.y, z: p.z + origin.z, ...palette[state.value],
      ...(nbt && { nbt }) };
  });
  if (extra?.name && extra.name.type !== 'string') throw failure('无效的 RSNote 结构名称。');
  return readFreeStructure({ format: 'rsnote-structure', version: 1, dataVersion: root.DataVersion.value, blocks,
    ...(extra?.name?.type === 'string' && { name: extra.name.value }),
    ...(extra?.ports && { ports: entries(extra.ports, 'compound', 'ports').map(readPort) }) });
}

export function writeFreeStructureNBT(input: unknown, options: { dataVersion?: number; allowActive?: boolean } = {}) {
  const structure = readFreeStructure(input);
  assertActiveContentAllowed(structure, options.allowActive);
  const dataVersion = options.dataVersion ?? structure.dataVersion;
  if (!Number.isInteger(dataVersion) || dataVersion < 1 || dataVersion > 2147483647)
    throw failure('导出 Java 结构需要正整数 DataVersion。');
  if (structure.dataVersion !== undefined && dataVersion !== structure.dataVersion)
    throw failure('Java 结构导出无法转换已有 DataVersion。');
  const first = structure.blocks[0] ?? zero;
  const origin = { x: first.x, y: first.y, z: first.z };
  const max = { ...origin };
  for (const b of structure.blocks) for (const axis of axes) {
    origin[axis] = Math.min(origin[axis], b[axis]);
    max[axis] = Math.max(max[axis], b[axis]);
  }
  const size = structure.blocks.length ? axes.map(axis => max[axis] - origin[axis] + 1) : [0, 0, 0];
  if (size.some(n => n > 2147483647)) throw failure('坐标跨度超出单个 Java 结构的 int 范围，请分区导出。');
  const triple = (coords: number[]): NbtTag => ({ type: 'list', element: 'int', value: coords.map(number) });
  const states: NbtCompound[] = [];
  const indexes = new Map<string, number>();
  const blocks = structure.blocks.map(b => {
    const props = Object.entries(b.props).sort(([a], [z]) => a < z ? -1 : a > z ? 1 : 0);
    const key = JSON.stringify([b.id, props]);
    if (!indexes.has(key)) indexes.set(key, states.push(compound({
      Name: text(b.id),
      ...(props.length && { Properties: compound(Object.fromEntries(props.map(([k, v]) => [k, text(v)]))) }),
    })) - 1);
    return compound({ pos: triple(axes.map(axis => b[axis] - origin[axis])),
      state: number(indexes.get(key)), ...(b.nbt && { nbt: b.nbt }) });
  });
  return writeNbt(compound({
    DataVersion: number(dataVersion), size: triple(size), palette: list(states), blocks: list(blocks), entities: list([]),
    RSNote: compound({ version: number(1), origin: portableCoordinates(origin),
      ...(structure.name !== undefined && { name: text(structure.name) }),
      ...(structure.ports !== undefined && { ports: list(structure.ports.map(writePort)) }) }),
  }));
}
