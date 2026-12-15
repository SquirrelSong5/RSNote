import { voices } from './catalog.js';
import releases from './releases.json' with { type: 'json' };
import type { CircuitPlan } from './circuit.ts';

export function headProps(gameVersion?: string): Record<string, string> {
  return gameVersion === '1.20' || gameVersion === '1.20.1'
    ? { rotation: '0' }
    : { rotation: '0', powered: 'false' };
}

export function hasHeadSkin(gameVersion?: string) {
  const index = releases.indexOf(gameVersion);
  return index >= 0 && index <= releases.indexOf('1.21.9');
}

// Anchor the skin to the first selected note's persistent UUID. Independent structure
// and pack exports must agree, even when generated in separate processes.
export function headTexture(i: number, plan: CircuitPlan) {
  const key = plan.sounds.events[0].noteId;
  if (typeof key !== 'string' || !/^[a-z0-9_-]{1,64}$/i.test(key))
    throw Error('头颅音色缺少有效的音符标识。');
  return 'rsnote:module/' + key.toLowerCase() + '/' + voices[i].id;
}

export const skinPath = (texture: string) =>
  'assets/rsnote/textures/' + texture.slice('rsnote:'.length) + '.png';

// A small speaker cabinet. Use the exact same UVs and pixels in the preview and resource pack.
// The hat layer stays transparent. No remote texture or global player skin is involved.
export function headSkin(i: number): Uint8ClampedArray<ArrayBuffer> {
  const rgba = new Uint8ClampedArray(64 * 64 * 4);
  const accent = parseInt(voices[i].color.slice(1), 16);
  const colors = [0x171922, 0x333745, 0x585e70, accent, 0xfff4d4];
  function face(u: number, v: number, rows: string[]) {
    rows.forEach((line, y) =>
      [...line].forEach((c, x) => {
        const rgb = colors[Number(c)];
        rgba.set([rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255], 4 * ((v + y) * 64 + u + x));
      }),
    );
  }
  const grille = [
    '22222222',
    '13333331',
    '10000001',
    '10303031',
    '13030301',
    '10303031',
    '11000011',
    '00000000',
  ];
  face(0, 8, grille);
  face(16, 8, grille);
  face(24, 8, grille);
  face(8, 8, [
    '22222222',
    '13433331',
    '11022011',
    '10200201',
    '10233201',
    '10200201',
    '11022011',
    '00000000',
  ]);
  face(8, 0, [
    '12222221',
    '23333332',
    '23000032',
    '23003032',
    '23303032',
    '23033332',
    '23111132',
    '12222221',
  ]);
  face(16, 0, grille);
  return rgba;
}
