import { launchElectron, structureAdvanced } from './headless.ts';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ic } from '../ui/icons.ts';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/icons-'));
console.log(dir);
writeFileSync(join(dir, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
const app = await launchElectron({ profile: dir });
try {
  const p = await app.firstWindow();
  await structureAdvanced(p);
  p.setDefaultTimeout(9000);
  const errors: string[] = [];
  p.on('pageerror', (e) => errors.push(e.message));
  const click = (a: string) => p.click('[data-a="' + a + '"]');
  const shot = (name: string) =>
    p.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' });
  const check = async (sel: string, name: string) => {
    const d = await p
      .locator(sel + ' svg path')
      .first()
      .getAttribute('d');
    assert.equal(d, ic(name).match(/ d="([^"]+)"/)[1]);
  };
  async function toggle(sel: string, key = false) {
    const b = p.locator(sel);
    await check(sel, 'play');
    assert.equal(await b.innerText(), '');
    await b.click();
    await p.waitForSelector(sel + '[aria-label="暂停"]');
    await check(sel, 'pause');
    await shot(sel === '#listen' ? 'home-playing' : key ? 'playing' : 'engineering-playing');
    if (key) await p.keyboard.press('Space');
    else await b.click();
    await p.waitForSelector(sel + '[aria-label="' + (sel === '#listen' ? '继续' : '播放') + '"]');
    await check(sel, 'play');
  }
  await p.setViewportSize({ width: 1360, height: 850 });
  await toggle('#listen');
  await shot('home');
  await click('sample');
  await p.waitForSelector('#grid');
  await p.waitForSelector('#toast', { state: 'hidden' });
  await toggle('#transport [data-a=play]', true);
  for (const a of ['adapt:fit', 'engineering']) {
    if (a === 'adapt:fit') await click('menu:1');
    await click(a);
    await p.waitForSelector('dialog[open]');
    if (a === 'engineering') {
      await toggle('#eng-play');
      await check('#eng-prev', 'minus');
      await check('#eng-next', 'plus');
      await check('#eng-support', 'up');
      await p.click('#eng-support');
      const active = '.support-grid [aria-pressed=true]';
      await check(active, 'check');
      await shot('support');
      await p.locator('.support-grid [aria-pressed=false]').first().click();
      assert.equal(await p.locator('.support-grid svg:visible').count(), 1);
      await p.keyboard.press('Escape');
      await p.waitForSelector('#support-menu', { state: 'hidden' });
    } else await check('#ad-before', 'speaker');
    await shot(a.split(':')[0]);
    await p.keyboard.press('Escape');
    await p.waitForSelector('dialog[open]', { state: 'hidden' });
    await p.click('header .theme-switch');
  }
  assert.deepEqual(errors, []);
} finally {
  await app.close();
}
