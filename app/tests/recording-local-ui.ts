// Run from app with node tests/recording-local-ui.ts [directory of verified VSCO fixtures].
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pcm } from '../cli/audio.js';
import { blank, uid } from '../domain/score.js';
import { serialize } from '../native/storage.js';
import { compile } from '../scripts/compile.ts';
import { launchElectron } from './headless.ts';

mkdirSync('test-output', { recursive: true });
const dir = mkdtempSync(resolve('test-output/recording-local-'));
const profile = join(dir, 'profile');
mkdirSync(profile);
compile(join(dir, '.build'));
copyFileSync('package.json', join(dir, 'package.json'));
writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ directory: dir, auto: false }));
const path = join(dir, 'blank.rsn');
writeFileSync(
  path,
  serialize({
    format: 'RSNote-prototype-1',
    project: { ...blank(), revision: uid(), gameVersion: '26.1.2' },
    view: { writing: true },
  }),
);

const fixture = process.argv[2];
const ranges = [
  [0, 0.49],
  [0.5, 1],
];
const entries = ['staccato', 'sustain'].flatMap((articulation, j) => {
  if (fixture) {
    const key = 'p1-flute-' + articulation;
    const rows = JSON.parse(readFileSync(join(fixture, key + '.json'), 'utf8'));
    return [0, rows.length - 1].map((index) => {
      const input = join(fixture, key + '-original-' + index + '.wav');
      const file = basename(input);
      copyFileSync(input, join(dir, file));
      return { ...rows[index], file };
    });
  }
  return ranges.map((velocity, strength) => {
    const file = articulation + '-' + strength + '.wav';
    const size = j === 0 ? 6400 : 32000;
    const wave = Float32Array.from(
      { length: size + strength * 400 },
      (_, t) => (strength + 1) * 0.1 * Math.sin(t / 15),
    );
    writeFileSync(join(dir, file), pcm(wave, 32000));
    return {
      id: 'harp',
      root: 72,
      file,
      license: 'Synthetic fixture',
      layer: { articulation, velocity, source: file },
    };
  });
});
writeFileSync(join(dir, 'takes.json'), JSON.stringify(entries));

const app = await launchElectron({ profile, source: dir });
try {
  const page = await app.firstWindow();
  await page.context().setOffline(true);
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.setInputFiles('#file', path);
  await page.click('[data-a=brush]');
  await page.click('dialog [data-a=samples]');
  await page.click('[data-slot=harp]');
  await page.click('#sample-layer-fields .disclosure-toggle');
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-op=map]');
  await (
    await chooser
  ).setFiles(['takes.json', ...entries.map((row) => row.file)].map((file) => join(dir, file)));
  await page.waitForFunction(() => document.querySelector('#sample-zone')?.children.length === 4);
  await page.click('#sample-detail .disclosure-toggle');
  const options = await page
    .locator('#sample-zone option')
    .evaluateAll((nodes) => nodes.map((option) => (option as HTMLOptionElement).value));
  await page.evaluate(() => {
    const starts = [];
    Object.assign(window, { starts });
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      starts.push({
        rate: this.playbackRate.value,
        at: args[0],
        offset: args[1],
        duration: this.buffer.duration,
        peak: this.buffer.getChannelData(0).reduce((max, x) => Math.max(max, Math.abs(x)), 0),
      });
      return Reflect.apply(start, this, args);
    };
  });
  for (const [i, option] of options.entries()) {
    await page.selectOption('#sample-zone', option);
    await page.click('[data-op=preview]');
    await page.waitForFunction((count) => (window as any).starts.length === count, i + 1);
  }
  const starts = await page.evaluate(() => (window as any).starts);
  assert.ok(starts.every(({ rate, peak }) => rate === 1 && peak > 0.01));
  assert.ok(
    Math.max(starts[0].duration, starts[1].duration) <
      Math.min(starts[2].duration, starts[3].duration),
  );
  await page.fill('#sample-root', '73');
  assert.match(await page.innerText('#sample-match'), /没有这个音高的录音/);
  await page.click('[data-op=preview]');
  assert.equal(await page.evaluate(() => (window as any).starts.length), 4);
  const overlap = await page.evaluate(async () => {
    const entry = './audio.js';
    const { wav } = await import(entry);
    const data = await wav(
      [
        { t: 0, i: 0, k: 18, a: 0.1, articulation: 'staccato' },
        { t: 1, i: 0, k: 18, a: 0.9, articulation: 'sustain' },
      ],
      2,
    );
    return { frames: (data.byteLength - 44) / 2, notes: (window as any).starts.slice(4) };
  });
  assert.deepEqual(
    overlap.notes.map(({ at, offset, rate }) => [at, offset, rate]),
    [
      [0, 0, 1],
      [0.1, 0, 1],
    ],
  );
  assert.equal(overlap.frames, Math.ceil(Math.max(2.2, 0.1 + overlap.notes[1].duration) * 32000));
  console.log(
    JSON.stringify({ dir, fixture: fixture ? 'VSCO 2 CE flute' : 'synthetic', starts, overlap }),
  );
} finally {
  await app.close();
}
