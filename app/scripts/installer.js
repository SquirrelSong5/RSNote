import { installerArt } from './installer-art.js';
import { buildMacInstaller } from './mac-installer.js';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { mkdtempSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import manifest from '../package.json' with { type: 'json' };

const mac = process.platform === 'darwin';
const src = resolve(
  process.env.RSNOTE_DIST || (mac ? 'release/RSNote.app' : 'release/RSNote-win-' + process.arch),
);
const out = resolve(
  process.env.RSNOTE_INSTALLER_OUT ||
    'release/RSNote-Setup-' + manifest.version + '-' + process.arch + (mac ? '.pkg' : '.exe'),
);
const work = mkdtempSync(join(process.env.RSNOTE_INSTALLER_WORK || tmpdir(), 'rsnote-installer-'));
function windows() {
  installerArt(work);
  const framework = join(
    process.env.WINDIR || 'C:/Windows',
    'Microsoft.NET/Framework64/v4.0.30319',
  );
  execFileSync(
    join(framework, 'csc.exe'),
    [
      '/nologo',
      '/target:winexe',
      '/platform:x64',
      '/codepage:65001',
      '/win32icon:' + join(src, 'resources/RSNote.ico'),
      '/out:' + join(work, 'Wizard.exe'),
      '/reference:' + join(framework, 'WPF/PresentationFramework.dll'),
      '/reference:' + join(framework, 'WPF/PresentationCore.dll'),
      '/reference:' + join(framework, 'WPF/WindowsBase.dll'),
      '/reference:System.Xaml.dll',
      '/reference:System.Windows.Forms.dll',
      '/resource:' + resolve('installer/Setup.xaml') + ',Setup.xaml',
      '/resource:' + join(work, 'welcome.bmp') + ',welcome.bmp',
      resolve('installer/Wizard.cs'),
    ],
    { windowsHide: true, stdio: 'inherit' },
  );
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
      '/DART=' + work,
      '/DFILES=' + list,
      resolve('installer/windows.nsi'),
    ],
    { windowsHide: true, stdio: 'inherit' },
  );
}
try {
  if (existsSync(out)) throw Error('安装包已存在 ' + out);
  if (mac) buildMacInstaller(src, work, out, manifest.version);
  else if (process.platform === 'win32') windows();
  else throw Error('需要 Windows 或 macOS');
  console.log(out);
} finally {
  if (!process.env.RSNOTE_INSTALLER_KEEP_WORK) rmSync(work, { recursive: true, force: true });
}
