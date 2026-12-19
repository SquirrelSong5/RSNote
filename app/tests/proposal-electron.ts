// Run from app with node tests/proposal-electron.ts. Hidden, muted Electron on
// a temporary profile and project: import a multi-track proposal, accept part
// of it, undo, save, reopen and accept the whole proposal.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { launchElectron } from './headless.ts';
import { compile } from '../scripts/compile.ts';
import { all, midi } from '../domain/score.js';
import { applyProposal } from '../domain/proposal-ops.ts';

mkdirSync(resolve('test-output'), { recursive: true });
const dir = mkdtempSync(resolve('test-output/proposal-e2e-'));
const profile = join(dir, 'profile');
const song = join(dir, 'demo.rsn'),
  take = join(dir, 'take.rsnp');
const example = resolve('../docs/examples/proposal');
const source = readFileSync(join(example, 'demo.rsn.json'), 'utf8');
writeFileSync(song, source);
writeFileSync(take, readFileSync(join(example, 'take.rsnp.json')));
const original = JSON.parse(source);
const proposal = JSON.parse(readFileSync(take, 'utf8'));
const expectOnly = applyProposal(original, proposal, { only: [2, 3, 4] }).doc.project.tracks;
const expectAll = applyProposal(original, proposal).doc.project.tracks;
mkdirSync(profile);
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', main: 'native/main.js' }));
compile(dir);
// Compare musical content only: added notes get fresh IDs on each apply.
const shape = (tracks: any[]) =>
  tracks.map((t) =>
    all({ tracks: [t] } as any)
      .map((n: any) => [n.t, midi(n.k, n.i), n.i, n.a].join(':'))
      .sort(),
  );
const disk = () => JSON.parse(readFileSync(song, 'utf8')).project.tracks;

async function session(run: (h: any) => Promise<void>) {
  const app = await launchElectron({ source: dir, profile });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    const alerts: string[] = [],
      errors: string[] = [];
    page.on('dialog', (d) => {
      alerts.push(d.message());
      d.dismiss();
    });
    page.on('pageerror', (e) => errors.push(e.message));
    const click = (id: string) => page.click('[data-a="' + id + '"]');
    const menu = async (id: string) => {
      await click('menu:3');
      await click(id);
    };
    const settle = () => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
    const save = async () => {
      await page.keyboard.press('Control+s');
      await page.evaluate(() => (window.desktop as any).preferences('get'));
      await settle();
    };
    const importProposal = async () => {
      const chooser = page.waitForEvent('filechooser');
      await menu('proposal');
      await (await chooser).setFiles(take);
      await page.waitForSelector('#bottom.trial, .trial [data-a=trialops]');
    };
    await page.waitForSelector('#entries [data-a=open]');
    const chooser = page.waitForEvent('filechooser');
    await click('open');
    await (await chooser).setFiles(song);
    await page.waitForSelector('#grid');
    await run({ page, click, save, importProposal, settle, alerts });
    assert.deepEqual(errors, []);
    assert.deepEqual(alerts, []);
  } finally {
    await app.close();
  }
}

try {
  await session(async ({ page, click, save, importProposal }) => {
    await importProposal();
    assert.match(await page.innerText('[data-a=trialops]'), /操作 4\/4/);
    assert.match(await page.innerText('#delta'), /改 6 · 增 3 · 删 1/);
    // Before and after switch without leaving the trial.
    await click('before');
    await click('after');
    // Partial: drop op 1 in the real dialog.
    await click('trialops');
    await page.getByRole('switch', { name: /^1 · 修改/ }).uncheck();
    await page.getByRole('button', { name: '试听所选' }).click();
    assert.match(await page.innerText('[data-a=trialops]'), /操作 3\/4/);
    await click('accept');
    await page.waitForSelector('[data-a=trialops]', { state: 'detached' });
    await save();
    assert.deepEqual(shape(disk()), shape(expectOnly), 'partial accept saved');
    assert.deepEqual(disk()[2], original.project.tracks[2], 'unrelated track intact');
    // One undo restores the original content.
    await page.keyboard.press('Control+z');
    await page.locator('#toast').filter({ hasText: '撤销' }).waitFor();
    await save();
    assert.deepEqual(disk(), original.project.tracks, 'undo restores original');
  });
  // Reopen: the saved file has a new revision but the same content, so the
  // fingerprinted proposal still applies; accept it whole this time.
  await session(async ({ page, click, save, importProposal }) => {
    await importProposal();
    await click('accept');
    await page.waitForSelector('[data-a=trialops]', { state: 'detached' });
    await save();
    assert.deepEqual(shape(disk()), shape(expectAll), 'full accept after reopen');
  });
  // Reopen again: the scoped tracks changed, so importing is refused.
  await session(async ({ page, click, alerts }) => {
    const chooser = page.waitForEvent('filechooser');
    await click('menu:3');
    await click('proposal');
    await (await chooser).setFiles(take);
    await page.waitForFunction(() => true);
    for (let j = 0; j < 40 && !alerts.length; j++) await page.waitForTimeout(50);
    assert.match(alerts.splice(0).join("|"), /保护区间.*已变化/);
    assert.equal(await page.locator('[data-a=trialops]').count(), 0);
  });
  console.log('proposal e2e: import, op picker, partial accept, undo, reopen, full accept, stale refusal OK');
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
