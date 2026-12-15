import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeAiff } from '../domain/aiff-pcm.ts';

function stereoAiff() {
  const buffer = Buffer.alloc(62);
  buffer.write('FORM', 0);
  buffer.writeUInt32BE(buffer.length - 8, 4);
  buffer.write('AIFFCOMM', 8);
  buffer.writeUInt32BE(18, 16);
  buffer.writeUInt16BE(2, 20);
  buffer.writeUInt32BE(2, 22);
  buffer.writeUInt16BE(16, 26);
  Buffer.from('400eac44000000000000', 'hex').copy(buffer, 28);
  buffer.write('SSND', 38);
  buffer.writeUInt32BE(16, 42);
  buffer.writeInt16BE(-32768, 54);
  buffer.writeInt16BE(16384, 56);
  buffer.writeInt16BE(8192, 58);
  buffer.writeInt16BE(-16384, 60);
  return buffer;
}

test('AIFF preserves complete signed big-endian PCM and stereo channel order', () => {
  const { sampleRate, channelData } = decodeAiff(stereoAiff());
  assert.equal(sampleRate, 44100);
  assert.deepEqual(
    channelData.map((channel) => Array.from(channel)),
    [
      [-1, 0.25],
      [0.5, -0.5],
    ],
  );
});

test('AIFF rejects an incomplete chunk and a forged frame count', () => {
  const source = stereoAiff();
  assert.throws(() => decodeAiff(source.subarray(0, 60)), /格式或长度/);
  source.writeUInt32BE(4_000_000, 22);
  assert.throws(() => decodeAiff(source), /格式或长度/);
});
