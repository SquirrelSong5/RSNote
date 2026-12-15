import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, rmdirSync,
  symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { applyWorldWrite, previewWorldWrite, readWorldSelection } from '../native/anvil-world.ts';
import { directory, localStat } from '../native/anvil-paths.ts';
import { packChunk, packRegion, parseRegion, regionSlot, unpackChunk } from '../native/anvil-region.ts';
import { makeAnvilFixture, tag } from './anvil-world-fixture.ts';

const pos = (x: number, y: number, z: number) => ({ x, y, z });
const air = 'minecraft:air';
const one = (world: string, x: number, y: number, z: number) =>
  readWorldSelection({ world, min: pos(x, y, z), max: pos(x, y, z), includeAir: true }).blocks[0];
const volume = (blocks: unknown[]) => ({ format: 'rsnote-structure', version: 1, blocks });
const block = (x: number, y: number, z: number, id: string, props = {}) => ({ ...pos(x, y, z), id, props });

function workspace(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-anvil-test-'));
  t.after(() => {
    assert.equal(dirname(directory(dir)), resolve(tmpdir()));
    assert.match(basename(dir), /^rsnote-anvil-test-/);
    rmSync(dir, { recursive: true });
  });
  return dir;
}

function treeHash(dir: string) {
  const checksum = createHash('sha256');
  function visit(relative: string) {
    for (const entry of readdirSync(join(dir, relative), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(relative, entry.name);
      checksum.update(path + '\0');
      if (entry.isDirectory()) visit(path);
      else checksum.update(readFileSync(join(dir, path)));
    }
  }
  visit('');
  return checksum.digest('hex');
}

test('preview and verified copy move an unrestricted 3D mechanism across negative chunks and region boundaries', t => {
  const dir = workspace(t);
  const { world, dimension, region } = makeAnvilFixture(join(dir, 'source'), { modern: true });
  const out = join(dir, 'new');
  const sourceChest = one(world, -16, 0, -16);
  assert.equal(sourceChest.id, 'minecraft:chest');
  assert.ok(sourceChest.nbt);
  assert.equal(sourceChest.nbt.value.x, undefined);
  const rawRegion = join(region, 'r.-1.-1.mca');
  const raw = parseRegion(readFileSync(rawRegion));
  const slot = regionSlot(-1, -1);
  const poi = join(dimension, 'poi');
  mkdirSync(poi);
  const poiRecord = tag.compound({ Sections: tag.compound({
    '0': tag.compound({ Valid: tag.byte(1), Records: tag.list([tag.compound({ unknown: tag.int(9) })]) }),
    '1': tag.compound({ Valid: tag.byte(1), Records: tag.list([]) }),
  }) });
  writeFileSync(join(poi, 'r.-1.-1.mca'), packRegion(new Map([[slot, packChunk(poiRecord)]])));
  const expectedHash = treeHash(world);
  const options = {
    world, anchor: pos(-17, 0, -16),
    volume: volume([
      block(0, -1, 0, 'minecraft:observer', { facing: 'up', powered: 'false' }),
      block(0, 1, 0, 'minecraft:sticky_piston', { facing: 'down', extended: 'false' }),
      block(0, 2, 0, 'minecraft:slime_block'),
      block(1, 0, 0, air),
      { ...sourceChest, ...pos(2, 1, 0) },
      block(16, 1, 15, 'minecraft:target'),
      block(17, 1, 16, 'minecraft:copper_bulb', { lit: 'false', powered: 'false' }),
    ]),
    map: { 'minecraft:slime_block': 'minecraft:honey_block' },
  };
  const preview = previewWorldWrite(options);
  assert.equal(preview.changes.length, 7);
  assert.equal(preview.conflicts.length, 1);
  assert.equal(preview.conflicts[0].after.id, air);
  assert.equal(preview.blocked.length, 0);
  assert.equal(existsSync(out), false);
  assert.equal(treeHash(world), expectedHash);
  assert.throws(() => applyWorldWrite({ ...options, out, expectedFingerprint: preview.fingerprint }), /conflict/i);
  assert.equal(existsSync(out), false);

  const approved = { ...options, overwrite: true };
  const revision = previewWorldWrite(approved).fingerprint;
  const result = applyWorldWrite({ ...approved, out, expectedFingerprint: revision });
  assert.equal(result.verified, true);
  assert.equal(result.output, out);
  assert.equal(treeHash(world), expectedHash);
  assert.equal(one(out, -17, -1, -16).props.facing, 'up');
  assert.equal(one(out, -17, 2, -16).id, 'minecraft:honey_block');
  assert.equal(one(out, -16, 0, -16).id, air);
  assert.equal(one(out, 0, 1, 0).id, 'minecraft:copper_bulb');
  assert.deepEqual(one(out, -15, 1, -16).nbt, sourceChest.nbt);
  const reversed = readWorldSelection({ world: out, min: pos(0, 1, 0), max: pos(-17, 1, -16) });
  assert.ok(reversed.blocks.some(b => b.x === 17 && b.z === 16 && b.id === 'minecraft:copper_bulb'));
  assert.deepEqual(readFileSync(join(out, 'other.dat')), readFileSync(join(world, 'other.dat')));

  const savedDimension = join(out, 'dimensions', 'minecraft', 'overworld');
  const edited = parseRegion(readFileSync(join(savedDimension, 'region', 'r.-1.-1.mca')));
  const untouched = regionSlot(-17, -1);
  assert.deepEqual(edited.get(untouched), raw.get(untouched));
  const { name, tag: updated } = unpackChunk(edited.get(slot)!);
  assert.equal(name, 'fixture');
  assert.deepEqual(updated.value.unknownField, { type: 'double', value: '0x7ff8000000000001' });
  assert.deepEqual(updated.value.Heightmaps, tag.compound({ unknownMap: tag.int(42) }));
  assert.deepEqual(updated.value.isLightOn, tag.byte(0));
  const ticks = updated.value.block_ticks;
  assert.ok(ticks.type === 'list');
  assert.equal(ticks.value.length, 1);
  assert.ok(ticks.value[0].type === 'compound');
  assert.deepEqual(ticks.value[0].value.x, tag.int(-14));
  const entities = updated.value.block_entities;
  assert.ok(entities.type === 'list' && entities.value[0].type === 'compound');
  assert.deepEqual(entities.value[0].value.x, tag.int(-15));
  assert.deepEqual(entities.value[0].value.y, tag.int(1));
  assert.deepEqual(entities.value[0].value.z, tag.int(-16));
  const savedPoi = unpackChunk(parseRegion(readFileSync(join(savedDimension, 'poi', 'r.-1.-1.mca'))).get(slot)!).tag;
  assert.deepEqual(savedPoi, tag.compound({ Sections: tag.compound({
    '0': tag.compound({ Valid: tag.byte(0), Records: tag.list([tag.compound({ unknown: tag.int(9) })]) }),
    '1': tag.compound({ Valid: tag.byte(1), Records: tag.list([]) }),
  }) }));
});

test('widens a padded palette past 16 states and crosses the -512 region seam', t => {
  const dir = workspace(t);
  const { world } = makeAnvilFixture(join(dir, 'source'));
  const options = { world, out: join(dir, 'wider'), anchor: pos(-513, 3, 0),
    volume: volume([block(0, 0, 0, 'minecraft:stone'),
      ...Array.from({ length: 16 }, (_, n) => block(1 + n % 8, 0, n >> 3, 'minecraft:note_block', {
        instrument: 'harp', note: String(n), powered: 'false',
      }))]) };
  applyWorldWrite(options);
  assert.equal(one(options.out, -513, 3, 0).id, 'minecraft:stone');
  for (let n = 0; n < 16; n++)
    assert.equal(one(options.out, -512 + n % 8, 3, n >> 3).props.note, String(n));
  assert.equal(one(options.out, -512, 0, 0).id, 'minecraft:stone');
});

test('creates a new region only with explicit empty-chunk permission', t => {
  const dir = workspace(t);
  const { world } = makeAnvilFixture(join(dir, 'source'), { modern: true });
  const original = treeHash(world);
  const out = join(dir, 'new');
  const options = { world, out, anchor: pos(512, -64, 512),
    volume: volume([block(0, 0, 0, 'minecraft:slime_block'), block(16, 0, 0, air)]) };
  assert.throws(() => previewWorldWrite(options), /Missing generated chunk/);
  const allowed = { ...options, createEmptyChunks: true };
  const preview = previewWorldWrite(allowed);
  assert.equal(preview.changes.length, 1);
  assert.deepEqual(preview.createdChunks, [{ x: 32, z: 32 }, { x: 33, z: 32 }]);
  assert.match(preview.warnings.join(' '), /empty terrain/);
  assert.equal(existsSync(out), false);
  assert.equal(applyWorldWrite({ ...allowed, expectedFingerprint: preview.fingerprint }).verified, true);
  assert.ok(existsSync(join(out, 'dimensions', 'minecraft', 'overworld', 'region', 'r.1.1.mca')));
  assert.equal(one(out, 512, -64, 512).id, 'minecraft:slime_block');
  assert.equal(one(out, 528, 319, 512).id, air);
  assert.equal(treeHash(world), original);
});

test('selects explicit legacy and custom dimensions and detects ambiguous paths', t => {
  const dir = workspace(t);
  const { world, region } = makeAnvilFixture(join(dir, 'source'));
  const nether = join(world, 'DIM-1', 'region');
  const custom = join(world, 'dimensions', 'example', 'rooms', 'first', 'region');
  cpSync(region, nether, { recursive: true });
  cpSync(region, custom, { recursive: true });
  const min = pos(0, 0, 0);
  const options = { world, min, max: min };
  assert.equal(readWorldSelection({ ...options, dimension: 'example:rooms/first' }).blocks[0].id, 'minecraft:stone');
  const out = join(dir, 'new');
  const active = { world, out, dimension: 'minecraft:the_nether', anchor: pos(0, 1, 0),
    volume: volume([block(0, 0, 0, 'minecraft:structure_block')]), allowActive: true };
  assert.equal(applyWorldWrite(active).verified, true);
  const point = pos(0, 1, 0);
  assert.equal(readWorldSelection({ world: out, dimension: 'minecraft:the_nether', min: point, max: point })
    .blocks[0].id, 'minecraft:structure_block');
  assert.equal(one(out, 0, 1, 0).id, air);
  mkdirSync(join(world, 'dimensions', 'minecraft', 'overworld', 'region'), { recursive: true });
  assert.throws(() => readWorldSelection(options), /Ambiguous dimension/);
});

test('refuses conflicts, stale approvals, active writes, missing chunks, lock markers and links without altering either directory', t => {
  const dir = workspace(t);
  const { world, region } = makeAnvilFixture(join(dir, 'source'));
  const out = join(dir, 'existing');
  mkdirSync(out);
  writeFileSync(join(out, 'keep'), 'must remain');
  const data = { world, anchor: pos(1, 2, 0), volume: volume([block(0, 0, 0, 'minecraft:piston')]) };
  const before = treeHash(world);
  const existing = treeHash(out);
  assert.throws(() => applyWorldWrite({ ...data, out }), /exists/);
  assert.throws(() => applyWorldWrite({ ...data, out: join(world, 'child') }), /outside/);
  assert.throws(() => applyWorldWrite({ ...data, out: join(dir, 'no'), expectedFingerprint: 'old' }), /fingerprint/);
  assert.throws(() => applyWorldWrite({ ...data, out: join(dir, 'no'), anchor: pos(99999, 0, 0) }), /missing generated chunk/i);
  assert.throws(() => applyWorldWrite({ ...data, out: join(dir, 'no'), anchor: pos(0, 100, 0) }), /missing generated section/i);
  assert.throws(() => readWorldSelection({ world, dimension: 'test:../outside', min: pos(0, 0, 0), max: pos(0, 0, 0) }), /dimension path/i);
  const active = { ...data, volume: volume([block(0, 0, 0, 'minecraft:chain_command_block')]) };
  assert.equal(previewWorldWrite(active).blocked.length, 1);
  assert.throws(() => applyWorldWrite({ ...active, out: join(dir, 'no') }));
  assert.equal(previewWorldWrite({ ...active, allowActive: true }).blocked.length, 0);
  assert.equal(treeHash(world), before);
  assert.equal(treeHash(out), existing);

  const lock = join(world, 'session.lock');
  writeFileSync(lock, '');
  assert.throws(() => previewWorldWrite(data), /session.lock/);
  rmSync(lock);
  const linked = join(world, 'linked');
  symlinkSync(out, linked, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => applyWorldWrite({ ...data, out: join(dir, 'no') }), /link/);
  if (process.platform === 'win32') rmdirSync(linked);
  else unlinkSync(linked);
  assert.equal(treeHash(world), before);

  const input = join(region, 'r.0.0.mca');
  const original = readFileSync(input);
  const modified = Buffer.from(original);
  const first = modified.readUIntBE(0, 3);
  modified[first * 4096 + 4] = 4;
  writeFileSync(input, modified);
  assert.throws(() => applyWorldWrite({ ...data, out: join(dir, 'no') }), /compression type 4/);
  assert.deepEqual(readFileSync(input), modified);
  assert.deepEqual(readdirSync(dir).sort(), ['existing', 'source']);
});

test('discards all staged changes when a later region fails to encode', t => {
  const dir = workspace(t);
  const { world, dimension } = makeAnvilFixture(join(dir, 'source'));
  const poi = join(dimension, 'poi');
  mkdirSync(poi);
  const invalid = packChunk(tag.compound({ Sections: tag.string('unsupported index') }));
  writeFileSync(join(poi, 'r.0.0.mca'), packRegion(new Map([[regionSlot(0, 0), invalid]])));
  const before = treeHash(world);
  const out = join(dir, 'new');
  const options = { world, out, anchor: pos(-1, 1, 0),
    volume: volume([block(0, 0, 0, 'minecraft:glass'), block(1, 0, 0, 'minecraft:observer')]) };
  assert.equal(previewWorldWrite(options).changes.length, 2);
  assert.throws(() => applyWorldWrite(options), /Invalid POI/);
  assert.equal(treeHash(world), before);
  assert.deepEqual(readdirSync(dir), ['source']);
});

const projectWorld = new URL('../test-output/minecraft-java/run1/world-rsnote-heads/', import.meta.url);
test('offline write and reopen using the project-generated Java 26.1.2 world', {
  skip: !existsSync(new URL('level.dat', projectWorld)),
}, t => {
  const dir = workspace(t);
  const source = join(dir, 'offline-copy');
  const out = join(dir, 'edited');
  cpSync(projectWorld, source, { recursive: true, filter: file => {
    assert.ok(localStat(file));
    return basename(file) !== 'session.lock';
  } });
  const before = treeHash(source);
  const head = one(source, 2, -57, 1);
  assert.ok(head.nbt);
  assert.deepEqual(head.nbt.value.id, tag.string('minecraft:skull'));
  const options = { world: source, out, anchor: pos(3, -53, 2), volume: volume([{ ...head, ...pos(0, 0, 0) }]) };
  const preview = previewWorldWrite(options);
  assert.equal(preview.changes.length, 1);
  assert.equal(preview.conflicts.length, 0);
  assert.equal(applyWorldWrite({ ...options, expectedFingerprint: preview.fingerprint }).verified, true);
  assert.deepEqual(one(out, 3, -53, 2), head);
  assert.equal(treeHash(source), before);
});
