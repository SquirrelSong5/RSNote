import { launchElectron, useTestMedia } from './headless.ts';
import { resolve, join } from 'node:path';
import {
  existsSync,
  readFileSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
} from 'node:fs';
import assert from 'node:assert/strict';
import { readNbs } from '../domain/codecs.js';
import { blank, clip, note, uid } from '../domain/score.js';
import { voices } from '../domain/catalog.js';
import { requireHostedDesktop } from './isolated.ts';
requireHostedDesktop('Packaged Electron');
mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/bank-'));
const project = blank();
project.name = '音色核对';
project.revision = uid();
project.tracks[0].clips = [
  clip(
    0,
    400,
    voices.map((_, i) => note(20 * i, i, 12)),
  ),
];
writeFileSync(join(dir, 'bank.rsn'), JSON.stringify({ format: 'RSNote-prototype-1', project }));
useTestMedia(dir);
const app = await launchElectron({
  executablePath: resolve(process.env.RSNOTE_DIST || 'release/RSNote-win-x64', 'RSNote.exe'),
  profile: dir,
});
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  await app.evaluate(({ dialog }, dir) => {
    dialog.showSaveDialog = async (_, opts) => ({
      filePath: dir + '/bank.' + opts.filters[0].extensions[0],
    });
  }, dir);
  await page.waitForSelector('[data-a=new]');
  await page.locator('#file').setInputFiles(join(dir, 'bank.rsn'));
  await page.waitForSelector('#grid');
  for (const ext of ['wav', 'nbs']) {
    await page.click('[data-a="menu:0"]');
    await page.click('#popup [data-a=export]');
    await page.selectOption('#format', ext);
    await page.click('dialog button[type=submit]');
    await page.waitForSelector('dialog', { state: 'hidden' });
  }
  const wav = readFileSync(join(dir, 'bank.wav'));
  const rate = wav.readUInt32LE(24);
  assert.equal(rate, 32000);
  const notes = readNbs(readFileSync(join(dir, 'bank.nbs'))).flatMap((r) => r.ns);
  assert.equal(notes.length, 20);
  for (const [i, v] of voices.entries()) {
    assert.equal(notes[i].i, i);
    const offset = 44 + i * rate * 4;
    let peak = 0;
    for (let j = 0; j < rate; j += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(offset + j)));
    assert.ok(peak > 100);
    console.log(i, v.name, v.label, v.id, v.block, peak);
  }
} finally {
  await app.close();
}
