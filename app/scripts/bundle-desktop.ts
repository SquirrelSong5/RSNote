import { build } from 'esbuild';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export async function bundleDesktop(folder: string) {
  for (const file of ['native/minecraft.js', 'native/samples.js', 'cli/audio.js', 'domain/ogg-opus.js']) {
    const entry = resolve(folder, file);
    const { outputFiles } = await build({
      entryPoints: [entry],
      bundle: true,
      platform: 'node',
      format: 'esm',
      nodePaths: [resolve('node_modules')],
      outfile: entry,
      write: false,
      banner: {
        js: "import { createRequire as rsCreateRequire } from 'node:module'; const require = rsCreateRequire(import.meta.url);",
      },
      plugins: [{
        name: 'preserve-app-imports',
        setup(build) {
          // Keep compiled app modules shared. Bundle dependencies and their embedded codec WASM.
          build.onResolve({ filter: /^\.\.?\// }, ({ importer, path }) => {
            if (importer === entry) return { path, external: true };
          });
        },
      }],
    });
    for (const output of outputFiles) writeFileSync(output.path, output.contents);
  }
}
