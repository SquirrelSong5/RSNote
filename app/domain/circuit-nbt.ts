import { supportDataVersion } from './support.ts';
import { checkCircuit } from './circuit-check.ts';
import { hasHeadSkin, headTexture } from './head-skin.ts';
import { validHeadEvent } from './circuit-sound.ts';

import type { CircuitBlock, CircuitPlan, CircuitPosition, CircuitStructure } from './circuit.ts';

type State = Pick<CircuitBlock, 'id' | 'props'>;
type Tile = Omit<CircuitStructure, 'bytes'> & { blocks: CircuitBlock[] };

// Java NBT uses DataOutput.writeUTF (modified UTF-8, encoded per UTF-16 unit).
class Nbt {
  data = new Uint8Array(4096);
  length = 0;
  byte(v: number) {
    if (this.length === this.data.length) {
      const larger = new Uint8Array(this.length * 2);
      larger.set(this.data);
      this.data = larger;
    }
    this.data[this.length++] = v;
  }
  int(v: number) {
    for (let shift = 24; shift >= 0; shift -= 8) this.byte(v >>> shift);
  }
  utf(s: string) {
    const p = this.length;
    this.byte(0);
    this.byte(0);
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c > 0 && c < 128) this.byte(c);
      else {
        if (c < 2048) this.byte(192 | (c >> 6));
        else {
          this.byte(224 | (c >> 12));
          this.byte(128 | ((c >> 6) & 63));
        }
        this.byte(128 | (c & 63));
      }
    }
    const size = this.length - p - 2;
    if (size > 65535) throw Error('NBT 文本过长');
    this.data[p] = size >> 8;
    this.data[p + 1] = size;
  }
  tag(type: number, name: string) {
    this.byte(type);
    this.utf(name);
  }
  number(name: string, v: number) {
    this.tag(3, name);
    this.int(v);
  }
  long(name: string, v: number) {
    this.tag(4, name);
    this.int(Math.floor(v / 2 ** 32));
    this.int(v);
  }
  string(name: string, v: string) {
    this.tag(8, name);
    this.utf(v);
  }
  compound(name: string, write: () => void) {
    this.tag(10, name);
    write();
    this.byte(0);
  }
  list(name: string): void;
  list<T>(name: string, values: T[], write: (value: T) => void): void;
  list<T>(name: string, values: T[] = [], write?: (value: T) => void) {
    this.tag(9, name);
    this.byte(10);
    this.int(values.length);
    for (const value of values) {
      write!(value);
      this.byte(0);
    }
  }
  xyz(name: string, { x, y, z }: CircuitPosition) {
    this.compound(name, () => {
      this.number('x', x);
      this.number('y', y);
      this.number('z', z);
    });
  }
  triple(name: string, x: number, y: number, z: number) {
    this.tag(9, name);
    this.byte(3);
    this.int(3);
    this.int(x);
    this.int(y);
    this.int(z);
  }
  palette(name: string, states: State[]) {
    this.list(name, states, ({ id, props }) => {
      this.string('Name', 'minecraft:' + id);
      if (Object.keys(props).length)
        this.compound('Properties', () => {
          for (const [key, value] of Object.entries(props)) this.string(key, value);
        });
    });
  }
  finish() {
    return this.data.slice(0, this.length);
  }
}

function palette(blocks: CircuitBlock[], air = false) {
  const states: State[] = air ? [{ id: 'air', props: {} }] : [];
  const seen = new Map<string, number>();
  const indices = blocks.map((b) => {
    const key = b.id + JSON.stringify(b.props);
    if (!seen.has(key)) seen.set(key, states.push(b) - 1);
    return seen.get(key);
  });
  return { states, indices };
}

export function skullData(b: CircuitBlock, plan: CircuitPlan) {
  if (!b.sound || !validHeadEvent(b.sound))
    throw Error('玩家头颅缺少有效声音事件。');
  return {
    note_block_sound: 'rsnote:' + b.sound.event,
    ...(hasHeadSkin(plan.gameVersion)
      ? { profile: { texture: headTexture(b.sound.i, plan) } }
      : {}),
  };
}

// Placed skull data is distinct from the 1.20.5+ item component format.
function skull(w: Nbt, b: CircuitBlock, plan: CircuitPlan, sponge = false) {
  const data = skullData(b, plan);
  w.string(sponge ? 'Id' : 'id', 'minecraft:skull');
  w.string('note_block_sound', data.note_block_sound);
  if (data.profile) w.compound('profile', () => w.string('texture', data.profile.texture));
}

export function spongeEntities(plan: CircuitPlan) {
  const w = new Nbt();
  w.list(
    'BlockEntities',
    plan.blocks.filter((b) => b.id === 'player_head'),
    (b) => {
      w.tag(11, 'Pos');
      w.int(3);
      w.int(b.x);
      w.int(b.y);
      w.int(b.z);
      skull(w, b, plan, true);
    },
  );
  return w.finish();
}

export function usesCopper(plan: CircuitPlan) {
  return plan.blocks.some((b) => b.id === 'note_block' && (b.sound?.slot ?? b.i) >= 16);
}

