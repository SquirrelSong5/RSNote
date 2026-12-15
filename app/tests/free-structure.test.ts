import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync, gunzipSync } from 'node:zlib';
import { buildCircuit, writeStructures, type CircuitProject } from '../domain/circuit.ts';
import { readFreeStructureNBT, writeFreeStructureNBT } from '../domain/free-structure-nbt.ts';
import { freeStructureFromCircuit, freeStructureFromSpatialPiece } from '../domain/free-structure-score.ts';
import { assertActiveContentAllowed, createFreeStructure, editFreeStructure, inspectFreeStructure,
  readFreeStructure, StructureError, structureKey, type FreeStructure } from '../domain/free-structure.ts';
import { readNbt, writeNbt, type NbtCompound } from '../domain/typed-nbt.ts';
import { layoutLibrary } from '../native/layout-library.ts';

const example = readFreeStructure(JSON.parse(readFileSync(
  new URL('../../docs/examples/free-structure/portable.json', import.meta.url), 'utf8')));
const at = (x: number, y = 0, z = 0) => ({ x, y, z });
const byCell = (structure: FreeStructure) => new Map(structure.blocks.map(b => [structureKey(b), b]));
const home = (t: import('node:test').TestContext) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-structure-')), initial = process.env.RSNOTE_PROFILE;
  process.env.RSNOTE_PROFILE = dir;
  t.after(() => {
    if (initial === undefined) delete process.env.RSNOTE_PROFILE;
    else process.env.RSNOTE_PROFILE = initial;
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

test('非平面机关穿过 Java gzip NBT 与结构库，保留负坐标、显式空气及带物品的类型标签', t => {
  const dir = home(t), output = join(dir, 'mechanism.nbt');
  writeFileSync(output, gzipSync(writeFreeStructureNBT(example)));
  const bytes = gunzipSync(readFileSync(output)), { tag } = readNbt(bytes);
  assert.deepEqual(tag.value.size, { type: 'list', element: 'int',
    value: [5, 4, 3].map(value => ({ type: 'int', value })) });
  const rebuilt = readFreeStructureNBT(bytes);
  assert.deepEqual(rebuilt, example);
  assert.deepEqual(writeFreeStructureNBT(rebuilt), Uint8Array.from(bytes));
  assert.equal(byCell(rebuilt).get('-4,1,-1').id, 'minecraft:air');
  assert.ok(!byCell(rebuilt).has('-4,1,0'));
  const report = inspectFreeStructure(rebuilt);
  assert.equal(report.timing, 'unverified');
  assert.equal(report.explicitAir, 1);
  assert.equal(report.blockEntities, 1);
  assert.deepEqual(report.activeContent, []);

  const saved = layoutLibrary({ action: 'save', name: '机关', structure: rebuilt });
  const copied = layoutLibrary({ action: 'save-as', name: '机关', target: '另一份', revision: saved.revision });
  assert.deepEqual(copied.entries.map(e => e.structure), [example, example]);
  assert.deepEqual(layoutLibrary({ action: 'list' }), copied);
});

test('编辑批次区分填充、显式清空和省略，重叠移动、稀疏粘贴及冲突都保留原意', () => {
  const input = editFreeStructure(createFreeStructure(), [
    { op: 'fill', from: at(1), to: at(0), block: { id: 'stone' } },
    { op: 'replace', match: { id: 'stone' }, block: { id: 'example:vertical/custom', props: { phase: 'new' } } },
    { op: 'ports', ports: [{ ...at(0), name: 'a', kind: 'anchor' }] },
    { op: 'ports', append: true, ports: [{ ...at(2, 3), name: 'b', kind: 'output' }] },
    { op: 'clear', positions: [at(5)] },
  ]);
  assert.throws(() => editFreeStructure(input, [
    { op: 'clear', positions: [at(8)] },
    { op: 'copy', from: at(0), to: at(1), at: at(5) },
  ]), e => e instanceof StructureError && e.code === 'placement-conflict' &&
    e.operation === 1 && structureKey(e.position) === '5,0,0');
  assert.equal(byCell(input).has('8,0,0'), false);
  const moved = editFreeStructure(input, [
    { op: 'move', from: at(0), to: at(1), at: at(1) },
    { op: 'copy', from: at(1), to: at(2), at: at(20, -800, 1200) },
    { op: 'forget', positions: [at(5)] },
    { op: 'paste', structure: example, at: at(30, 10, 4), origin: at(-4, -1, -1) },
  ]);
  const cells = byCell(moved);
  assert.equal(cells.get('0,0,0').id, 'minecraft:air');
  assert.equal(cells.get('1,0,0').id, 'example:vertical/custom');
  assert.equal(cells.get('2,0,0').id, 'example:vertical/custom');
  assert.equal(cells.get('20,-800,1200').props.phase, 'new');
  assert.equal(cells.get('30,11,4').id, 'minecraft:slime_block');
  assert.equal(cells.has('31,11,4'), false);
  assert.equal(cells.has('5,0,0'), false);
  assert.ok(moved.ports.some(p => p.name === 'a.2' && p.x === 20));
  assert.equal(moved.dataVersion, example.dataVersion);

  const chain = editFreeStructure(input, [
    { op: 'set', blocks: [{ ...at(2), id: 'stone' }] },
    { op: 'move', from: at(0), to: at(1), at: at(1), conflict: 'skip' },
  ]);
  assert.equal(byCell(chain).get('0,0,0').id, 'example:vertical/custom');
  assert.equal(byCell(chain).get('2,0,0').id, 'minecraft:stone');
  assert.throws(() => editFreeStructure(input, [{ op: 'set', blocks: [
    { ...at(1), id: 'stone' }, { ...at(1), id: 'air' },
  ] }]), e => e instanceof StructureError && e.code === 'duplicate-block');
});

test('稀疏 JSON 允许相距极远的坐标，Java 范围检查仅在导出时应用', () => {
  const first = at(Number.MIN_SAFE_INTEGER, 2, 7), last = at(Number.MAX_SAFE_INTEGER, 2, 7);
  const sparse = editFreeStructure(createFreeStructure(), [
    { op: 'set', blocks: [{ ...first, id: 'test:one/two' }, { ...last, id: 'minecraft:air' }] },
  ]);
  assert.deepEqual(inspectFreeStructure(sparse).bounds, { min: first, max: last });
  assert.throws(() => writeFreeStructureNBT(sparse, { dataVersion: 4554 }), /跨度/);
  assert.throws(() => editFreeStructure(sparse, [{ op: 'clear', from: first, to: last }]), /密集编辑/);
  const singleton = editFreeStructure(sparse, [{ op: 'forget', positions: [first] }]);
  assert.deepEqual(readFreeStructureNBT(writeFreeStructureNBT(singleton, { dataVersion: 4554 })),
    { ...singleton, dataVersion: 4554 });
});

test('主动内容可保存在结构数据和库中，交付 Java NBT 时需明确许可', t => {
  home(t);
  const command = editFreeStructure(example, [{ op: 'set', blocks: [{ ...at(0), id: 'minecraft:command_block',
    nbt: { type: 'compound', value: { Command: { type: 'string', value: 'say synthetic test' } } } }] }]);
  assert.equal(inspectFreeStructure(command).activeContent.length, 1);
  assert.equal(layoutLibrary({ action: 'save', name: '待审机关', structure: command }).entries.length, 1);
  assert.throws(() => assertActiveContentAllowed(command), /主动内容/);
  assert.throws(() => writeFreeStructureNBT(command), /主动内容/);
  assert.deepEqual(readFreeStructureNBT(writeFreeStructureNBT(command, { allowActive: true })), command);
  const sign = editFreeStructure(createFreeStructure(), [{ op: 'set', blocks: [{ ...at(1), id: 'oak_sign',
    nbt: { type: 'compound', value: {
      Text1: { type: 'string', value: '{"text":"test","clickEvent":{"\\u0061ction":"run_command","value":"/say test"}}' },
    } } }] }]);
  assert.equal(inspectFreeStructure(sign).activeContent.length, 1);
});

test('二进制 NBT 区分根名称、空列表元素类型、长整数与浮点原始 NaN', () => {
  const root: NbtCompound = { type: 'compound', value: {
    float: { type: 'float', value: '0x7f800001' },
    double: { type: 'double', value: '0x8000000000000000' },
    list: { type: 'list', element: 'string', value: [] },
    long: { type: 'long', value: '-9223372036854775808' },
  } };
  const bytes = writeNbt(root, 'm\u0000🎵');
  assert.deepEqual([...bytes.subarray(0, 12)], [10, 0, 9, 109, 192, 128, 237, 160, 188, 237, 190, 181]);
  assert.deepEqual(readNbt(bytes), { name: 'm\u0000🎵', tag: root });
  assert.throws(() => readNbt(bytes.subarray(0, -1)), /truncated/);
  assert.throws(() => writeNbt({ type: 'compound', value: { x: { type: 'long', value: '9223372036854775808' } } }), /range/);
});

function score(name: string, t: number, k: number): CircuitProject {
  return { name, gameVersion: '26.1.2',
    tracks: [{ clips: [{ a: 0, b: 32, ns: [{ id: name + '-note', t, i: 0, k, a: 1,
      tail: { kind: 'repeat', ticks: 6, step: 2 } }] }] }] };
}

test('两首乐曲分别复用同一机关，用触发坐标替换并附接，延音刻和头颅保真', t => {
  home(t);
  layoutLibrary({ action: 'save', name: '可复用机关', structure: example });
  const source = layoutLibrary({ action: 'list' }).entries[0].structure;
  for (const q of [score('song-a', 4, 11), score('song-b', 17, 16)]) {
    const plan = buildCircuit(q, { range: 'heads' });
    assert.deepEqual(plan.issues.filter(i => i.level === 'error'), []);
    const structure = freeStructureFromCircuit(plan);
    const notes = structure.ports.filter(p => p.kind === 'note');
    assert.deepEqual(notes.map(p => p.tick), [q.tracks[0].clips[0].ns[0].t, ...[2, 4].map(d => q.tracks[0].clips[0].ns[0].t + d)]);
    assert.ok(notes.every(p => p.noteId === q.name + '-note' && p.track === 0));
    const first = notes[0], attach = at(first.x, first.y + 5, first.z);
    const modified = editFreeStructure(structure, [
      { op: 'set', blocks: [{ ...at(first.x, first.y, first.z), id: 'minecraft:redstone_wire', props: { power: '0' } }] },
      { op: 'paste', structure: source, at: attach, origin: at(-4, -1, -1) },
    ]);
    const restored = readFreeStructureNBT(writeFreeStructureNBT(modified));
    const b = byCell(restored);
    assert.equal(b.get(structureKey(first)).id, 'minecraft:redstone_wire');
    assert.equal(b.get(structureKey(attach)).id, 'minecraft:sticky_piston');
    assert.deepEqual(restored.ports.filter(p => p.kind === 'note'), notes);
    const originalHead = readFreeStructureNBT(writeStructures(plan)[0].bytes).blocks.find(block => block.id === 'minecraft:player_head');
    assert.deepEqual(b.get(structureKey(originalHead)).nbt, originalHead.nbt);
    assert.equal(inspectFreeStructure(restored).timing, 'unverified');
  }
});

test('旧版 Java 蓝图的单调色板可以直接转成自由结构', () => {
  const plan = buildCircuit(score('existing', 1, 12));
  const bytes = writeStructures(plan)[0].bytes;
  const template = readFreeStructureNBT(bytes);
  assert.equal(template.blocks.length, plan.blocks.length);
  assert.equal(template.ports, undefined);
  const oldPiece = { name: '旧自制模块', blocks: [{ ...at(1), id: 'redstone_wire', props: {} }],
    input: at(0), output: at(1), delay: 1, direction: 'east' as const, dataVersion: 2586 };
  const converted = freeStructureFromSpatialPiece(oldPiece);
  assert.deepEqual(converted.ports.map(p => [p.kind, p.tick]), [['input', 0], ['output', 1]]);
  assert.deepEqual(converted.blocks, [{ ...at(1), id: 'minecraft:redstone_wire', props: {} }]);
});
