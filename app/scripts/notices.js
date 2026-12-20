import { skillPaths } from '../native/skill-files.ts';
import { join } from 'node:path';
import { cpSync, copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { zipSync } from 'fflate';

// Include the exact application sources needed to relink, even for an offline installation.
// Only build inputs belong here. Never traverse user profiles, test fixtures or release folders.
function applicationSource(dest) {
  const files = {};
  for (const dir of ['cli', 'domain', 'native', 'ui']) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && /\.(?:[jt]s|cjs|css|html|svg|json)$/.test(entry.name))
        files['app/' + dir + '/' + entry.name] = readFileSync(join(dir, entry.name));
    }
  }
  for (const file of [
    'native/update-key.pem', // public verification key
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'rsnote.py',
    ...skillPaths,
    'scripts/build-cli.js',
    'scripts/bundle-desktop.ts',
    'scripts/compile.ts',
    'scripts/icons.js',
    'scripts/notices.js',
    'scripts/pack.js',
    'scripts/relink.js',
  ]) files['app/' + file] = readFileSync(file);
  for (const name of ['mpg123-08247b3.tar.gz', 'relink.tar.gz'])
    files['app/licenses/sources/' + name] = readFileSync(join('licenses/sources', name));
  files.LICENSE = readFileSync('../LICENSE');
  for (const dir of ['../terms', 'licenses']) {
    for (const name of readdirSync(dir)) {
      if (/\.(txt|md)$/.test(name))
        files[(dir === 'licenses' ? 'app/licenses/' : 'terms/') + name] = readFileSync(join(dir, name));
    }
  }
  writeFileSync(join(dest, 'sources/application.zip'), zipSync(files, { level: 1 }));
}

export function notices(folder) {
  copyFileSync('../LICENSE', join(folder, 'LICENSE'));
  cpSync('../terms', join(folder, 'terms'), { recursive: true });
  const dest = join(folder, 'licenses');
  cpSync('licenses', dest, { recursive: true });
  applicationSource(dest);
  for (const dep of [
    'fflate',
    'prelude-ls',
    '@audio/decode-wav',
    '@audio/decode-mp3',
    '@audio/decode-flac',
    '@audio/decode-vorbis',
    '@audio/decode-opus',
    'codec-parser',
    'simple-yenc',
    '@eshaz/web-worker',
  ]) {
    copyFileSync(join('node_modules', dep, 'LICENSE'), join(dest, dep.replace('/', '-') + '.txt'));
  }
  // The Opus decoder bundles libopus compiled to WebAssembly (BSD-3-Clause).
  copyFileSync('node_modules/@audio/decode-opus/LICENSE.libopus', join(dest, 'libopus.txt'));
}
