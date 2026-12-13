import { voices } from '../domain/catalog.js';
// Stylised, original material swatches. No game files in the distributable.
function swatches() {
  const colors = [
    '875635',
    'e9ba56',
    '9eaabd',
    'e8eaeb',
    'bd945e',
    'ffda32',
    '93b8ee',
    '84858a',
    'e3cd92',
    'a3dae8',
    'dfad29',
    '1fc776',
    '634435',
    'd36b12',
    'dededf',
    'e9e3cc',
    'c57550',
    'ac7459',
    '67a788',
    '43a588',
  ];
  function texture(i, top) {
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const g = c.getContext('2d');
    g.fillStyle = '#' + colors[i];
    g.fillRect(0, 0, 16, 16);
    for (let x = 0; x < 16; x++)
      for (let y = 0; y < 16; y++) {
        const hash = (x * 121 + y * 31 + x * y * 17 + i * 59) % 101;
        let a = (hash / 101 - 0.5) * ([0, 1, 7, 8, 12].includes(i) ? 0.43 : 0.14);
        if ([5, 9, 11, 14, 16, 17, 18, 19].includes(i)) {
          if (!x || !y || x === 15 || y === 15) a = -0.32;
          else if (x === 1 || y === 1 || x + y === 9 || x + y === 10) a = 0.42;
        }
        if (i === 4 && y % 4 === 0) a = -0.3;
        if (i === 10 && [3, 12].includes(y)) {
          g.fillStyle = '#a54426';
          g.fillRect(x, y, 1, 1);
          continue;
        }
        if ([10, 13, 15].includes(i) && (top ? y : x) % 4 === 1) a = -0.18;
        if ((i === 17 && hash < 22) || (i === 18 && hash < 28)) {
          g.fillStyle = i === 17 ? '#68ad93' : '#bb835f';
          g.fillRect(x, y, 1, 1);
          continue;
        }
        g.fillStyle = (a < 0 ? 'rgba(0,0,0,' : 'rgba(255,255,255,') + Math.abs(a) + ')';
        g.fillRect(x, y, 1, 1);
      }
    return c.toDataURL();
  }
  return voices.map((_, i) => [texture(i, false), texture(i, true)]);
}
export const D = {};
export async function prepareMedia(game) {
  const next = await window.desktop.media(game);
  for (const k of Object.keys(D)) delete D[k];
  Object.assign(D, next);
  if (D.blocks.some((b) => !b)) {
    const fallback = swatches();
    D.blocks = D.blocks.map((b, i) => b ?? fallback[i]);
  }
}
await prepareMedia();
