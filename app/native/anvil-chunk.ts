import type { StructureBlock } from '../domain/free-structure.ts';
import type { NbtCompound, NbtTag } from '../domain/typed-nbt.ts';

export type Point = { x: number; y: number; z: number };
type State = Pick<StructureBlock, 'id' | 'props'>;
type PaletteEntry = { tag: NbtCompound; state: State };
type Section = { tag: NbtCompound; palette: PaletteEntry[]; indexes: Uint16Array; dirty: boolean;
  lookup?: Map<string, number> };
export const minChunkVersion = 2860;
export const maxChunkVersion = 5136;
const air: State = { id: 'minecraft:air', props: {} };
export const pointKey = ({ x, y, z }: Point) => `${x},${y},${z}`;
const indexAt = ({ x, y, z }: Point) => ((y & 15) << 8) | ((z & 15) << 4) | (x & 15);
export const stateKey = ({ id, props }: State) => JSON.stringify([id, Object.entries(props).sort()]);
export const str = (tag: NbtTag | undefined) => tag?.type === 'string' ? tag.value : undefined;
export const int = (tag: NbtTag | undefined) => tag?.type === 'int' ? tag.value : undefined;

export function compounds(tag: NbtTag | undefined, field: string): NbtCompound[] {
  if (tag?.type === 'list' && (tag.element === 'compound' || !tag.value.length)) return tag.value as NbtCompound[];
  throw Error(`Invalid Anvil compound list ${field}`);
}

function entityPosition({ value }: NbtCompound): Point {
  const x = int(value.x), y = int(value.y), z = int(value.z);
  if (x === undefined || y === undefined || z === undefined) throw Error('Invalid Anvil block entity or tick coordinates');
  return { x, y, z };
}

function stateTag(state: State): NbtCompound {
  const value: NbtCompound['value'] = { Name: { type: 'string', value: state.id } };
  if (Object.keys(state.props).length) value.Properties = {
    type: 'compound', value: Object.fromEntries(Object.entries(state.props)
      .map(([key, val]) => [key, { type: 'string', value: val }])),
  };
  return { type: 'compound', value };
}

function paletteEntry(tag: NbtCompound): PaletteEntry {
  const { Name, Properties } = tag.value;
  const id = str(Name);
  if (!id || (Properties && Properties.type !== 'compound')) throw Error('Invalid Anvil block state');
  const entries = Object.entries(Properties?.value ?? {}).map(([key, value]) => {
    const property = str(value);
    if (property === undefined) throw Error('Invalid Anvil block state property');
    return [key, property];
  });
  return { tag, state: { id, props: Object.fromEntries(entries) } };
}

function readSection(tag: NbtCompound): Section {
  const states = tag.value.block_states;
  if (states === undefined) return {
    tag, palette: [{ tag: stateTag(air), state: air }], indexes: new Uint16Array(4096), dirty: false,
  };
  if (states.type !== 'compound') throw Error('Invalid Anvil block_states tag');
  const palette = compounds(states.value.palette, 'palette').map(paletteEntry);
  if (!palette.length || palette.length > 4096) throw Error('Invalid Anvil block palette size');
  const indexes = new Uint16Array(4096);
  const data = states.value.data;
  if (palette.length === 1 && data === undefined) return { tag, palette, indexes, dirty: false };
  const bits = Math.max(4, Math.ceil(Math.log2(palette.length)));
  const perWord = Math.floor(64 / bits);
  const mask = (1n << BigInt(bits)) - 1n;
  if (data?.type !== 'longArray' || data.value.length !== Math.ceil(4096 / perWord))
    throw Error('Invalid padded Anvil block palette data');
  for (let word = 0, at = 0; word < data.value.length; word++) {
    let packed = BigInt(data.value[word]);
    for (let i = 0; i < perWord && at < indexes.length; i++, at++) {
      const index = Number(packed & mask);
      if (index >= palette.length) throw Error('Anvil palette index is out of range');
      indexes[at] = index;
      packed >>= BigInt(bits);
    }
  }
  return { tag, palette, indexes, dirty: false };
}

