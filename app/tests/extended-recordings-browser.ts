// Takes the C1 project created by extended-recordings-evidence.ts.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { launchBrowser } from './headless.ts';
import type { Sample } from '../domain/samples.ts';

const file = process.argv[2];
if (!file) throw Error('需要指定已验收的 Iowa C1 合成工程');
const { project } = JSON.parse(await readFile(file, 'utf8'));
const samples = project.samples as Sample[];
assert.equal(samples.length, 1);
assert.equal(samples[0].root, 24);

const code = await build({
  stdin: {
    contents: `import { decodeZones, pickRecording } from './ui/sample-bank.ts';
      window.openIowa = async (samples) => {
        const context = new OfflineAudioContext(2, 1, 48000);
        const bank = await decodeZones(context, samples, 0);
        const { kind, shift, buffer } = pickRecording(bank, 0, { pitch: 24, velocity: .85 });
        return { kind, shift, seconds: buffer.duration, channels: buffer.numberOfChannels,
          hasSignal: buffer.getChannelData(0).some((frame) => Math.abs(frame) > .001) };
      };`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
});
const browser = await launchBrowser();
try {
  const page = await browser.newPage();
  await page.context().setOffline(true);
  await page.addScriptTag({ content: code.outputFiles[0].text });
  const result = await page.evaluate((samples) => (window as any).openIowa(samples), samples);
  assert.equal(result.kind, 'recording');
  assert.equal(result.shift, 0);
  assert.equal(result.channels, 2);
  assert.equal(result.hasSignal, true);
  assert.ok(Math.abs(result.seconds * 1000 - samples[0].recordedDurationMs) < 1);
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
}
