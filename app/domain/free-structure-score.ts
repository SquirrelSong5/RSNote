import type { CircuitBlock, CircuitPlan } from './circuit.ts';
import { circuitDataVersion, skullData } from './circuit-nbt.ts';
import { readFreeStructure, type FreeStructure, type StructurePort } from './free-structure.ts';
import type { SpatialPiece } from './spatial-layout.ts';
import type { NbtCompound } from './typed-nbt.ts';

function headNbt(block: CircuitBlock, plan: CircuitPlan): NbtCompound {
  const data = skullData(block, plan);
  return { type: 'compound', value: {
    id: { type: 'string', value: 'minecraft:skull' },
    note_block_sound: { type: 'string', value: data.note_block_sound },
    ...(data.profile && { profile: { type: 'compound', value: {
      texture: { type: 'string', value: data.profile.texture },
    } } }),
  } };
}

export function freeStructureFromCircuit(plan: CircuitPlan): FreeStructure {
  const ports: StructurePort[] = [];
  if (plan.blocks.length) ports.push({ ...plan.start, name: 'start', kind: 'input', tick: plan.origin - plan.latency });
  const blocks = plan.blocks.map((b, index) => {
    const { x, y, z, id, props, r, t, noteId } = b;
    if (t !== undefined && id === 'note_block') {
      ports.push({ x, y, z, name: 'note-' + (index + 1), kind: 'note', track: r, tick: t, noteId });
    }
    return { x, y, z, id, props, ...(id === 'player_head' && b.sound && { nbt: headNbt(b, plan) }) };
  });
  return readFreeStructure({ format: 'rsnote-structure', version: 1, name: plan.name || 'RSNote',
    dataVersion: circuitDataVersion(plan), blocks, ports });
}

export function freeStructureFromSpatialPiece(piece: SpatialPiece): FreeStructure {
  return readFreeStructure({
    format: 'rsnote-structure', version: 1, name: piece.name, dataVersion: piece.dataVersion, blocks: piece.blocks,
    ports: [
      { ...piece.input, name: 'input', kind: 'input', tick: 0 },
      { ...piece.output, name: 'output', kind: 'output', tick: piece.delay },
    ],
  });
}
