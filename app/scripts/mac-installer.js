import { execFileSync } from 'node:child_process';
import { join, posix } from 'node:path';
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
  const payload = join(work, 'payload');
  const bundle = 'RSNote.app';
  const componentsFile = join(work, 'components.plist');
  mkdirSync(payload);
  execFileSync('ditto', [src, join(payload, bundle)], { stdio: 'inherit' });
  execFileSync('pkgbuild', ['--analyze', '--root', payload, componentsFile], { stdio: 'inherit' });
  const components = JSON.parse(
    execFileSync('plutil', ['-convert', 'json', '-o', '-', componentsFile], { encoding: 'utf8' }),
  );
  const bundlePaths = components.map(({ RootRelativeBundlePath }) =>
    posix.normalize(RootRelativeBundlePath),
  );
  if (
    bundlePaths.filter((path) => path === bundle).length !== 1 ||
    bundlePaths.some((path) => path !== bundle && !path.startsWith(bundle + '/'))
  )
    throw Error('Expected only RSNote.app and its nested bundles in the macOS installer payload');
  // The postinstall script requires the CLI under /Applications/RSNote.app.
  function preventRelocation(bundles) {
    for (const entry of bundles) {
      entry.BundleIsRelocatable = false;
      if (entry.ChildBundles) preventRelocation(entry.ChildBundles);
    }
  }
  preventRelocation(components);
  execFileSync('plutil', ['-convert', 'xml1', '-o', componentsFile, '-'], {
    input: JSON.stringify(components),
  });
  component('app', 'local.rsnote.editor.pkg', 'installer/postinstall', [
    '--root',
    payload,
    '--component-plist',
    componentsFile,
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
