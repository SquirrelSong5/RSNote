import { readSpatialPiece, type SpatialPiece } from './spatial-layout.ts';
import type { CircuitBlock } from './circuit.ts';

type Value = number | bigint | string | Value[] | { [key: string]: Value };

// Small, bounded reader for Java structure templates. No entities or block-entity payloads
// are copied into the project. The browser handles gzip separately.
export function readStructureNBT(bytes: Uint8Array) {
  if (bytes.length > 2 * 1024 * 1024) throw Error('解压后的结构超过 2 MiB。');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0, count = 0;
  const byte = () => view.getUint8(offset++);
  function short() {
    const n = view.getUint16(offset);
    offset += 2;
    return n;
  }
  function int() {
    const n = view.getInt32(offset);
    offset += 4;
    return n;
  }
  function str() {
    const n = short(), begin = offset;
    offset += n;
    if (offset > bytes.length) throw Error('结构模板字符串不完整。');
    return new TextDecoder().decode(bytes.subarray(begin, offset));
  }
  function read(type: number, depth: number): Value {
    if (++count > 100000 || depth > 32) throw Error('结构模板数据过于复杂。');
    if (type === 1) return byte();
    if (type === 2) return short();
    if (type === 3) return int();
    if (type === 4) {
      const value = view.getBigInt64(offset);
      offset += 8;
      return value;
    }
    if (type === 5 || type === 6) {
      const value = type === 5 ? view.getFloat32(offset) : view.getFloat64(offset);
      offset += type === 5 ? 4 : 8;
      return value;
    }
    if (type === 7 || type === 11 || type === 12) {
      const n = int();
      if (n < 0 || n > 40000) throw Error('结构数组大小无效。');
      return Array.from({ length: n }, () => read(type === 7 ? 1 : type === 11 ? 3 : 4, depth + 1));
    }
    if (type === 8) return str();
    if (type === 9) {
      const item = byte(), n = int();
      if (n < 0 || n > 40000 || (!item && n)) throw Error('结构列表大小无效。');
      return Array.from({ length: n }, () => read(item, depth + 1));
    }
    if (type === 10) {
      const obj = Object.create(null) as Record<string, Value>;
      for (let tag = byte(); tag !== 0; tag = byte()) {
        const name = str();
        if (name in obj) throw Error('结构内重复字段。');
        obj[name] = read(tag, depth + 1);
      }
      return obj;
    }
    throw Error('结构含有未支持的数据或方块实体。');
  }
  try {
    if (byte() !== 10) throw Error('请选择 Java 原版结构文件。');
    str();
    const root = read(10, 0) as Record<string, Value>;
    if (offset !== bytes.length) throw Error('结构文件包含额外数据。');
    return root;
  } catch (error) {
    if (error instanceof RangeError) throw Error('结构文件不完整。');
    throw error;
  }
}

export function readSpatialStructure(bytes: Uint8Array, name: string): SpatialPiece {
  const raw = readStructureNBT(bytes);
  if (!Array.isArray(raw.blocks) || !Array.isArray(raw.palette) || !Array.isArray(raw.entities) ||
      raw.entities.length || !Number.isSafeInteger(raw.DataVersion))
    throw Error('结构需要单一原版方块调色板且不可含实体。');
  if (raw.blocks.length > 512) throw Error('自制模块限 512 个方块。');
  const blocks: CircuitBlock[] = [];
  for (const entry of raw.blocks) {
    const { pos, state, nbt } = entry as Record<string, Value>;
    if (!Array.isArray(pos) || pos.length !== 3 || !pos.every(Number.isSafeInteger) ||
        typeof state !== 'number' || !Number.isInteger(state) || nbt !== undefined)
      throw Error('无效的坐标、调色板索引或方块实体。');
    const palette = raw.palette[state] as Record<string, Value>;
    if (typeof palette?.Name !== 'string' || !palette.Name.startsWith('minecraft:'))
      throw Error('模块需要 Minecraft 方块。');
    const id = palette.Name.slice(10);
    if (id === 'air') continue;
    const [x, y, z] = pos as number[];
    blocks.push({ x, y, z, id, props: (palette.Properties ?? {}) as Record<string, string> });
  }
  const key = (x: number, y: number, z: number) => [x, y, z].join(',');
  const occupied = new Set(blocks.map(b => key(b.x, b.y, b.z)));
  const input = blocks.find(b => b.id === 'repeater' && b.props.facing === 'west' && !occupied.has(key(b.x - 1, b.y, b.z)));
  const output = blocks.filter(b => b.id === 'redstone_wire' && !occupied.has(key(b.x + 1, b.y, b.z)))
    .sort((a, b) => b.x - a.x)[0];
  if (!input || !output) throw Error('请在结构西端留朝东中继器输入，并在东端留红石粉输出。');
  const local = ({ x, y, z }: CircuitBlock) => ({ x: x - input.x, y: y - input.y, z: z - input.z });
  const delay = blocks.reduce((ticks, b) => ticks + (b.id === 'repeater' ? Number(b.props.delay) : 0), 0);
  return readSpatialPiece({ name, blocks: blocks.map(b => ({ ...b, ...local(b) })),
    input: local(input), output: local(output), direction: 'east', delay, dataVersion: raw.DataVersion });
}