function writeSection({ tag, palette, indexes }: Section) {
  const previous = tag.value.block_states;
  const value = previous?.type === 'compound' ? previous.value : {};
  value.palette = { type: 'list', element: 'compound', value: palette.map(e => e.tag) };
  if (palette.length === 1) delete value.data;
  else {
    const bits = Math.max(4, Math.ceil(Math.log2(palette.length)));
    const perWord = Math.floor(64 / bits);
    const words: string[] = [];
    for (let start = 0; start < indexes.length; start += perWord) {
      let packed = 0n;
      for (let i = 0; i < perWord && start + i < indexes.length; i++)
        packed |= BigInt(indexes[start + i]) << BigInt(i * bits);
      words.push(BigInt.asIntN(64, packed).toString());
    }
    value.data = { type: 'longArray', value: words };
  }
  tag.value.block_states = { type: 'compound', value };
}

const derivedHeightmaps = ['WORLD_SURFACE_WG', 'WORLD_SURFACE', 'OCEAN_FLOOR_WG', 'OCEAN_FLOOR',
  'MOTION_BLOCKING', 'MOTION_BLOCKING_NO_LEAVES'];

const vanillaTerrain = new Map([
  ['minecraft:overworld', { bottom: -4, count: 24, biome: 'minecraft:plains' }],
  ['minecraft:the_nether', { bottom: 0, count: 16, biome: 'minecraft:nether_wastes' }],
  ['minecraft:the_end', { bottom: 0, count: 16, biome: 'minecraft:the_end' }],
]);

export function newVoidChunk(dimension: string, version: number, x: number, z: number): AnvilChunk {
  const terrain = vanillaTerrain.get(dimension);
  if (!terrain) throw Error(`Cannot create empty chunks in custom dimension ${dimension}`);
  const sections: NbtCompound[] = Array.from({ length: terrain.count }, (_, index) => ({
    type: 'compound',
    value: {
      Y: { type: 'byte', value: terrain.bottom + index },
      block_states: { type: 'compound', value: { palette: {
        type: 'list', element: 'compound', value: [stateTag(air)],
      } } },
      biomes: { type: 'compound', value: { palette: { type: 'list', element: 'string',
        value: [{ type: 'string', value: terrain.biome }],
      } } },
    },
  }));
  const tag: NbtCompound = { type: 'compound', value: {
    DataVersion: { type: 'int', value: version },
    xPos: { type: 'int', value: x }, yPos: { type: 'int', value: terrain.bottom }, zPos: { type: 'int', value: z },
    Status: { type: 'string', value: version < 3463 ? 'full' : 'minecraft:full' },
    LastUpdate: { type: 'long', value: '0' }, InhabitedTime: { type: 'long', value: '0' },
    sections: { type: 'list', element: 'compound', value: sections },
    block_entities: { type: 'list', element: 'compound', value: [] },
    block_ticks: { type: 'list', element: 'compound', value: [] },
    fluid_ticks: { type: 'list', element: 'compound', value: [] },
    isLightOn: { type: 'byte', value: 0 },
    structures: { type: 'compound', value: {
      starts: { type: 'compound', value: {} }, References: { type: 'compound', value: {} },
    } },
  } };
  return new AnvilChunk('', tag, x, z);
}

export class AnvilChunk {
  readonly name: string;
  readonly tag: NbtCompound;
  readonly sections = new Map<number, NbtCompound>();
  readonly dataVersion: number;
  readonly entities = new Map<string, NbtCompound>();
  readonly changed = new Set<string>();
  readonly changedStates = new Set<number>();
  readonly decoded = new Map<number, Section>();

