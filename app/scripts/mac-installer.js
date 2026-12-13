import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, chmodSync } from 'node:fs';

export function buildMacInstaller(src, work, out, version) {
  const arm = process.arch === 'arm64';
  const resources = join(work, 'resources');
  mkdirSync(resources);
  for (const name of ['distribution.xml', 'welcome.html', 'finish.html']) {
    const template = readFileSync(join('installer/mac', name), 'utf8');
    writeFileSync(
      join(name.endsWith('.html') ? resources : work, name),
      template
        .replaceAll('@VERSION@', version)
        .replaceAll('@PLATFORM@', arm ? 'Apple Silicon' : 'Intel')
        .replaceAll('@ARCH@', arm ? 'arm64' : 'x86_64'),
    );
  }
  function component(name, identifier, script, payload) {
    const dir = join(work, name);
    mkdirSync(dir);
    copyFileSync(script, join(dir, 'postinstall'));
    chmodSync(join(dir, 'postinstall'), 0o755);
    execFileSync(
      'pkgbuild',
      [
        ...payload,
        '--scripts',
        dir,
        '--identifier',
        identifier,
        '--version',
        version,
        join(work, name + '.pkg'),
      ],
      { stdio: 'inherit' },
    );
  }
  component('app', 'local.rsnote.editor.pkg', 'installer/postinstall', [
    '--component',
    src,
    '--install-location',
    '/Applications',
  ]);
  component('desktop', 'local.rsnote.desktop', 'installer/mac/desktop', ['--nopayload']);
  execFileSync(
    'productbuild',
    [
      '--distribution',
      join(work, 'distribution.xml'),
      '--resources',
      resources,
      '--package-path',
      work,
      out,
    ],
    { stdio: 'inherit' },
  );
}
