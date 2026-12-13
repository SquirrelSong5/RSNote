import { Resvg } from '@resvg/resvg-js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const svg = readFileSync('ui/rsnote.svg');
const png = (size) => new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();

// ICO entries point at PNG data. Width and height zero denote 256 pixels.
function ico() {
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  const frames = sizes.map((size, index) => {
    const data = png(size),
      entry = 6 + index * 16;
    header[entry] = header[entry + 1] = size % 256;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
    return data;
  });
  return Buffer.concat([header, ...frames]);
}
function chunk(tag, data) {
  const header = Buffer.alloc(8);
  header.write(tag);
  header.writeUInt32BE(8 + data.length, 4);
  return Buffer.concat([header, data]);
}
function icns() {
  const sizes = {
    icp4: 16,
    icp5: 32,
    icp6: 64,
    ic07: 128,
    ic08: 256,
    ic09: 512,
    ic10: 1024,
    ic11: 32,
    ic12: 64,
    ic13: 256,
    ic14: 512,
  };
  return chunk(
    'icns',
    Buffer.concat(Object.entries(sizes).map(([tag, size]) => chunk(tag, png(size)))),
  );
}
export function buildIcons(dir) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'RSNote.ico'), ico());
  writeFileSync(join(dir, 'RSNote.icns'), icns());
  writeFileSync(join(dir, 'RSNote.png'), png(256));
}
