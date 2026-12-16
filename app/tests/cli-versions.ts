// Isolated offscreen window and profile. No user projects or native dialogs.
import { launchElectron } from './headless.ts';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';

mkdirSync('test-output', { recursive: true });
const profile = mkdtempSync(resolve('test-output/cli-versions-'));
const file = (s: string) => join(profile, s);
console.log(profile);
const packed = process.env.RSNOTE_TEST_CLI;
let session = 'first';
const cli = (args: string[], ops?: unknown) =>
  JSON.parse(
    execFileSync(
      packed || process.execPath,
      [...(packed ? [] : ['cli/main.js']), ...args, '--json'],
      {
        windowsHide: true,
        encoding: 'utf8',
        input: JSON.stringify(ops),
        env: {
          ...process.env,
          RSNOTE_SESSION: session,
          RSNOTE_PROFILE: profile,
          RSNOTE_AUDIO_SINK: profile,
        },
      },
    ),
  );
writeFileSync(file('preferences.json'), JSON.stringify({ directory: profile, auto: false }));
const base = file('base.rsn');
cli(['new', '--game', '26.1.2', '--template', 'sample', '--name', '版本跟随', '--out', base]);
const original = readFileSync(base, 'utf8');
const draft = cli(['projects', 'draft', base]);
const edit = (src: string, name: string, t: number) =>
  cli(
    ['edit', file(src), '--ops', '-', '--out', file(name)],
    [{ op: 'note.set', track: 1, start: t, end: t + 1, transpose: 1 }],
  );
const app = await launchElectron({ profile });
try {
  const p = await app.firstWindow();
  const errors: string[] = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => {
    errors.push(d.message());
    void d.dismiss();
  });
  p.setDefaultTimeout(6500);
  await p.context().setOffline(true);
  await p.setViewportSize({ width: 1200, height: 800 });
  await p.locator('#all-projects').click();
  await p.locator('[data-remove="' + draft.id + '"]').click();
  await p.locator('[data-open="' + draft.id + '"]').waitFor({ state: 'detached' });
  await p.locator('#project-removed').click();
  await p.locator('[data-restore="' + draft.id + '"]').click();
  await p.locator('[data-restore="' + draft.id + '"]').waitFor({ state: 'detached' });
  await p.locator('#project-removed').click();
  await p.locator('[data-open="' + draft.id + '"]').waitFor();
  await p.screenshot({ path: file('list.png') });
  await p.locator('.project-line').filter({ hasText: 'base.rsn' }).locator('[data-open]').click();
  await p.locator('#grid').waitFor();
  const rev = () => cli(['desktop', 'status']).revision;
  const follow = () => cli(['desktop', 'settings']).follow;
  const snap = async (name: string) => p.screenshot({ path: file(name + '.png') });
  const opened = async (name: string, version: string) => {
    await p.waitForFunction((f) => document.title.includes(f), name);
    assert.equal(rev(), version);
    assert.equal(follow(), true);
    await p.locator('#cli-overlay .cli-hit').first().waitFor();
    await snap(name);
  };
  const start = rev();
  edit('base.rsn', 'off.rsn', 6);
  await p.waitForTimeout(800);
  assert.equal(rev(), start);
  cli(['desktop', 'settings', '--ops', '-'], { follow: true });
  const a = edit('base.rsn', 'ver1.rsn', 6);
  await opened('ver1.rsn', a.revision);
  const b = edit('base.rsn', 'ver2.rsn', 222);
  await opened('ver2.rsn', b.revision);
  assert.ok(cli(['desktop', 'status']).scroll > 300);
  session = 'other';
  edit('base.rsn', 'parallel.rsn', 231);
  await p.waitForTimeout(950);
  assert.equal(rev(), b.revision);
  session = 'first';
  const c = edit('ver2.rsn', 'complete.rsn', 6);
  await opened('complete.rsn', c.revision);
  assert.equal(cli(['desktop', 'status']).scroll, 0);
  const dirty = cli(
    ['desktop', 'edit', '--revision', c.revision, '--ops', '-'],
    [{ op: 'project', name: '保留未保存改动' }],
  );
  edit('complete.rsn', 'blocked.rsn', 231);
  await p.waitForTimeout(1100);
  assert.equal(rev(), dirty.revision);
  assert.equal(readFileSync(base, 'utf8'), original);
  await p.locator('#studio [data-a="home"]').click();
  await p.locator('#all-projects').click();
  const fileRow = p.locator('.project-line').filter({ hasText: 'base.rsn' });
  await fileRow.locator('[data-remove]').click();
  await fileRow.waitFor({ state: 'detached' });
  assert.equal(readFileSync(base, 'utf8'), original);
  assert.deepEqual(errors, []);
  console.log('Version follow and recoverable list removal verified');
} finally {
  await app.close();
}
