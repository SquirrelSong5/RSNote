import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleProject } from '../domain/sample.js';
import { buildCircuit, writeLitematic, writeStructures } from '../domain/circuit.ts';

import type { CircuitBlock, CircuitPosition } from '../domain/circuit.ts';

type Tag = number | bigint | string | Tag[] | { [name: string]: Tag };
type State = { Name: string; Properties?: Record<string, string> };
type Projection = {
  MinecraftDataVersion: number;
  Metadata: { Name: string; TotalBlocks: number };
  Regions: { RSNote: { Size: CircuitPosition; BlockStatePalette: State[]; BlockStates: bigint[] } };
};
type Structure = {
  size: number[];
  palette: State[];
  blocks: { pos: number[]; state: number }[];
  entities: Tag[];
};

// Minimal independent reader for the emitted Java NBT tags.
function parse<T>(bytes: Uint8Array): T {
  assert.ok(bytes instanceof Uint8Array);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  const byte = () => view.getUint8(p++);
  const int = () => view.getInt32((p += 4) - 4);
  const long = () => view.getBigUint64((p += 8) - 8);
  function utf() {
    const length = view.getUint16(p);
    p += 2;
    const end = p + length;
    let value = '';
    while (p < end) {
      const c = byte();
      value += String.fromCharCode(
        c < 128
          ? c
          : c < 224
            ? ((c & 31) << 6) | (byte() & 63)
            : ((c & 15) << 12) | ((byte() & 63) << 6) | (byte() & 63),
      );
    }
    assert.equal(p, end);
    return value;
  }
  function read(type: number): Tag {
    switch (type) {
      case 3:
        return int();
      case 4:
        return long();
      case 8:
        return utf();
      case 9: {
        const item = byte();
        return Array.from({ length: int() }, () => read(item));
      }
      case 10: {
        const obj: Record<string, Tag> = {};
        for (let tag = byte(); tag; tag = byte()) obj[utf()] = read(tag);
        return obj;
      }
      case 12:
        return Array.from({ length: int() }, long);
      default:
        throw Error('Unexpected NBT tag ' + type);
    }
  }
  assert.equal(byte(), 10);
  assert.equal(utf(), '');
  const root = read(10);
  assert.equal(p, bytes.length);
  return root as T;
}
function match(b: CircuitBlock, state: State) {
  assert.equal(state.Name, 'minecraft:' + b.id);
  assert.deepEqual(state.Properties ?? {}, b.props);
}

test('新版支撑方块决定数据版本，投影和结构保留柱体方向', () => {
  const q = { ...sampleProject(), gameVersion: '26.4' };
  const p = buildCircuit(q, { support: 'calcite_pillar' });
  const projection = parse<Projection>(writeLitematic(p));
  assert.equal(projection.MinecraftDataVersion, 5136);
  const pillar = projection.Regions.RSNote.BlockStatePalette.find(
    (b) => b.Name === 'minecraft:calcite_pillar',
  );
  assert.deepEqual(pillar.Properties, { axis: 'y' });
  const tile = parse<Structure & { DataVersion: number }>(writeStructures(p)[0].bytes);
  assert.equal(tile.DataVersion, 5136);
  assert.deepEqual(tile.palette.find((b) => b.Name === pillar.Name), pillar);
});

test('投影回读每格，包括跨 long 的调色板索引和空气', () => {
  const q = sampleProject();
  q.name = '山谷 🎶\0';
  q.tracks[0].clips[0].ns[0].i = 17;
  const p = buildCircuit(q, { layout: 'snake', routing: 'track', support: 'polished_andesite' });
  const root = parse<Projection>(writeLitematic(p));
  assert.equal(root.MinecraftDataVersion, 4786);
  assert.equal(root.Metadata.Name, q.name);
  assert.equal(root.Metadata.TotalBlocks, p.blocks.length);
  const { Size, BlockStatePalette: palette, BlockStates: words } = root.Regions.RSNote;
  assert.deepEqual(Size, p.size);
  const bits = BigInt(Math.max(2, Math.ceil(Math.log2(palette.length))));
  const expected = new Map(p.blocks.map((b) => [(b.y * Size.z + b.z) * Size.x + b.x, b]));
  let buffer = 0n,
    available = 0n,
    j = 0;
  for (let i = 0; i < Size.x * Size.y * Size.z; i++) {
    if (available < bits) {
      buffer |= words[j++] << available;
      available += 64n;
    }
    const state = palette[Number(BigInt.asUintN(Number(bits), buffer))];
    if (expected.has(i)) match(expected.get(i), state);
    else assert.equal(state.Name, 'minecraft:air');
    buffer >>= bits;
    available -= bits;
  }
  assert.equal(j, words.length);
  assert.equal(buffer, 0n);
});

test('原版结构按偏移拼合，逐块核对坐标和完整属性', () => {
  for (const layout of ['snake', 'straight'] as const) {
    const p = buildCircuit(sampleProject(), {
      layout,
      routing: 'instrument',
      support: 'cobblestone',
    });
    const expected = new Map(p.blocks.map((b) => [[b.x, b.y, b.z].join(), b]));
    const tiles = writeStructures(p);
    assert.ok(tiles.length > 1);
    assert.equal(new Set(tiles.map((t) => t.name)).size, tiles.length);
    for (const { x, y, z, bytes } of tiles) {
      const { size, palette, blocks, entities } = parse<Structure>(bytes);
      assert.ok(size.every((n) => n > 0 && n <= 48));
      assert.deepEqual(entities, []);
      for (const { pos, state } of blocks) {
        assert.ok(pos.every((v, i) => v >= 0 && v < size[i]));
        const key = [x + pos[0], y + pos[1], z + pos[2]].join();
        match(expected.get(key), palette[state]);
        assert.ok(expected.delete(key));
      }
    }
    assert.equal(expected.size, 0);
  }
});
