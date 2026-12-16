import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { mkdtempDisposableSync, readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildMacInstaller } from '../scripts/mac-installer.js';

test('the macOS installer pins RSNote.app to Applications', (t) => {
  const work = mkdtempDisposableSync(join(tmpdir(), 'rsnote mac installer-'));
  const src = join(work.path, 'build-location', 'RSNote.app');
  const out = join(work.path, 'RSNote.pkg');
  const payload = join(work.path, 'payload');
  const plist = join(work.path, 'components.plist');
  const helper = {
    RootRelativeBundlePath: 'Contents/Frameworks/RSNote Helper.app',
    BundleIsRelocatable: true,
  };
  const bundle = {
    RootRelativeBundlePath: 'RSNote.app',
    BundleIsRelocatable: true,
    BundleOverwriteAction: 'upgrade',
    ChildBundles: [helper],
  };
  const framework = {
    RootRelativeBundlePath: 'RSNote.app/Contents/Frameworks/Electron Framework.framework',
    BundleIsRelocatable: true,
  };
  const invoke = t.mock.method(
    childProcess,
    'execFileSync',
    (tool: string, args: string[], _options?: { input?: string }) =>
      tool === 'plutil' && args[1] === 'json' ? JSON.stringify([bundle, framework]) : '',
  );
  syncBuiltinESMExports();
  try {
    buildMacInstaller(src, work.path, out, '1.2.3');
    const calls = invoke.mock.calls.map((call) => call.arguments);
    assert.deepEqual(calls[0].slice(0, 2), ['ditto', [src, join(payload, 'RSNote.app')]]);
    assert.deepEqual(calls[1].slice(0, 2), ['pkgbuild', ['--analyze', '--root', payload, plist]]);
    assert.deepEqual(calls[3], [
      'plutil',
      ['-convert', 'xml1', '-o', plist, '-'],
      { input: JSON.stringify([
        { ...bundle, BundleIsRelocatable: false, ChildBundles: [{ ...helper, BundleIsRelocatable: false }] },
        { ...framework, BundleIsRelocatable: false },
      ]) },
    ]);
    assert.equal(calls[4][0], 'pkgbuild');
    assert.deepEqual(calls[4][1].slice(0, 6), [
      '--root', payload, '--component-plist', plist, '--install-location', '/Applications',
    ]);
    assert.equal(calls[5][0], 'pkgbuild');
    assert.equal(calls[5][1][0], '--nopayload');
    assert.equal(calls[6][0], 'productbuild');
    assert.equal(calls[6][1].at(-1), out);
    for (const [part, script] of [['app', 'installer/postinstall'], ['desktop', 'installer/mac/desktop']])
      assert.deepEqual(readFileSync(join(work.path, part, 'postinstall')), readFileSync(script));
  } finally {
    invoke.mock.restore();
    syncBuiltinESMExports();
    work.remove();
  }
});
