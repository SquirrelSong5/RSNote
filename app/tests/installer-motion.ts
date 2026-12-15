// Run from app with node tests/installer-motion.ts on a disposable GitHub-hosted Windows x64 runner.
// Only compiles the WPF preview. No NSIS process or installed application is launched.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import manifest from '../package.json' with { type: 'json' };
import { requireHostedDesktop } from './isolated.ts';
requireHostedDesktop('WPF motion');
const folder = mkdtempSync(join(tmpdir(), 'rsnote-motion-'));
console.log(folder);
const framework = join(process.env.WINDIR!, 'Microsoft.NET/Framework64/v4.0.30319');
const preview = join(folder, 'MotionPreview.exe');
execFileSync(
  join(framework, 'csc.exe'),
  [
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    '/codepage:65001',
    '/define:MOTION_TEST',
    '/out:' + preview,
    ...['PresentationFramework', 'PresentationCore', 'WindowsBase'].map(
      (name) => '/reference:' + join(framework, 'WPF', name + '.dll'),
    ),
    '/reference:System.Xaml.dll',
    '/reference:System.Windows.Forms.dll',
    '/resource:' + resolve('installer/Setup.xaml') + ',Setup.xaml',
    resolve('installer/Wizard.cs'),
    resolve('tests/installer-motion.cs'),
  ],
  { windowsHide: true, stdio: 'inherit' },
);
execFileSync(preview, ['unused', join(folder, 'target'), manifest.version, folder], {
  windowsHide: true,
  timeout: 20000,
});
console.log('ms\tframe\tprogress\tred scale\tmoving');
console.log(readFileSync(join(folder, 'frames.tsv'), 'utf8'));
