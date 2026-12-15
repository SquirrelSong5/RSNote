import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeAnvilFixture } from './anvil-world-fixture.ts';
import type { FreeStructure, StructureBlock } from '../domain/free-structure.ts';

type Run = (args: string[], fail?: RegExp, input?: string) => any;

export function probeStructureCli(run: Run, home: string) {
  const f = (name: string) => join(home, name);
  const json = (name: string, data: unknown) => writeFileSync(f(name), JSON.stringify(data));
  const read = (name: string): FreeStructure => JSON.parse(readFileSync(f(name), 'utf8'));
  const block = (structure: FreeStructure, x: number, y: number, z: number) =>
    structure.blocks.find((value) => value.x === x && value.y === y && value.z === z);
  const at = (x: number, y: number, z: number) => ({ x, y, z });
  const schema = run(['structure', 'schema']);
  assert.equal(schema.format, 'rsnote-structure');
  assert.deepEqual(Object.keys(schema.operations), [
    'set', 'clear', 'forget', 'fill', 'replace', 'copy', 'move', 'paste', 'ports', 'timing',
  ]);

  const sample = new URL('../../docs/examples/free-structure/mechanism.json', import.meta.url);
  copyFileSync(fileURLToPath(sample), f('free-ops.json'));
  const edit = ['structure', 'edit', '--ops', f('free-ops.json'), '--origin', '0,0,0', '--data-version', '5136'];
  const preview = run([...edit, '--dry-run']);
  assert.equal(preview.structuralWrite, 'preview');
  assert.equal(preview.gameTest, 'not-run');
  assert.equal(preview.signalInference, 'not-run');
  assert.equal(preview.counts.added, 10);
  const mechanism = f('free-mechanism.json');
  const result = run([...edit, '--revision', preview.revision, '--out', mechanism]);
  assert.equal(result.outputRevision, preview.outputRevision);
  const source = run(['structure', 'inspect', mechanism]);
  assert.equal(source.revision, preview.outputRevision);
  assert.equal(source.summary.blockEntities, 1);
  assert.equal(source.summary.explicitAir, 2);
  assert.equal(block(source.structure, 1, 2, 0)?.id, 'minecraft:piston');
  assert.equal(block(source.structure, 2, 1, 0)?.props.mode, 'subtract');
  assert.equal(block(source.structure, 3, 2, 1)?.id, 'minecraft:observer');
  const barrel = run(['structure', 'inspect', mechanism, '--at', '2,3,1']).block;
  assert.equal(barrel.nbt.value.LootTableSeed.value, '9223372036854775807');
  assert.deepEqual(barrel.nbt.value.Items, schema.nbt.example.value.Items);
  run([...edit, '--out', mechanism], /已存在/);
  run(['structure', 'edit', mechanism, '--ops', f('free-ops.json'), '--revision', 'stale', '--dry-run'], /版本已变化/);
  json('free-conflict.json', [{ op: 'copy', from: at(0, 0, 0), to: at(0, 0, 0), at: at(1, 0, 0) }]);
  const conflict = run(['structure', 'edit', mechanism, '--ops', f('free-conflict.json'), '--dry-run'], /占用/);
  assert.equal(conflict.code, 'placement-conflict');
  assert.deepEqual(conflict.position, at(1, 0, 0));

  const nbt = f('free-mechanism.nbt');
  run(['structure', 'export', mechanism, '--out', nbt]);
  assert.equal(readFileSync(nbt).readUInt16BE(0), 0x1f8b);
  assert.deepEqual(run(['structure', 'inspect', nbt, '--at', '2,3,1']).block, barrel);
  run(['layout', 'import-structure', nbt, '--out', f('free-old.json')], /方块实体|未支持|端留/);
  assert.ok(!existsSync(f('free-old.json')));
  const oldPorts = [
    { x: 0, y: 1, z: 0, id: 'minecraft:repeater', props: { facing: 'west', delay: '2', locked: 'false', powered: 'false' } },
    { x: 1, y: 1, z: 0, id: 'minecraft:redstone_wire', props: { east: 'side', west: 'side', north: 'none', south: 'none', power: '0' } },
  ];
  const devices = source.structure.blocks.filter((entry: StructureBlock) => /:(observer|piston|comparator)$/.test(entry.id));
  for (const [index, device] of devices.slice(0, 3).entries()) {
    json('free-old-device.json', { ...source.structure, blocks: [...oldPorts, { ...device, x: 3, y: 3, z: 1 }] });
    const template = f(`free-old-device-${index}.nbt`);
    run(['structure', 'export', f('free-old-device.json'), '--out', template]);
    run(['layout', 'import-structure', template], /模块含有未支持的方块/);
    assert.equal(run(['structure', 'inspect', template, '--at', '3,3,1']).block.id, device.id);
  }

  json('free-paste.json', [{ op: 'paste', file: 'free-mechanism.nbt', at: at(-17, 0, -16) }]);
  const shifted = f('free-shifted.json');
  run(['structure', 'edit', '--ops', f('free-paste.json'), '--out', shifted]);
  const shiftedStructure = read('free-shifted.json');
  assert.equal(shiftedStructure.dataVersion, 5136);
  assert.equal(block(shiftedStructure, -17, 1, -16)?.props.facing, 'east');
  const shiftedNbt = f('free-shifted.nbt');
  run(['structure', 'export', shifted, '--out', shiftedNbt]);
  assert.equal(run(['structure', 'inspect', shiftedNbt, '--at', '-17,1,-16']).block.id, 'minecraft:observer');

  const active = JSON.stringify([{ op: 'set', blocks: [{ x: 4, y: 0, z: 0, id: 'minecraft:command_block' }] }]);
  const activeEdit = ['structure', 'edit', '--ops', '-', '--data-version', '5136'];
  const activePreview = run([...activeEdit, '--dry-run'], undefined, active);
  assert.equal(activePreview.summary.activeContent.length, 1);
  const activeJson = f('free-active.json');
  run([...activeEdit, '--out', activeJson], /主动内容/, active);
  assert.ok(!existsSync(activeJson));
  run([...activeEdit, '--allow-active', '--out', activeJson], undefined, active);
  const activeNbt = f('free-active.nbt');
  run(['structure', 'export', activeJson, '--out', activeNbt], /主动内容/);
  run(['structure', 'export', activeJson, '--allow-active', '--out', activeNbt]);

  const original = makeAnvilFixture(f('free-source-world'), { modern: true });
  const regions = readdirSync(original.region);
  const before = new Map(regions.map((name) => [name, readFileSync(join(original.region, name))]));
  const boundaries = ['--from', '-17,0,-16', '--to', '-14,3,-14'];
  const readSource = ['structure', 'world-read', original.world, ...boundaries];
  run([...readSource, '--include-air', '--out', f('free-original-selection.json')]);
  const originalSelection = read('free-original-selection.json');
  assert.equal(originalSelection.blocks.length, 48);
  assert.equal(block(originalSelection, 1, 0, 0)?.id, 'minecraft:chest');
  assert.equal(block(originalSelection, 1, 0, 0)?.nbt?.value.Items.type, 'list');

  json('free-map.json', { 'minecraft:smooth_stone': { id: 'minecraft:polished_andesite', props: {} } });
  const target = f('free-copy-world');
  const write = ['structure', 'world-write', original.world, mechanism, '--at', '-17,0,-16',
    '--dimension', 'minecraft:overworld', '--map', f('free-map.json')];
  const denied = run([...write, '--dry-run']);
  assert.equal(denied.conflicts.length, 1);
  const { before: occupied, after } = denied.conflicts[0];
  assert.equal(occupied.id, 'minecraft:chest');
  assert.equal(after.id, 'minecraft:polished_andesite');
  run([...write, '--out', target], /overwrite|conflict|冲突/i);
  assert.ok(!existsSync(target));
  const draft = run([...write, '--overwrite', '--dry-run']);
  assert.equal(draft.blocked.length, 0);
  assert.match(draft.fingerprint, /^[0-9a-f]{64}$/);
  run([...write, '--overwrite', '--revision', 'stale', '--out', target], /fingerprint|changed|revision|变化/i);
  assert.ok(!existsSync(target));
  const placed = run([...write, '--overwrite', '--revision', draft.fingerprint, '--out', target]);
  assert.ok(placed.verified);
  assert.equal(placed.structuralWrite, 'verified');
  assert.equal(placed.signalInference, 'not-run');
  assert.equal(placed.gameTest, 'not-run');
  run([...write, '--overwrite', '--out', target], /existing|exists|already|存在/i);
  const selection = run(['structure', 'world-read', target, ...boundaries]).structure as FreeStructure;
  assert.equal(block(selection, 0, 1, 0)?.id, 'minecraft:observer');
  assert.equal(block(selection, 1, 2, 0)?.id, 'minecraft:piston');
  assert.equal(block(selection, 2, 1, 0)?.id, 'minecraft:comparator');
  assert.equal(block(selection, 2, 3, 1)?.nbt?.value.LootTableSeed.type, 'long');
  assert.equal((block(selection, 2, 3, 1)?.nbt?.value.LootTableSeed as { value: unknown }).value, '9223372036854775807');
  assert.equal(block(selection, 1, 0, 0)?.id, 'minecraft:polished_andesite');

  const activeWrite = ['structure', 'world-write', original.world, activeJson, '--at', '-17,0,-16'];
  assert.ok(run([...activeWrite, '--dry-run']).blocked.length);
  run([...activeWrite, '--out', f('free-active-world')], /active|主动/i);
  assert.ok(!existsSync(f('free-active-world')));
  run([...activeWrite, '--allow-active', '--out', f('free-active-world')]);

  const missing = ['structure', 'world-write', original.world, mechanism, '--at', '512,0,512'];
  run([...missing, '--dry-run'], /missing generated chunk/i);
  const createChunk = [...missing, '--create-empty-chunks'];
  const chunkPreview = run([...createChunk, '--dry-run']);
  assert.deepEqual(chunkPreview.createdChunks, [{ x: 32, z: 32 }]);
  assert.ok(chunkPreview.warnings.some((warning: string) => /empty terrain/i.test(warning)));
  run([...createChunk, '--revision', chunkPreview.fingerprint, '--out', f('free-new-chunk-world')]);
  assert.equal(run(['structure', 'world-read', f('free-new-chunk-world'), '--from', '512,1,512', '--to', '512,1,512']).structure.blocks[0].id, 'minecraft:observer');
  assert.ok(!existsSync(join(original.region, 'r.1.1.mca')));

  json('free-clear.json', [{ op: 'clear', positions: [at(0, 0, 0)] }]);
  const cleared = f('free-cleared.json');
  run(['structure', 'world-read', original.world, '--from', '-16,0,-16', '--to', '-16,0,-16', '--out', f('free-chest.json')]);
  run(['structure', 'edit', f('free-chest.json'), '--ops', f('free-clear.json'), '--out', cleared]);
  const remove = (volume: string) => ['structure', 'world-write', original.world, volume, '--at', '-16,0,-16'];
  assert.equal(run([...remove(cleared), '--dry-run']).conflicts[0].after.id, 'minecraft:air');
  run([...remove(cleared), '--overwrite', '--out', f('free-cleared-world')]);
  assert.deepEqual(run(['structure', 'world-read', f('free-cleared-world'), '--from', '-16,0,-16', '--to', '-16,0,-16']).structure.blocks, []);
  run(['structure', 'edit', cleared, '--ops', '-', '--out', f('free-unlisted.json')], undefined,
    JSON.stringify([{ op: 'forget', positions: [at(0, 0, 0)] }]));
  assert.deepEqual(read('free-unlisted.json').blocks, []);
  assert.deepEqual(run(readSource).structure.blocks.map((item: StructureBlock) => item.id), ['minecraft:chest']);
  for (const [name, data] of before) assert.deepEqual(readFileSync(join(original.region, name)), data);
  assert.deepEqual(readFileSync(join(target, 'other.dat')), readFileSync(join(original.world, 'other.dat')));
}
