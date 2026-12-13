import { Resvg } from '@resvg/resvg-js';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// MUI2 consumes bottom-up, uncompressed BGR bitmaps. Reuse the application
// mark and the stepped piano-roll landscape from the home screen.
export function installerArt(work) {
  const logo = readFileSync('ui/rsnote.svg', 'utf8').replace(
    'width="512" height="512"',
    'width="60" height="60"',
  );
  function render(name, w, h, art) {
    const { pixels } = new Resvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${art}</svg>`,
    ).render();
    const stride = (w * 3 + 3) & ~3;
    const bmp = Buffer.alloc(54 + stride * h);
    bmp.write('BM');
    for (const [offset, value] of [
      [2, bmp.length],
      [10, 54],
      [14, 40],
      [18, w],
      [22, h],
      [34, stride * h],
    ])
      bmp.writeUInt32LE(value, offset);
    bmp.writeUInt16LE(1, 26);
    bmp.writeUInt16LE(24, 28);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const src = (y * w + x) * 4,
          dst = 54 + (h - y - 1) * stride + x * 3;
        const gray = Math.round((pixels[src] + pixels[src + 1] + pixels[src + 2]) / 3);
        for (let j = 0; j < 3; j++) bmp[dst + j] = gray;
      }
    writeFileSync(join(work, name + '.bmp'), bmp);
  }
  let steps = '';
  for (let x = 0; x < 164; x += 4) {
    const y = 150 + Math.round(16 * Math.sin(x / 35) + 7 * Math.sin(x / 17)) * 4;
    for (let row = y; row < 314; row += 4) {
      steps += `<rect x="${x}" y="${row}" width="3" height="3" fill="${row === y ? '#eeeeee' : '#aaaaaa'}" opacity="${Math.exp((y - row) / 36)}"/>`;
    }
  }
  render('welcome', 164, 314, `<rect width="164" height="314" fill="#191919"/>${steps}`);
  render(
    'header',
    150,
    57,
    `<rect width="150" height="57" fill="white"/><g transform="translate(100 9) scale(.65)">${logo}</g>`,
  );
}