export function circuitVersion(plan: CircuitPlan) {
  const error = plan.issues.find((i) => i.level === 'error') ?? checkCircuit(plan)[0];
  if (error) throw Error(error.message);
  return circuitDataVersion(plan);
}

export function circuitDataVersion(plan: CircuitPlan) {
  const heads = plan.blocks.some((b) => b.id === 'player_head');
  // Minimum block schema. Do not run the pre-profile data fixer over a skin override.
  return Math.max(
    supportDataVersion(plan.support),
    plan.spatial ? plan.blocks.reduce((version, b) => Math.max(version, supportDataVersion(b.id)), 2586) : 2586,
    heads ? (hasHeadSkin(plan.gameVersion) ? 4554 : 3463) : 2586,
    usesCopper(plan) ? 4786 : 2586,
  );
}

export function writeStructures(plan: CircuitPlan): CircuitStructure[] {
  return writeIntroStructures(plan,plan);
}

/** The caller validates the independent button array. Its sounds and skins belong to the score. */
export function writeIntroStructures(plan:Pick<CircuitPlan,'blocks'|'size'>,sourcePlan:CircuitPlan):CircuitStructure[]{
  const dataVersion = circuitVersion(sourcePlan),
    tiles = new Map<string, Tile>();
  const origin = (v: number) => Math.floor(v / 48) * 48;
  for (const b of plan.blocks) {
    const x = origin(b.x),
      y = origin(b.y),
      z = origin(b.z);
    const name = 'rsnote_' + x + '_' + y + '_' + z;
    if (!tiles.has(name)) tiles.set(name, { name, x, y, z, blocks: [] });
    tiles.get(name).blocks.push(b);
  }
  return Array.from(tiles.values(), ({ name, x, y, z, blocks }) => {
    blocks.sort((a, b) => a.y - b.y);
    const { states, indices } = palette(blocks);
    const w = new Nbt();
    w.compound('', () => {
      w.number('DataVersion', dataVersion);
      w.triple(
        'size',
        Math.min(48, plan.size.x - x),
        Math.min(48, plan.size.y - y),
        Math.min(48, plan.size.z - z),
      );
      w.palette('palette', states);
      let i = 0;
      w.list('blocks', blocks, (b) => {
        w.triple('pos', b.x - x, b.y - y, b.z - z);
        w.number('state', indices[i++]);
        if (b.id === 'player_head') w.compound('nbt', () => skull(w, b, sourcePlan));
      });
      w.list('entities');
    });
    return { name, x, y, z, bytes: w.finish() };
  });
}

// Litematica packs continuously across long boundaries, least significant
// bits first inside each long, with big-endian longs on disk.
function packed(
  { blocks, size }: CircuitPlan,
  volume: number,
  { states, indices }: ReturnType<typeof palette>,
) {
  const bits = Math.max(2, Math.ceil(Math.log2(states.length)));
  const words = new Uint32Array(2 * Math.ceil((volume * bits) / 64));
  blocks.forEach(({ x, y, z }, i) => {
    const pos = ((y * size.z + z) * size.x + x) * bits;
    const word = Math.floor(pos / 32),
      offset = pos % 32;
    words[word] |= indices[i] << offset;
    if (offset + bits > 32) words[word + 1] |= indices[i] >>> (32 - offset);
  });
  return words;
}

export function writeLitematic(plan: CircuitPlan): Uint8Array {
  const dataVersion = circuitVersion(plan);
  const { size, blocks } = plan;
  const volume = size.x * size.y * size.z;
  if (volume > 32000000) throw Error('投影包围盒过大，请分段或使用结构导出。');
  const p = palette(blocks, true),
    words = packed(plan, volume, p);
  const w = new Nbt(),
    now = Date.now();
  w.compound('', () => {
    w.number('Version', 6);
    w.number('SubVersion', 1);
    w.number('MinecraftDataVersion', dataVersion);
    w.compound('Metadata', () => {
      w.string('Name', plan.name || 'RSNote');
      w.string('Author', 'RSNote');
      w.string('Description', '');
      w.number('RegionCount', 1);
      w.number('TotalBlocks', blocks.length);
      w.number('TotalVolume', volume);
      w.long('TimeCreated', now);
      w.long('TimeModified', now);
      w.xyz('EnclosingSize', size);
    });
    w.compound('Regions', () =>
      w.compound('RSNote', () => {
        w.xyz('Position', { x: 0, y: 0, z: 0 });
        w.xyz('Size', size);
        w.palette('BlockStatePalette', p.states);
        w.tag(12, 'BlockStates');
        w.int(words.length / 2);
        for (let i = 0; i < words.length; i += 2) {
          w.int(words[i + 1]);
          w.int(words[i]);
        }
        w.list(
          'TileEntities',
          blocks.filter((b) => b.id === 'player_head'),
          (b) => {
            w.number('x', b.x);
            w.number('y', b.y);
            w.number('z', b.z);
            skull(w, b, plan);
          },
        );
        for (const name of ['Entities', 'PendingBlockTicks', 'PendingFluidTicks']) w.list(name);
      }),
    );
  });
  return w.finish();
}
