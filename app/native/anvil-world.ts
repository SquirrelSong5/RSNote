import { createHash, type Hash } from 'node:crypto';
import { mkdtempSync, mkdirSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { assertActiveContentAllowed, isStructureAir as isAir, readFreeStructure,
  type FreeStructure, type StructureBlock } from '../domain/free-structure.ts';
import { nbtRecord, readNbt, writeNbt } from '../domain/typed-nbt.ts';
import { AnvilChunk, int, maxChunkVersion, minChunkVersion, newVoidChunk, pointKey, stateKey, str, type Point } from './anvil-chunk.ts';
import { copyWorld, directory, inside, localStat, noSessionLock, worldFile } from './anvil-paths.ts';
import { maxRegionBytes, packChunk, packRegion, parseRegion, regionSlot, unpackChunk, type Region } from './anvil-region.ts';

type WorldOptions = { world: string; dimension?: string };
export type WorldSelection = WorldOptions & { min: Point; max: Point; includeAir?: boolean };
export type WorldWrite = WorldOptions & { volume: unknown; anchor: Point;
  map?: Record<string, string | { id: string; props?: Record<string, string> }>;
  overwrite?: boolean; allowActive?: boolean; createEmptyChunks?: boolean };
export type WorldApply = WorldWrite & { out: string; expectedFingerprint?: string };
type Change = { before: StructureBlock; after: StructureBlock };
const selectionLimit = 262144;
const chunkLimit = 256;
const regionMemoryLimit = 512 * 1024 * 1024;
const resourceId = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
const reservedName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const legacy = new Map([['minecraft:overworld', ''], ['minecraft:the_nether', 'DIM-1'], ['minecraft:the_end', 'DIM1']]);

function validatePoint(pos: Point) {
  if (!pos || ![pos.x, pos.y, pos.z].every(Number.isSafeInteger) ||
      pos.x < -30000000 || pos.x >= 30000000 || pos.z < -30000000 || pos.z >= 30000000 ||
      pos.y < -2048 || pos.y >= 2048) throw Error('Invalid world block coordinates');
}

function add(a: Point, b: Point): Point {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function dimensionDirectory(world: string, dimension: string) {
  if (!resourceId.test(dimension)) throw Error('Expected a namespaced dimension ID');
  const [namespace, name] = dimension.split(':');
  const parts = [namespace, ...name.split('/')];
  if (parts.some(part => !part || part.endsWith('.') || reservedName.test(part)))
    throw Error('Invalid dimension path');
  let dimensionPath = join(world, 'dimensions', ...parts);
  const candidates = [dimensionPath];
  const old = legacy.get(dimension);
  if (old !== undefined) candidates.push(join(world, old));
  const matches = candidates.filter(candidate => {
    let current = world;
    // Walk the path even when its last component does not exist, so links never resolve implicitly.
    for (const part of relative(world, join(candidate, 'region')).split(/[\\/]/)) {
      current = join(current, part);
      const stat = localStat(current);
      if (!stat) return false;
      if (!stat.isDirectory()) throw Error(`Dimension path is not a directory: ${current}`);
    }
    return true;
  });
  if (matches.length !== 1)
    throw Error(matches.length ? `Ambiguous dimension layout for ${dimension}` : `No generated region directory for ${dimension}`);
  dimensionPath = directory(matches[0]);
  return dimensionPath;
}

type RegionData = { path: string; data: Region; digest: string; changed: boolean };
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

class World {
  readonly world: string;
  readonly dimension: string;
  readonly dimensionPath: string;
  readonly levelDigest: string;
  readonly version: number;
  readonly regions = new Map<string, RegionData>();
  readonly chunks = new Map<string, { chunk: AnvilChunk; region: RegionData; slot: number;
    x: number; z: number; created?: boolean }>();
  regionBytes = 0;

  constructor(options: WorldOptions) {
    this.world = directory(options.world);
    noSessionLock(this.world);
    const level = worldFile(join(this.world, 'level.dat'), 16 * 1024 * 1024);
    if (!level) throw Error('Missing Java world level.dat');
    const { Data } = readNbt(gunzipSync(level, { maxOutputLength: 64 * 1024 * 1024 })).tag.value;
    const version = Data?.type === 'compound' ? int(Data.value.DataVersion) : undefined;
    if (version === undefined || version < minChunkVersion || version > maxChunkVersion)
      throw Error('Unsupported Java world DataVersion');
    this.version = version;
    this.levelDigest = sha(level);
    this.dimension = options.dimension ?? 'minecraft:overworld';
    this.dimensionPath = dimensionDirectory(this.world, this.dimension);
  }

  region(kind: 'region' | 'poi', x: number, z: number): RegionData {
    const folder = join(this.dimensionPath, kind);
    const path = join(folder, `r.${x >> 5}.${z >> 5}.mca`);
    const cached = this.regions.get(path);
    if (cached) return cached;
    const stat = localStat(folder);
    if (stat && !stat.isDirectory()) throw Error(`Invalid region directory: ${folder}`);
    if (stat) directory(folder);
    const bytes = stat ? worldFile(path, maxRegionBytes) : undefined;
    this.regionBytes += bytes?.length ?? 0;
    if (this.regionBytes > regionMemoryLimit) throw Error('Addressed region files exceed the aggregate size limit');
    const data = bytes?.length ? parseRegion(bytes) : new Map();
    const result = { path, data, digest: bytes ? sha(bytes) : 'missing', changed: false };
    this.regions.set(path, result);
    return result;
  }

  chunk({ x: blockX, z: blockZ }: Point, createEmpty = false) {
    const x = blockX >> 4, z = blockZ >> 4;
    const key = `${x},${z}`;
    let item = this.chunks.get(key);
    if (item) return item.chunk;
    if (this.chunks.size >= chunkLimit) throw Error(`World operation exceeds ${chunkLimit} addressed chunks`);
    const region = this.region('region', x, z);
    const slot = regionSlot(x, z);
    const entry = region.data.get(slot);
    if (!entry?.bytes.length) {
      if (!createEmpty) throw Error(`Missing generated chunk ${key} in ${this.dimension}`);
      const chunk = newVoidChunk(this.dimension, this.version, x, z);
      this.chunks.set(key, { chunk, region, slot, x, z, created: true });
      return chunk;
    }
    try {
      const { name, tag } = unpackChunk(entry);
      const chunk = new AnvilChunk(name, tag, x, z);
      item = { chunk, region, slot, x, z };
      this.chunks.set(key, item);
      return chunk;
    } catch (error) {
      throw Error(`Cannot read chunk ${key}: ${(error as Error).message}`, { cause: error });
    }
  }

  hashFiles(hash: Hash) {
    hash.update(this.levelDigest);
    for (const { path, digest } of [...this.regions.values()].sort((a, b) => a.path.localeCompare(b.path)))
      hash.update(JSON.stringify([relative(this.world, path).replaceAll('\\', '/'), digest]));
  }

  prepareWrite() {
    for (const { chunk, region, slot, x, z, created } of this.chunks.values()) {
      if (!created && !chunk.changed.size) continue;
      chunk.finish();
      region.data.set(slot, packChunk(chunk.tag, chunk.name));
      region.changed = true;
      if (!chunk.changedStates.size) continue;
      const poi = this.region('poi', x, z);
      const entry = poi.data.get(slot);
      if (!entry?.bytes.length) continue;
      const { name, tag } = unpackChunk(entry);
      const { Sections } = tag.value;
      if (Sections?.type !== 'compound') throw Error(`Invalid POI sections for chunk ${x},${z}`);
      let changed = false;
      for (const y of chunk.changedStates) {
        const section = Sections.value[String(y)];
        if (!section) continue;
        if (section.type !== 'compound') throw Error(`Invalid POI section ${x},${y},${z}`);
        if (section.value.Valid?.value !== 0) {
          section.value.Valid = { type: 'byte', value: 0 };
          changed = true;
        }
      }
      if (changed) {
        poi.data.set(slot, packChunk(tag, name));
        poi.changed = true;
      }
    }
    const prepared: { path: string; bytes: Buffer }[] = [];
    for (const { path, data, changed } of this.regions.values())
      if (changed) prepared.push({ path, bytes: packRegion(data) });
    return prepared;
  }
}

export function readWorldSelection(options: WorldSelection): FreeStructure {
  validatePoint(options.min);
  validatePoint(options.max);
  const a = options.min, b = options.max;
  const min = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), z: Math.min(a.z, b.z) };
  const max = { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), z: Math.max(a.z, b.z) };
  if ((max.x - min.x + 1) * (max.y - min.y + 1) * (max.z - min.z + 1) > selectionLimit)
    throw Error(`World selection exceeds ${selectionLimit} positions`);
  const world = new World(options);
  const blocks: StructureBlock[] = [];
  let dataVersion = minChunkVersion;
  for (let z = min.z; z <= max.z; z++) for (let x = min.x; x <= max.x; x++) {
    const chunk = world.chunk({ x, y: min.y, z });
    dataVersion = Math.max(dataVersion, chunk.dataVersion);
    for (let y = min.y; y <= max.y; y++) {
      const block = chunk.block({ x, y, z });
      if (options.includeAir || !isAir(block.id) || block.nbt)
        blocks.push({ ...block, x: x - min.x, y: y - min.y, z: z - min.z });
    }
  }
  noSessionLock(world.world);
  return readFreeStructure({ format: 'rsnote-structure', version: 1, blocks, dataVersion });
}

