import { crc32, deflateSync } from 'node:zlib';
export function png(data: Uint8ClampedArray, frameWidth: number, frameHeight: number) {
  function word(n: number) {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
  }
  function chunk(name: string, bytes: Buffer) {
    const body = Buffer.concat([Buffer.from(name), bytes]);
    return Buffer.concat([word(bytes.length), body, word(crc32(body))]);
  }
  const header = Buffer.concat([word(frameWidth), word(frameHeight), Buffer.from([8, 6, 0, 0, 0])]);
  const stride = frameWidth * 4,
    raw = Buffer.alloc((stride + 1) * frameHeight);
  for (let y = 0; y < frameHeight; y++)
    raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
