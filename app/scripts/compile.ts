import ts from 'typescript';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Electron's renderer loads modules individually. Preserve module identity, including lazy imports.
export function compile(folder = resolve('.build')) {
  for (const dir of ['domain', 'native', 'ui']) {
    mkdirSync(join(folder, dir), { recursive: true });
    for (const file of readdirSync(dir)) {
      if (file.endsWith('.d.ts')) continue;
      const src = join(dir, file),
        dest = join(folder, dir, file.replace(/\.ts$/, '.js'));
      if (!/\.[jt]s$/.test(file)) {
        copyFileSync(src, dest);
        continue;
      }
      const code = readFileSync(src, 'utf8');
      const js = ts.transpileModule(code, {
        fileName: src,
        compilerOptions: {
          allowJs: true,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2023,
          rewriteRelativeImportExtensions: true,
        },
      });
      writeFileSync(dest, js.outputText);
    }
  }
  // Decoding and playback share CLI audio utilities during local development.
  mkdirSync(join(folder, 'cli'), { recursive: true });
  writeFileSync(
    join(folder, 'cli/audio.js'),
    ts.transpileModule(readFileSync('cli/audio.js', 'utf8'), {
      fileName: 'cli/audio.js',
      compilerOptions: {
        allowJs: true,
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2023,
        rewriteRelativeImportExtensions: true,
      },
    }).outputText,
  );
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) compile();