const sameBlock = (a: StructureBlock, b: StructureBlock) =>
  stateKey(a) === stateKey(b) && isDeepStrictEqual(a.nbt, b.nbt);

function mapVolume(options: WorldWrite): FreeStructure {
  const volume = readFreeStructure(options.volume);
  if (options.map !== undefined) nbtRecord(options.map);
  const entries = Object.entries(options.map ?? {});
  const mapping = new Map(entries);
  for (const [key, value] of entries) {
    if (!resourceId.test(key) || !value || !resourceId.test(typeof value === 'string' ? value : value.id))
      throw Error('World block mapping requires namespaced block IDs');
    if (typeof value === 'object' && value.props !== undefined) {
      readFreeStructure({ format: 'rsnote-structure', version: 1,
        blocks: [{ x: 0, y: 0, z: 0, id: value.id, props: value.props }] });
    }
  }
  return readFreeStructure({ ...volume, blocks: volume.blocks.map(block => {
    const target = mapping.get(block.id);
    let { id, props } = block;
    if (typeof target === 'string') id = target;
    else if (target) ({ id, props = block.props } = target);
    let nbt = block.nbt;
    if (nbt) {
      if (id !== block.id || isAir(id))
        throw Error(`Cannot attach existing block entity to mapped block ${id} at ${pointKey(block)}`);
      const { x, y, z, ...value } = nbt.value;
      const entity = str(value.id);
      if (!entity || !resourceId.test(entity)) throw Error(`Block entity requires a namespaced id at ${pointKey(block)}`);
      // Normalize numeric representations to the reader's canonical NBT values before comparing.
      nbt = readNbt(writeNbt({ type: 'compound', value })).tag;
    }
    return { ...block, id, props, ...(nbt ? { nbt } : {}) };
  }) });
}

