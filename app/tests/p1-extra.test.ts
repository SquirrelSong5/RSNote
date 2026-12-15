import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeAiff } from '../domain/aiff-pcm.ts';
import { publicZones } from '../domain/recorded-public-sound.ts';
import { selectRecording } from '../domain/recording-layers.ts';
import { publicSounds } from '../domain/sample-catalog.ts';
import { p1ExtraSounds } from '../domain/sample-recordings-p1-extra.ts';
import { iowaArchiveEntry } from '../domain/sample-recordings-iowa.ts';
import { voices } from '../domain/catalog.js';

const [horn] = p1ExtraSounds;

function aiff24(frames: number[][]) {
  const channels = frames[0].length;
  const body = frames.length * channels * 3;
  const buffer = Buffer.alloc(54 + body);
  buffer.write('FORM', 0);
  buffer.writeUInt32BE(buffer.length - 8, 4);
  buffer.write('AIFFCOMM', 8);
  buffer.writeUInt32BE(18, 16);
  buffer.writeUInt16BE(channels, 20);
  buffer.writeUInt32BE(frames.length, 22);
  buffer.writeUInt16BE(24, 26);
  Buffer.from('400eac44000000000000', 'hex').copy(buffer, 28);
  buffer.write('SSND', 38);
  buffer.writeUInt32BE(8 + body, 42);
  let at = 54;
  for (const frame of frames)
    for (const value of frame) {
      buffer.writeIntBE(value, at, 3);
      at += 3;
    }
  return buffer;
}

test('24-bit Iowa AIFF decodes every frame in channel order', () => {
  const { sampleRate, channelData } = decodeAiff(aiff24([[-8388608, 4194304], [2097152, -1]]));
  assert.equal(sampleRate, 44100);
  assert.deepEqual(channelData[0], new Float32Array([-1, 0.25]));
  assert.deepEqual(channelData[1], new Float32Array([0.5, -1 / 8388608]));
  assert.throws(() => decodeAiff(aiff24([[1, 2]]).subarray(0, 56)), /格式或长度/);
});

test('Iowa horn fills MIDI 34–77 chromatically with one pinned ff file per key', () => {
  assert.equal(horn.key, 'p1-iowa-horn');
  assert.ok(horn.requireRoots);
  assert.equal(horn.zones[0].root, 67);
  const roots = horn.zones.map((zone) => zone.root).sort((a, b) => a - b);
  assert.deepEqual(roots, Array.from({ length: 44 }, (_, i) => 34 + i));
  assert.equal(new Set(horn.zones.map((zone) => zone.sha256)).size, 44);
  for (const zone of horn.zones) {
    assert.match(zone.source, /^https:\/\/theremin\.music\.uiowa\.edu\/sound%20files\/MIS%20Pitches%20-%202014\/Brass\/Horn\/Horn\.ff\.[A-G]b?\d\.stereo\.aif$/);
    assert.ok(zone.bytes > 500_000 && zone.bytes < 4 * 1024 * 1024);
    assert.ok(zone.recordedDurationMs! > 2000 && zone.recordedDurationMs! < 15000);
    assert.equal(zone.layer.source, zone.source);
    assert.equal(zone.layer.articulation, 'sustain');
    // Only the AIFF gate entry, not a renamed lookalike, is accepted.
    assert.equal(iowaArchiveEntry(zone.sha256, zone.source), zone);
    assert.equal(iowaArchiveEntry(zone.sha256, zone.source.replace('.aif', '.aiff')), undefined);
  }
  assert.ok(horn.gaps!.some((gap) => gap.includes('仅 ff')));
});

test('Catalog registers the follow-up batch without changing earlier keys', () => {
  const item = publicSounds.find((sound) => sound.key === horn.key)!;
  assert.equal(item.file, 'Horn.ff.G4.stereo.aif');
  assert.equal(item.pitch, 'G4');
  assert.ok(publicSounds.find((sound) => sound.key === 'vsco-horn'));
  assert.equal(new Set(publicSounds.map((sound) => sound.key)).size, publicSounds.length);
});

test('Former horn gap selects zero-shift recordings and missing articulations stay missing', () => {
  const voice = voices.findIndex(({ id }) => id === 'harp');
  const entries = horn.zones.map((zone) => ({ ...zone, id: 'harp' }));
  for (let pitch = 61; pitch <= 73; pitch++) {
    const chosen = selectRecording(entries, voice, { pitch, velocity: 0.2, articulation: 'sustain' });
    assert.equal(chosen.kind, 'recording');
    if (chosen.kind === 'recording') assert.equal(chosen.shift, 0);
  }
  const short = selectRecording(entries, voice, { pitch: 67, velocity: 0.5, articulation: 'staccato' });
  assert.equal(short.kind, 'missing');
  assert.equal(publicZones(horn.zones, { roots: '60-74' }).length, 15);
  assert.throws(() => publicZones(horn.zones, { roots: '78' }), /缺少实录/);
  assert.throws(() => publicZones(horn.zones, { roots: '67', articulation: 'crescendo' }), /缺少实录/);
});
