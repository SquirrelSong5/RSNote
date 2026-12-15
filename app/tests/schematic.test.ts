import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCircuit, type CircuitBlock } from '../domain/circuit.ts';
import { writePlacement, writeSchematic } from '../domain/schematic.ts';

function circuit(count = 10, support = 'stone') {
  const ns = Array.from({ length: count }, (_, t) => ({
    id: String(t),
    t,
    i: t % 20,
    k: t % 25,
    a: 1,
  }));
  return buildCircuit(
    { name: '测试\nsay unsafe', tracks: [{ clips: [{ a: 0, b: count, ns }] }] },
    { layout: 'snake', width: 24, support },
  );
}

function state(b: CircuitBlock) {
  const props = Object.entries(b.props)
    .map(([k, v]) => k + '=' + v)
    .sort();
  return 'minecraft:' + b.id + (props.length ? '[' + props.join(',') + ']' : '');
}

// Read raw NBT by tag type independently of the writer's field ordering.
function read(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let p = 0;
  const byte = () => view.getUint8(p++);
  const short = () => view.getUint16((p += 2) - 2);
  const int = () => view.getInt32((p += 4) - 4);
  function take(n: number) {
    return bytes.slice(p, (p += n));
  }
  const utf = () => new TextDecoder().decode(take(short()));
  function compound() {
    const obj: Record<string, unknown> = {};
    for (let tag = byte(); tag; tag = byte()) {
      const name = utf();
      switch (tag) {
        case 2:
          obj[name] = short();
          break;
        case 3:
          obj[name] = int();
          break;
        case 7:
          obj[name] = take(int());
          break;
        case 8:
          obj[name] = utf();
          break;
        case 9:
          assert.equal(byte(), 10);
          obj[name] = Array.from({ length: int() }, compound);
          break;
        case 10:
          obj[name] = compound();
          break;
        case 11:
          obj[name] = Array.from({ length: int() }, int);
          break;
        default:
          assert.fail('Unexpected tag ' + tag);
      }
    }
    return obj;
  }
  assert.equal(byte(), 10);
  assert.equal(utf(), 'Schematic');
  const root = compound();
  assert.equal(p, bytes.length);
  return root;
}

test('Sponge v2 与放置命令保存头颅坐标和方块实体字段', () => {
  const ns = [{ id: 'n', i: 0, k: 12, t: 0, a: 1 }];
  for (const gameVersion of ['1.20', '1.20.1', '1.20.2', '1.20.5', '26.1.2']) {
    const plan = buildCircuit(
      { gameVersion, name: '测试', tracks: [{ clips: [{ a: 0, b: 2, ns }] }] },
      { range: 'heads' },
    );
    const { x, y, z } = plan.blocks.find((b) => b.id === 'player_head');
    const nbt = {
      note_block_sound: 'rsnote:note.harp.66',
      ...(gameVersion === '26.1.2' ? { profile: { texture: 'rsnote:module/n/harp' } } : {}),
    };
    const root = read(writeSchematic(plan, gameVersion));
    assert.deepEqual(root.BlockEntities, [{ Id: 'minecraft:skull', Pos: [x, y, z], ...nbt }]);
    const line = new TextDecoder()
      .decode(writePlacement(plan, gameVersion))
      .trimEnd()
      .split('\n')
      .at(-1);
    const powered = ['1.20', '1.20.1'].includes(gameVersion) ? '' : 'powered=false,';
    assert.equal(
      line,
      `setblock ~${x} ~${y} ~${z} minecraft:player_head[${powered}rotation=0]${JSON.stringify(nbt)} keep`,
    );
  }
});

test('Sponge v2 逐格回读所有音色、空气和多字节 VarInt', () => {
  const plan = circuit(160, 'smooth_stone');
  const original = structuredClone(plan);
  const root = read(writeSchematic(plan, '26.1.2'));
  assert.equal(root.Version, 2);
  assert.equal(root.DataVersion, 4786);
  assert.equal(read(writeSchematic(circuit(), '1.16.5')).DataVersion, 2586);
  assert.deepEqual([root.Width, root.Height, root.Length], [plan.size.x, plan.size.y, plan.size.z]);
  assert.deepEqual(root.Offset, [0, 0, 0]);
  const palette: string[] = [];
  for (const [s, id] of Object.entries(root.Palette as Record<string, number>)) palette[id] = s;
  assert.equal(palette.length, root.PaletteMax);
  assert.equal(palette[0], 'minecraft:air');
  assert.ok(palette.length > 128);
  const { x, y, z } = plan.size;
  const expected = new Map(plan.blocks.map((b) => [b.x + b.z * x + b.y * x * z, state(b)]));
  const data = root.BlockData as Uint8Array;
  let p = 0;
  for (let j = 0; j < x * y * z; j++) {
    let index = 0,
      shift = 0,
      b;
    do {
      assert.ok(p < data.length);
      b = data[p++];
      index |= (b & 127) << shift;
      shift += 7;
    } while (b & 128);
    assert.equal(palette[index], expected.get(j) ?? 'minecraft:air');
  }
  assert.equal(p, data.length);
  assert.deepEqual(plan, original);
});

test('放置函数逐格匹配，底层优先，只在空气中放置，不插入工程名', () => {
  const plan = circuit(40, 'stone_bricks');
  plan.blocks.reverse();
  const original = structuredClone(plan);
  const lines = new TextDecoder().decode(writePlacement(plan, '26.1')).trimEnd().split('\n');
  const remaining = new Map(plan.blocks.map((b) => [[b.x, b.y, b.z].join(','), state(b)]));
  let last = 0;
  for (const line of lines) {
    const match = /^setblock ~(\d+) ~(\d+) ~(\d+) (minecraft:[^ ]+) keep$/.exec(line);
    assert.ok(match);
    const [, x, y, z, block] = match;
    assert.ok(Number(y) >= last);
    last = Number(y);
    const key = [x, y, z].join(',');
    assert.equal(block, remaining.get(key));
    assert.ok(remaining.delete(key));
  }
  assert.equal(remaining.size, 0);
  assert.deepEqual(plan, original);
});

test('拒绝不兼容版本、错误线路、注入、过大包围盒或命令链', () => {
  for (const write of [writeSchematic, writePlacement]) {
    assert.throws(() => write(circuit(), '1.15.2'), /1.16.5/);
    assert.throws(() => write(circuit(), 'unknown'), /正式版/);
    assert.throws(() => write(circuit(20), '1.21.11'), /铜号/);
    assert.throws(() => write(circuit(0), '26.1'), /触发/);
    assert.throws(() => write(circuit(10, 'redstone_block'), '26.1'), /支撑/);
    const altered = circuit(10, 'bricks');
    altered.blocks[0].id = 'glass';
    assert.throws(() => write(altered, '26.1'), /支撑/);
    const p = circuit();
    p.blocks[0].props.extra = 'x\nsay unsafe';
    assert.throws(() => write(p, '26.1'), /状态/);
    p.blocks.push(p.blocks[0]);
    assert.throws(() => write(p, '26.1'), /重叠/);
  }
  const p = circuit();
  p.size.x = 65536;
  assert.throws(() => writeSchematic(p, '26.1'), /尺寸/);
  p.size.x = p.size.z = 5000;
  assert.throws(() => writeSchematic(p, '26.1'), /尺寸/);
  p.blocks = Array(65536).fill(p.blocks[0]);
  assert.throws(() => writePlacement(p, '26.1'), /命令/);
});
