import { supportError } from './support.ts';
import { circuitVersion, skullData, spongeEntities, usesCopper } from './circuit-nbt.ts';
import { voices } from './catalog.js';
import { baseId, supportBlocks } from './circuit-check.ts';
import type { CircuitBlock, CircuitPlan } from './circuit.ts';
import releases from './releases.json' with { type: 'json' };

const allowed = new Set([
  'stone_button',
  ...supportBlocks,
  'redstone_wire',
  'repeater',
  'note_block',
  'player_head',
  ...voices.map((_, i) => baseId(i)),
]);

export function requireTarget(plan: CircuitPlan, gameVersion: string) {
  const release = releases.indexOf(gameVersion);
  if (release < 0 || release > releases.indexOf('1.16.5'))
    throw Error('施工导出需要已支持的 Java 1.16.5 或更新正式版。');
  const problem = supportError(plan.support ?? 'stone', gameVersion);
  if (problem) throw Error(problem);
  if ((plan.range === 'heads' || plan.range === 'extended') && gameVersion !== plan.gameVersion)
    throw Error('请按施工图的游戏版本生成配套资源包。');
  const copper = usesCopper(plan);
  if (copper && release > releases.indexOf('26.1'))
    throw Error('铜号音色需要 Java 26.1 或更新版本。');
  return copper;
}
function validate(plan: CircuitPlan, gameVersion: string) {
  const issue = plan.issues.find((i) => i.level === 'error');
  if (issue) throw Error(issue.message);
  requireTarget(plan, gameVersion);
  const { x, y, z } = plan.size;
  if (![x, y, z, x * y * z].every((v) => Number.isSafeInteger(v) && v > 0))
    throw Error('线路尺寸无效。');
  return circuitVersion(plan);
}

function state({ id, props }: CircuitBlock) {
  if (!allowed.has(id)) throw Error('不支持的施工方块。');
  const properties = Object.keys(props)
    .sort()
    .map((key) => {
      const value = props[key];
      if (typeof value !== 'string' || !/^[a-z0-9_]+$/.test(key) || !/^[a-z0-9_]+$/.test(value))
        throw Error('无效的方块状态。');
      return key + '=' + value;
    });
  return 'minecraft:' + id + (properties.length ? '[' + properties.join(',') + ']' : '');
}

/** One command per block. Keep one command in reserve for the function call. */
export function writePlacement(plan: CircuitPlan, gameVersion: string): Uint8Array {
  if (plan.blocks.length >= 65536) throw Error('放置命令过多，单次最多 65535 个方块，请分段导出。');
  validate(plan, gameVersion);
  const lines = [...plan.blocks]
    .sort((a, b) => a.y - b.y)
    .map((b) => {
      const nbt = b.id === 'player_head' ? JSON.stringify(skullData(b, plan)) : '';
      return `setblock ~${b.x} ~${b.y} ~${b.z} ${state(b)}${nbt} keep\n`;
    });
  return new TextEncoder().encode(lines.join(''));
}

// The small NBT header contains only ASCII keys and block states. BlockData
// follows directly in the result buffer, without a boxed array per voxel.
function header(plan: CircuitPlan, version: number, palette: Map<string, number>, length: number) {
  const bytes: number[] = [];
  function short(v: number) {
    bytes.push(v >>> 8, v & 255);
  }
  function int(v: number) {
    short(v >>> 16);
    short(v & 65535);
  }
  function tag(type: number, key: string) {
    if (key.length > 65535) throw Error('NBT 方块状态过长。');
    bytes.push(type);
    short(key.length);
    for (let i = 0; i < key.length; i++) bytes.push(key.charCodeAt(i));
  }
  function number(key: string, value: number) {
    tag(3, key);
    int(value);
  }
  tag(10, 'Schematic');
  number('Version', 2);
  number('DataVersion', version);
  tag(2, 'Width');
  short(plan.size.x);
  tag(2, 'Height');
  short(plan.size.y);
  tag(2, 'Length');
  short(plan.size.z);
  tag(11, 'Offset');
  int(3);
  int(0);
  int(0);
  int(0);
  number('PaletteMax', palette.size);
  tag(10, 'Palette');
  for (const [key, index] of palette) number(key, index);
  bytes.push(0);
  tag(9, 'Entities');
  bytes.push(10);
  int(0);
  const entities = spongeEntities(plan);
  const prefix = Uint8Array.from(bytes);
  bytes.length = 0;
  tag(7, 'BlockData');
  int(length);
  const result = new Uint8Array(prefix.length + entities.length + bytes.length);
  result.set(prefix);
  result.set(entities, prefix.length);
  result.set(bytes, prefix.length + entities.length);
  return result;
}

/** Sponge v2, uncompressed Java NBT. The file writer must gzip once. */
export function writeSchematic(plan: CircuitPlan, gameVersion: string): Uint8Array {
  const version = validate(plan, gameVersion);
  const { x, y, z } = plan.size;
  const volume = x * y * z;
  if (Math.max(x, y, z) > 65535 || volume > 32000000)
    throw Error('施工图尺寸过大，请缩短范围或分段导出。');

  const offset = (b: CircuitBlock) => (b.y * z + b.z) * x + b.x;
  const blocks = [...plan.blocks].sort((a, b) => offset(a) - offset(b));
  const palette = new Map([['minecraft:air', 0]]);
  let length = volume;
  const indices = blocks.map((b) => {
    const key = state(b);
    if (!palette.has(key)) palette.set(key, palette.size);
    const index = palette.get(key)!;
    for (let n = index; n >= 128; n >>>= 7) length++;
    return index;
  });
  const prefix = header(plan, version, palette, length);
  // Zero-initialization supplies every air cell and the final TAG_End.
  const bytes = new Uint8Array(prefix.length + length + 1);
  bytes.set(prefix);
  let extra = 0;
  blocks.forEach((b, i) => {
    let n = indices[i];
    let pos = prefix.length + offset(b) + extra;
    while (n >= 128) {
      bytes[pos++] = (n & 127) | 128;
      n >>>= 7;
      extra++;
    }
    bytes[pos] = n;
  });
  return bytes;
}