function planWorldWrite(options: WorldWrite) {
  validatePoint(options.anchor);
  const world = new World(options);
  const volume = mapVolume(options);
  const changes: Change[] = [];
  const conflicts: Change[] = [];
  const blocked: string[] = [];
  const warnings: string[] = [];
  const olderVersions = new Set<number>();
  // Inspect requested writes even when the same active state already exists.
  try {
    assertActiveContentAllowed(volume, options.allowActive === true);
  } catch (error) {
    blocked.push((error as Error).message);
  }
  for (const block of volume.blocks) {
    const position = add(block, options.anchor);
    validatePoint(position);
    const chunk = world.chunk(position, options.createEmptyChunks === true);
    const before = chunk.block(position);
    const after = { ...block, ...position };
    if (sameBlock(before, after)) continue;
    if (volume.dataVersion !== undefined && volume.dataVersion > chunk.dataVersion && !olderVersions.has(chunk.dataVersion)) {
      blocked.push(`Structure DataVersion ${volume.dataVersion} exceeds target chunk DataVersion ${chunk.dataVersion} at ${pointKey(after)}`);
      olderVersions.add(chunk.dataVersion);
    }
    const change = { before, after };
    changes.push(change);
    if (!isAir(before.id) || before.nbt) conflicts.push(change);
    if (stateKey(before) !== stateKey(after)) world.region('poi', after.x >> 4, after.z >> 4);
  }
  if (changes.length) warnings.push('World files are edited offline. Redstone, neighbors, fluids and lighting have not been simulated.');
  if (changes.some(({ before, after }) => stateKey(before) !== stateKey(after)))
    warnings.push('Edited chunk heightmaps and light caches are invalidated. Existing POI sections are marked for refresh.');
  const createdChunks = [...world.chunks.values()].filter(entry => entry.created).map(({ x, z }) => ({ x, z }));
  if (createdChunks.length)
    warnings.push('New chunks use empty terrain and a default vanilla biome. The normal world generator will skip their terrain.');
  const hash = createHash('sha256');
  hash.update(JSON.stringify([world.dimension, options.anchor, volume, options.overwrite === true,
    options.allowActive === true, options.createEmptyChunks === true]));
  world.hashFiles(hash);
  noSessionLock(world.world);
  return { world, report: { dimension: world.dimension, changes, conflicts, createdChunks, blocked,
    warnings, fingerprint: hash.digest('hex') } };
}

