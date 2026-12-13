import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, clip, note } from '../domain/score.js';
import { buildCircuit, checkCircuit, writeLitematic, writeStructures } from '../domain/circuit.ts';
import { writeSchematic, writePlacement } from '../domain/schematic.ts';
import { supportBlocks, supportError, supportsFor } from '../domain/support.ts';
import releases from '../domain/releases.json' with { type: 'json' };

test('Java support release boundaries, unsafe blocks and unversioned projects', () => {
  assert.equal(new Set(supportBlocks).size, supportBlocks.length);
  for (const id of [
    'sand',
    'red_sand',
    'gravel',
    'white_concrete_powder',
    'anvil',
    'glass',
    'glowstone',
    'ice',
    'oak_slab',
    'redstone_block',
    'target',
    'tnt',
    'piston',
    'observer',
    'copper_bulb',
    'honey_block',
    'chest',
    'repeater',
    'note_block',
  ])
    assert.ok(supportError(id, '26.4'), id);
  for (const [id, since] of Object.entries({
    honeycomb_block: '1.15',
    blackstone: '1.16',
    deepslate: '1.17',
    mud_bricks: '1.19',
    cherry_planks: '1.20',
    tuff_bricks: '1.21',
    pale_oak_log: '1.21.4',
    sulfur: '26.2',
    poplar_planks: '26.3',
    calcite_pillar: '26.4',
  })) {
    assert.ok(supportError(id));
    for (const [i, version] of releases.entries())
      assert.equal(
        supportsFor(version).some((b) => b.id === id),
        i <= releases.indexOf(since),
        id + ' ' + version,
      );
  }
  assert.ok(supportsFor().some((b) => b.id === 'bricks'));
});
test('fixed states survive placement and both NBT writers, waxed supports do not require trumpet instruments', () => {
  const q = { ...blank(), gameVersion: '1.17' };
  q.tracks[0].clips = [clip(0, 12, [note(1, 10, 12), note(5, 8, 10)])];
  for (const [support, expected] of [
    ['hay_block', 'axis=y'],
    ['white_glazed_terracotta', 'facing=north'],
    ['redstone_ore', 'lit=false'],
    ['waxed_copper_block', ''],
  ]) {
    const p = buildCircuit(q, { support });
    assert.deepEqual(checkCircuit(p), []);
    const data = new TextDecoder().decode(writePlacement(p, q.gameVersion));
    assert.ok(data.includes('minecraft:' + support + (expected ? '[' + expected + ']' : '')));
    assert.ok(data.includes('minecraft:hay_block[axis=y]'));
    assert.ok(data.includes('minecraft:sand'));
    assert.ok(writeSchematic(p, q.gameVersion).length);
    assert.ok(writeStructures(p).length);
    assert.ok(writeLitematic(p).length);
    if (support === 'waxed_copper_block') assert.throws(() => writePlacement(p, '1.16.5'), /1\.17/);
    p.blocks.find((b) => b.id === support && b.y === 2).props.axis = 'x';
    assert.ok(checkCircuit(p).some((i) => i.message.includes('状态错误')));
    assert.throws(() => writeLitematic(p));
  }
});
