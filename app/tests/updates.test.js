import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hash } from '../native/storage.js';
import { Updates, selectUpdate } from '../native/updates.js';
import { Preferences } from '../native/preferences.js';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const payload = Buffer.from('test installer');
const file = 'RSNote-Setup-1.10.0-x64.exe';
const bytes = Buffer.from(
  ['x64.exe', 'arm64.pkg', 'x64.pkg']
    .map((ext) => hash(payload) + '  RSNote-Setup-1.10.0-' + ext)
    .join('\n'),
);
const sig = sign(null, bytes, privateKey);
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('release requires a trusted signature, newer stable version and matching architecture', () => {
  const pick = (v, platform = 'win32', arch = 'x64') =>
    selectUpdate(bytes, sig, v, platform, arch, publicKey);
  assert.equal(pick('1.9.0').name, file);
  assert.equal(pick('1.10.0'), null);
  assert.equal(pick('2.0.0'), null);
  assert.match(pick('1.0.0', 'darwin', 'arm64').url, /arm64\.pkg$/);
  assert.match(pick('1.0.0', 'darwin').url, /x64\.pkg$/);
  assert.throws(() => pick('1.0.0', 'win32', 'arm64'));
  assert.throws(() => selectUpdate(bytes, sig, '1.0.0', 'win32', 'x64'));
  assert.throws(() => selectUpdate(Buffer.from('forged'), sig, '1.0.0', 'win32', 'x64', publicKey));
});
test('background download, reuse, corruption before install and retry', async (t) => {
  const dir = temp(t),
    path = join(dir, file);
  let count = 0,
    corrupt = true;
  const request = async (url) => {
    if (url.endsWith('.sig')) return new Response(sig);
    if (url.endsWith('.txt')) return new Response(bytes);
    count++;
    return new Response(corrupt ? 'broken' : payload);
  };
  const u = new Updates({
    dir,
    current: '1.9.1',
    arch: 'x64',
    platform: 'win32',
    request,
    publicKey,
  });
  await u.check();
  assert.equal(u.status.phase, 'failed');
  assert.ok(!existsSync(path) && !existsSync(path + '.part'));
  corrupt = false;
  await Promise.all([u.check(), u.check()]);
  assert.equal(u.status.phase, 'ready');
  await u.check();
  assert.equal(count, 2);
  writeFileSync(path, 'changed');
  let started;
  await u.install((p) => (started = p));
  assert.equal(started, undefined);
  assert.equal(u.status.phase, 'failed');
  await u.check();
  await u.install((p) => (started = p));
  assert.equal(started, path);
  assert.deepEqual(readFileSync(path), payload);
});
test('preferences and local file locations survive restart without embedding paths in scores', async (t) => {
  const dir = temp(t),
    id = crypto.randomUUID(),
    file = join(dir, 'example.rsn');
  const a = new Preferences(dir, tmpdir());
  await a.change({ directory: dir, auto: false });
  writeFileSync(file, '');
  await a.remember(id, file);
  const b = new Preferences(dir, tmpdir());
  assert.deepEqual(b.settings, { directory: dir, auto: false, buildDetails: true, railWidth: null, velocityHeight: 92, velocityShown: true });
  await b.change({ buildDetails: false });
  assert.equal(new Preferences(dir, tmpdir()).settings.buildDetails, false);
  await assert.rejects(() => b.change({ buildDetails: 'yes' }));
  await b.change({ velocityHeight: 140, velocityShown: false });
  assert.equal(new Preferences(dir, tmpdir()).settings.velocityHeight, 140);
  assert.equal(new Preferences(dir, tmpdir()).settings.velocityShown, false);
  await assert.rejects(() => b.change({ velocityHeight: 9000 }));
  await assert.rejects(() => b.change({ velocityShown: 1 }));
  await b.change({ railWidth: 420 });
  assert.equal(new Preferences(dir, tmpdir()).settings.railWidth, 420);
  await assert.rejects(() => b.change({ railWidth: 12.5 }));
  await assert.rejects(() => b.change({ railWidth: '420' }));
  await b.change({ railWidth: null });
  assert.equal(new Preferences(dir, tmpdir()).settings.railWidth, null);
  assert.equal(await b.locate(id), file);
  assert.equal(await b.locate('../invalid'), undefined);
  await assert.rejects(() => b.change({ auto: 'false' }));
});
