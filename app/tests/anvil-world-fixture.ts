import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { packChunk, packRegion, regionSlot, type Region } from '../native/anvil-region.ts';
import { writeNbt, type NbtCompound, type NbtTag } from '../domain/typed-nbt.ts';

export const tag = {
  compound: (value: NbtCompound['value']): NbtCompound => ({ type: 'compound', value }),
  int: (value: number): NbtTag => ({ type: 'int', value }),
  byte: (value: number): NbtTag => ({ type: 'byte', value }),
  string: (value: string): NbtTag => ({ type: 'string', value }),
  list: (value: NbtCompound[]): NbtTag => ({ type: 'list', element: 'compound', value }),
};

export function makeAnvilFixture(world: string, { modern = false, version = 5136 } = {}) {
  mkdirSync(world);
  const dimension = modern ? join(world, 'dimensions', 'minecraft', 'overworld') : world;
  const region = join(dimension, 'region');
  mkdirSync(region, { recursive: true });
  writeFileSync(join(world, 'level.dat'), gzipSync(writeNbt(tag.compound({
    Data: tag.compound({ DataVersion: tag.int(version), LevelName: tag.string('RSNote isolated fixture') }),
  }))));
  writeFileSync(join(world, 'other.dat'), 'untouched world data');
  const regions = new Map<number, Region>();
  for (const x of [-33, -32, -17, -16, -2, -1, 0, 1]) {
    const regionX = x >> 5;
    const entries = regions.get(regionX) ?? new Map();
    regions.set(regionX, entries);
    for (const z of [-1, 0]) {
      const fixtureEntity = x === -1 && z === -1;
      const palette = ['air', 'stone', 'chest'].map(id => tag.compound({ Name: tag.string('minecraft:' + id) }));
      const data = Array<string>(256).fill('0');
      data[0] = fixtureEntity ? '2' : '1';
      const targetTick = tag.compound({ x: tag.int(x * 16), y: tag.int(0), z: tag.int(z * 16), t: tag.int(4) });
      const remainingTick = tag.compound({ x: tag.int(x * 16 + 2), y: tag.int(0), z: tag.int(z * 16), t: tag.int(8) });
      const section = (y: number) => tag.compound({
        Y: tag.byte(y), block_states: tag.compound(y === 0
          ? { palette: tag.list(palette), data: { type: 'longArray', value: data } }
          : { palette: tag.list([palette[0]]) }),
        biomes: tag.compound({ palette: { type: 'list', element: 'string', value: [tag.string('minecraft:plains')] } }),
        SkyLight: { type: 'byteArray', value: Array(2048).fill(-1) },
      });
      entries.set(regionSlot(x, z), packChunk(tag.compound({
        xPos: tag.int(x), zPos: tag.int(z), yPos: tag.int(-1), DataVersion: tag.int(version),
        Status: tag.string('minecraft:full'), sections: tag.list([-1, 0, 1, 2].map(section)),
        isLightOn: tag.byte(1), block_ticks: tag.list([targetTick, remainingTick]), fluid_ticks: tag.list([]),
        Heightmaps: tag.compound({ WORLD_SURFACE: { type: 'longArray', value: ['0'] }, unknownMap: tag.int(42) }),
        unknownField: { type: 'double', value: '0x7ff8000000000001' },
        block_entities: tag.list(fixtureEntity ? [tag.compound({
          id: tag.string('minecraft:chest'), x: targetTick.value.x, y: targetTick.value.y, z: targetTick.value.z,
          Items: tag.list([tag.compound({
            id: tag.string('minecraft:stone'), Slot: tag.byte(0),
            components: tag.compound({ 'minecraft:custom_data': tag.compound({
              huge: { type: 'long', value: '9007199254740993' }, string: tag.string('a\u0000🪨'),
            }) }),
          })]),
        })] : []),
      }), 'fixture', 123));
    }
  }
  // Write Z=-1 and Z=0 to separate region files.
  for (const [x, entries] of regions) for (const z of [-1, 0]) {
    const selected: Region = new Map([...entries].filter(([slot]) => slot >> 5 === (z & 31)));
    writeFileSync(join(region, `r.${x}.${z}.mca`), packRegion(selected));
  }
  return { world, dimension, region };
}
