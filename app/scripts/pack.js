import { skillPaths } from '../native/skill-files.ts';
import { compile } from './compile.ts';
import { notices } from './notices.js';
import { buildIcons } from './icons.js';
import { buildSync } from 'esbuild';
import { buildCli } from './build-cli.js';
import {
  cpSync,
  writeFileSync,
  existsSync,
  readFileSync,
  mkdirSync,
  renameSync,
  copyFileSync,
  constants,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { homedir } from 'node:os';
import binary from 'electron';

const mac = process.platform === 'darwin';
if (!mac && process.platform !== 'win32') throw Error('请在 Windows 或 macOS 本机构建');
const target = process.env.RSNOTE_DIST
  ? resolve(process.env.RSNOTE_DIST)
  : resolve('release', mac ? 'RSNote.app' : 'RSNote-win-' + process.arch);
const runtime = mac ? resolve(dirname(binary), '../..') : dirname(binary);
const resources = join(target, mac ? 'Contents/Resources' : 'resources');
if (existsSync(target)) throw Error('构建目录已存在，请先移走旧产物 ' + target);
cpSync(runtime, target, {
  recursive: true,
  verbatimSymlinks: true,
  filter: (p) => !p.endsWith('default_app.asar'),
});
const folder = join(resources, 'app');
mkdirSync(folder, { recursive: true });
compile(folder);
writeFileSync(
  join(folder, 'package.json'),
  JSON.stringify({ ...JSON.parse(readFileSync('package.json', 'utf8')), main: 'native/main.js' }),
);
for (const item of [...skillPaths, 'rsnote.py'])
  cpSync(item, join(folder, item), { recursive: true });
buildSync({
  entryPoints: ['native/minecraft.js'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: join(folder, 'native/minecraft.js'),
});
buildSync({
  entryPoints: ['native/samples.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  banner: {
    js: "import { createRequire as rsCreateRequire } from 'node:module'; const require = rsCreateRequire(import.meta.url);",
  },
  outfile: join(folder, 'native/samples.js'),
});
execFileSync(process.execPath, ['--check', join(folder, 'native/samples.js')]);
notices(folder);
if (mac) {
  for (const name of ['LICENSE', 'LICENSES.chromium.html'])
    copyFileSync(join(runtime, '..', name), join(folder, 'licenses', 'electron-' + name));
}
buildIcons(resources);
buildCli(join(mac ? resources : target, 'bin'));
if (mac) {
  const plist = join(target, 'Contents/Info.plist');
  for (const [key, value] of Object.entries({
    CFBundleIdentifier: 'local.rsnote.editor',
    CFBundleDisplayName: 'RSNote',
    CFBundleName: 'RSNote',
    CFBundleIconFile: 'RSNote.icns',
    CFBundleExecutable: 'RSNote',
    CFBundleVersion: JSON.parse(readFileSync('package.json', 'utf8')).version,
    CFBundleShortVersionString: JSON.parse(readFileSync('package.json', 'utf8')).version,
  })) {
    execFileSync('plutil', ['-replace', key, '-string', value, plist]);
  }
  renameSync(join(target, 'Contents/MacOS/Electron'), join(target, 'Contents/MacOS/RSNote'));
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', target]);
  execFileSync('codesign', ['--verify', '--deep', '--strict', target]);
} else {
  copyFileSync(
    join(resources, 'RSNote.ico'),
    join(resources, 'RSNote-' + JSON.parse(readFileSync('package.json', 'utf8')).version + '.ico'),
  );
  const exe = join(target, 'RSNote.exe');
  renameSync(join(target, 'electron.exe'), exe);
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
  execFileSync(resolve('node_modules/rcedit/bin/rcedit-x64.exe'), [
    exe,
    '--set-icon',
    join(resources, 'RSNote.ico'),
    '--set-version-string',
    'FileDescription',
    'RSNote',
    '--set-version-string',
    'ProductName',
    'RSNote',
    '--set-version-string',
    'InternalName',
    'RSNote',
    '--set-version-string',
    'CompanyName',
    'SquirrelSong5',
    '--set-version-string',
    'OriginalFilename',
    'RSNote.exe',
    '--set-file-version',
    version,
    '--set-product-version',
    version,
  ]);
}
console.log(target);
if (process.argv.includes('--local')) {
  const profile = join(
    mac ? join(homedir(), 'Library/Application Support') : process.env.APPDATA,
    'RSNote',
  );
  mkdirSync(profile, { recursive: true });
  const path = join(profile, 'media.json');
  if (!existsSync(path)) copyFileSync('.local/media.json', path, constants.COPYFILE_EXCL);
  else if (!readFileSync(path).equals(readFileSync('.local/media.json')))
    throw Error('已有不同素材包，保留原文件 ' + path);
  console.log('Private media outside app', path);
}
