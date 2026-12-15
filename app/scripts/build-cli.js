import { bundledSkills } from '../native/skill-files.ts';
import { notices } from './notices.js';
import { buildIcons } from './icons.js';
import { buildSync } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';

export function buildCli(dir) {
  const win = process.platform === 'win32';
  const output = join(dir, win ? 'rsnote.exe' : 'rsnote');
  if (existsSync(output)) throw Error('构建目标已存在 ' + output);
  mkdirSync(dir, { recursive: true });
  notices(dir);
  const work = mkdtempSync(join(tmpdir(), 'rsnote-sea-'));
  try {
    const main = join(work, 'cli.cjs'),
      config = join(work, 'sea.json');
    buildSync({
      entryPoints: ['cli/main.js'],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node26',
      define: { RSNOTE_SKILLS: JSON.stringify(bundledSkills('.')) },
      outfile: main,
    });
    writeFileSync(config, JSON.stringify({ main, output, disableExperimentalSEAWarning: true }));
    execFileSync(
      resolve('node_modules/node/bin', win ? 'node.exe' : 'node'),
      ['--build-sea', config],
      { windowsHide: true, stdio: 'inherit' },
    );
    if (win) {
      buildIcons(work);
      execFileSync(resolve('node_modules/rcedit/bin/rcedit-x64.exe'), [
        output,
        '--set-icon',
        join(work, 'RSNote.ico'),
        '--set-version-string',
        'FileDescription',
        'RSNote CLI',
        '--set-version-string',
        'ProductName',
        'RSNote CLI',
        '--set-version-string',
        'OriginalFilename',
        'rsnote.exe',
      ], { windowsHide: true });
    }
    if (process.platform === 'darwin') execFileSync('codesign', ['--force', '--sign', '-', output]);
    console.log(output, execFileSync(output, ['--version'], { windowsHide: true, encoding: 'utf8' }).trim());
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
