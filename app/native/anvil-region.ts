import { deflateSync, gunzipSync, inflateSync } from 'node:zlib';
import { readNbt, writeNbt, type NbtCompound } from '../domain/typed-nbt.ts';

const sector = 4096;
const header = 2 * sector;
export const maxRegionBytes = 256 * 1024 * 1024;
const maxNbtBytes = 64 * 1024 * 1024;

export type RegionEntry = { timestamp: number; bytes: Buffer };
export type Region = Map<number, RegionEntry>;
export const regionSlot = (x: number, z: number) => (x & 31) + (z & 31) * 32;

export function parseRegion(bytes: Buffer): Region {
  if (bytes.length < header || bytes.length > maxRegionBytes || bytes.length % sector)
    throw Error('Invalid Anvil region length');
  const used = new Uint8Array(bytes.length / sector);
  const result: Region = new Map();
  for (let slot = 0; slot < 1024; slot++) {
    const start = bytes.readUIntBE(slot * 4, 3);
    const count = bytes[slot * 4 + 3];
    // Preserve timestamps, even for absent chunks.
    const timestamp = bytes.readUInt32BE(sector + slot * 4);
    if (!start && !count) {
      if (timestamp) result.set(slot, { timestamp, bytes: Buffer.alloc(0) });
      continue;
    }
    if (start < 2 || !count || start + count > used.length)
      throw Error(`Invalid Anvil sector allocation at slot ${slot}`);
    for (let page = start; page < start + count; page++) {
      if (used[page]) throw Error(`Overlapping Anvil sectors at slot ${slot}`);
      used[page] = 1;
    }
    const offset = start * sector;
    const length = bytes.readUInt32BE(offset);
    if (!length || length + 4 > count * sector) throw Error(`Invalid Anvil chunk length at slot ${slot}`);
    result.set(slot, { timestamp, bytes: bytes.subarray(offset, offset + count * sector) });
  }
  return result;
}

export function packRegion(entries: Region): Buffer {
  let size = header;
  for (const { bytes } of entries.values()) size += Math.ceil(bytes.length / sector) * sector;
  if (size > maxRegionBytes) throw Error('Anvil region exceeds the size limit');
  const result = Buffer.alloc(size);
  let page = 2;
  for (let slot = 0; slot < 1024; slot++) {
    const entry = entries.get(slot);
    if (!entry) continue;
    result.writeUInt32BE(entry.timestamp, sector + slot * 4);
    const pages = Math.ceil(entry.bytes.length / sector);
    if (!pages) continue;
    if (pages > 255) throw Error('Edited chunk requires an external .mcc file');
    result.writeUIntBE(page, slot * 4, 3);
    result[slot * 4 + 3] = pages;
    entry.bytes.copy(result, page * sector);
    page += pages;
  }
  return result;
}

export function unpackChunk(entry: RegionEntry): ReturnType<typeof readNbt> {
  const { bytes } = entry;
  const type = bytes[4];
  if (type & 128) throw Error('External Anvil .mcc chunks are unsupported for addressed chunks');
  const payload = bytes.subarray(5, bytes.readUInt32BE(0) + 4);
  const limit = { maxOutputLength: maxNbtBytes };
  if (type === 1) return readNbt(gunzipSync(payload, limit));
  if (type === 2) return readNbt(inflateSync(payload, limit));
  if (type === 3) return readNbt(payload);
  throw Error(`Unsupported Anvil compression type ${type}`);
}

export function packChunk(tag: NbtCompound, name = '', timestamp = Math.floor(Date.now() / 1000)): RegionEntry {
  const compressed = deflateSync(writeNbt(tag, name));
  const bytes = Buffer.alloc(5 + compressed.length);
  bytes.writeUInt32BE(compressed.length + 1);
  bytes[4] = 2;
  compressed.copy(bytes, 5);
  if (bytes.length > 255 * sector) throw Error('Edited chunk requires an external .mcc file');
  return { timestamp, bytes };
}