  constructor(name: string, tag: NbtCompound, chunkX: number, chunkZ: number) {
    this.name = name;
    this.tag = tag;
    const { value } = tag;
    const version = int(value.DataVersion);
    if (version === undefined || version < minChunkVersion || version > maxChunkVersion ||
        value.Level || (str(value.Status) !== 'minecraft:full' && str(value.Status) !== 'full'))
      throw Error(`Unsupported or incompletely generated Anvil chunk ${chunkX},${chunkZ}`);
    if (int(value.xPos) !== chunkX || int(value.zPos) !== chunkZ)
      throw Error(`Anvil chunk coordinates do not match their header at ${chunkX},${chunkZ}`);
    this.dataVersion = version;
    for (const section of compounds(value.sections, 'sections')) {
      const y = section.value.Y;
      if (y?.type !== 'byte' || this.sections.has(y.value)) throw Error('Invalid or duplicate Anvil section Y');
      this.sections.set(y.value, section);
    }
    if (value.block_entities === undefined) return;
    for (const entity of compounds(value.block_entities, 'block_entities')) {
      const pos = entityPosition(entity);
      const key = pointKey(pos);
      if (pos.x >> 4 !== chunkX || pos.z >> 4 !== chunkZ || this.entities.has(key) || !str(entity.value.id))
        throw Error('Invalid or duplicate Anvil block entity');
      this.entities.set(key, entity);
    }
  }

  section(pos: Point): Section {
    const y = pos.y >> 4;
    let section = this.decoded.get(y);
    if (section) return section;
    const tag = this.sections.get(y);
    if (!tag || !tag.value.biomes || tag.value.biomes.type !== 'compound')
      throw Error(`Missing generated section with biome data at Y=${y} for block ${pointKey(pos)}`);
    section = readSection(tag);
    this.decoded.set(y, section);
    return section;
  }

  block(pos: Point): StructureBlock {
    const section = this.section(pos);
    const { id, props } = section.palette[section.indexes[indexAt(pos)]].state;
    const entity = this.entities.get(pointKey(pos));
    if (!entity) return { ...pos, id, props };
    const { x, y, z, ...value } = entity.value;
    return { ...pos, id, props, nbt: { type: 'compound', value } };
  }

  set(block: StructureBlock, replacesState: boolean) {
    const key = pointKey(block);
    if (replacesState) {
      const section = this.section(block);
      section.lookup ??= new Map(section.palette.map(({ state }, index) => [stateKey(state), index]));
      const state = stateKey(block);
      const offset = indexAt(block);
      let index = section.lookup.get(state);
      if (index === undefined) {
        if (section.palette.length === 4096) {
          const used = new Set(section.indexes.filter((_, i) => i !== offset));
          const remap = new Map<number, number>();
          section.palette = section.palette.filter((_, i) => {
            if (!used.has(i)) return false;
            remap.set(i, remap.size);
            return true;
          });
          section.indexes = section.indexes.map(saved => remap.get(saved) ?? 0);
          section.lookup = new Map(section.palette.map(({ state }, i) => [stateKey(state), i]));
        }
        index = section.palette.push({
          tag: stateTag(block), state: { id: block.id, props: block.props },
        }) - 1;
        section.lookup.set(state, index);
      }
      section.indexes[offset] = index;
      section.dirty = true;
      this.changedStates.add(block.y >> 4);
    }
    this.changed.add(key);
    if (block.nbt) {
      this.entities.set(key, { type: 'compound', value: { ...block.nbt.value,
        x: { type: 'int', value: block.x }, y: { type: 'int', value: block.y }, z: { type: 'int', value: block.z } } });
    } else this.entities.delete(key);
  }

  finish() {
    const { value } = this.tag;
    value.block_entities = { type: 'list', element: 'compound', value: [...this.entities.values()] };
    for (const section of this.decoded.values()) if (section.dirty) writeSection(section);
    for (const queue of ['block_ticks', 'fluid_ticks']) {
      if (value[queue] === undefined) continue;
      const ticks = compounds(value[queue], queue);
      const keep = ticks.filter(tick => !this.changed.has(pointKey(entityPosition(tick))));
      if (keep.length !== ticks.length) value[queue] = { type: 'list', element: 'compound', value: keep };
    }
    if (!this.changedStates.size) return;
    if (value.Heightmaps?.type === 'compound')
      for (const key of derivedHeightmaps) delete value.Heightmaps.value[key];
    value.isLightOn = { type: 'byte', value: 0 };
    for (const { value: section } of this.sections.values()) {
      delete section.BlockLight;
      delete section.SkyLight;
    }
  }
}
