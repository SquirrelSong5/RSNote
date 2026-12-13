// Run only in a clean build copy after extracting licenses/sources/relink.tar.gz into relink/.
import { buildSync } from 'esbuild';
import { resolve } from 'node:path';
import { writeFileSync } from 'node:fs';

for (const [format, name, module] of [
  ['mp3', 'mpg123-decoder', 'MPEGDecoder'],
  ['flac', '@wasm-audio-decoders/flac', 'FLACDecoder'],
  ['vorbis', '@wasm-audio-decoders/ogg-vorbis', 'OggVorbisDecoder'],
]) {
  const base = 'decode-' + format;
  const root = format === 'flac' ? 'relink/flac' : 'node_modules/' + name;
  const { outputFiles } = buildSync({
    absWorkingDir: resolve('relink/packages', base),
    entryPoints: ['src/' + base + '.src.js'],
    platform: 'node',
    format: 'esm',
    bundle: true,
    write: false,
    alias: {
      [name]: resolve(root, 'src', module + '.js'),
      'codec-parser': resolve('relink/codec-parser/index.js'),
    },
    inject: format === 'vorbis' ? [] : ['../_build/text-decoder.js'],
  });
  writeFileSync(resolve('node_modules/@audio', base, base + '.js'), outputFiles[0].contents);
}