export function previewWorldWrite(options: WorldWrite) {
  return planWorldWrite(options).report;
}

export function applyWorldWrite(options: WorldApply) {
  const { world, report } = planWorldWrite(options);
  if (options.expectedFingerprint !== undefined && options.expectedFingerprint !== report.fingerprint)
    throw Error('World preview fingerprint no longer matches');
  if (report.blocked.length) throw Error(report.blocked.join('\n'));
  if (report.conflicts.length && options.overwrite !== true)
    throw Error(`World write conflicts with ${report.conflicts.length} occupied positions`);
  const output = resolve(options.out);
  if (inside(world.world, output)) throw Error('Output must be outside the source world');
  const parent = directory(dirname(output));
  if (reservedName.test(basename(output)) || /[. ]$/.test(basename(output)) || basename(output).includes(':'))
    throw Error('Invalid output directory name');
  if (localStat(output)) throw Error('Output directory already exists');
  const temporary = mkdtempSync(join(parent, '.rsnote-world-'));
  let reservation = false;
  try {
    copyWorld(world.world, temporary);
    const staged = planWorldWrite({ ...options, world: temporary });
    if (staged.report.fingerprint !== report.fingerprint) throw Error('Source world changed after preview');
    for (const { before, after } of staged.report.changes)
      staged.world.chunk(after).set(after, stateKey(before) !== stateKey(after));
    for (const { path, bytes } of staged.world.prepareWrite()) writeFileSync(path, bytes);
    const reopened = new World({ ...options, world: temporary });
    for (const { after } of report.changes)
      if (!sameBlock(reopened.chunk(after).block(after), after)) throw Error(`World verification failed at ${pointKey(after)}`);
    for (const { x, z } of report.createdChunks) reopened.chunk({ x: x * 16, y: 0, z: z * 16 });
    // An exclusive reservation avoids POSIX rename replacing an existing empty directory.
    // Windows already rejects replacing a directory on rename.
    directory(parent);
    if (process.platform !== 'win32') {
      mkdirSync(output);
      reservation = true;
    } else if (localStat(output)) throw Error('Output directory already exists');
    renameSync(temporary, output);
    reservation = false;
  } catch (error) {
    if (reservation) rmdirSync(output);
    // Avoid recursive removal if the workspace path was replaced during the operation.
    if (localStat(temporary)?.isDirectory()) {
      directory(temporary);
      if (dirname(temporary) === parent && basename(temporary).startsWith('.rsnote-world-'))
        rmSync(temporary, { recursive: true });
    }
    throw error;
  }
  return { ...report, output, verified: true };
}
