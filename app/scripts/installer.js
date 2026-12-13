import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
  copyFileSync,
  chmodSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import manifest from '../package.json' with { type: 'json' };

const mac = process.platform === 'darwin';
const src = resolve(
  process.env.RSNOTE_DIST || (mac ? 'release/RSNote.app' : 'release/RSNote-win-' + process.arch),
);
const out = resolve(
  'release/RSNote-Setup-' + manifest.version + '-' + process.arch + (mac ? '.pkg' : '.exe'),
);
const work = mkdtempSync(join(tmpdir(), 'rsnote-installer-'));
function windows() {
  const entries = readdirSync(src, { recursive: true });
  if (
    !entries.includes('bin\\rsnote.exe') ||
    !entries.includes('RSNote.exe') ||
    entries.some((x) => /media\.json|\.rsnp?$|\.local|\.bak$|[$"]/i.test(x))
  )
    throw Error('请使用干净的 pack 构建目录');
  const list = join(work, 'files.nsh');
  // Uninstall only package files. Keep user-created files and nonempty folders.
  const lines = [];
  function visit(sub) {
    for (const item of readdirSync(join(src, sub), { withFileTypes: true })) {
      const path = join(sub, item.name);
      if (item.isDirectory()) visit(path);
      lines.push((item.isDirectory() ? 'RMDir' : 'Delete') + ' "$INSTDIR\\' + path + '"');
    }
  }
  visit('');
  writeFileSync(list, lines.join('\n') + '\n');
  execFileSync(
    process.env.MAKENSIS || 'makensis.exe',
    [
      '/V2',
      '/INPUTCHARSET',
      'UTF8',
      '/DVERSION=' + manifest.version,
      '/DSRC=' + src,
      '/DOUT=' + out,
      '/DFILES=' + list,
      resolve('installer/windows.nsi'),
    ],
    { stdio: 'inherit' },
  );
}
function macOS() {
  copyFileSync('installer/postinstall', join(work, 'postinstall'));
  chmodSync(join(work, 'postinstall'), 0o755);
  execFileSync(
    'pkgbuild',
    [
      '--component',
      src,
      '--install-location',
      '/Applications',
      '--scripts',
      work,
      '--identifier',
      'local.rsnote.editor.pkg',
      '--version',
      manifest.version,
      out,
    ],
    { stdio: 'inherit' },
  );
}
try {
  if (existsSync(out)) throw Error('安装包已存在 ' + out);
  if (mac) macOS();
  else if (process.platform === 'win32') windows();
  else throw Error('需要 Windows 或 macOS');
  console.log(out);
} finally {
  rmSync(work, { recursive: true, force: true });
}
