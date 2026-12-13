import { join } from 'node:path';
import { cpSync, copyFileSync } from 'node:fs';
export function notices(folder) {
  const dest = join(folder, 'licenses');
  cpSync('licenses', dest, { recursive: true });
  for (const dep of [
    'fflate',
    '@audio/decode-wav',
    '@audio/decode-mp3',
    '@audio/decode-flac',
    '@audio/decode-vorbis',
    'codec-parser',
    'simple-yenc',
    '@eshaz/web-worker',
  ]) {
    copyFileSync(join('node_modules', dep, 'LICENSE'), join(dest, dep.replace('/', '-') + '.txt'));
  }
}
