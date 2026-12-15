import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { decode, pcm, render } from '../cli/audio.js';
import { blank } from '../domain/score.js';
import type { Sample } from '../domain/samples.ts';
import { validate } from '../domain/validate.js';
import { midi } from '../domain/pitch.ts';
import { selectSample } from '../domain/multisample.ts';
import type { PublicSound } from '../domain/sample-catalog.ts';
import { serialize, hash } from '../native/storage.js';
import { makePublicInstrument } from '../native/public-instrument.ts';
import { makeSample, gamePack, readPack } from '../native/samples.ts';
import { publicAudio } from '../native/sample-cache.ts';

// Compare against the single original at the same concert pitch. The old sax
// is the only default no longer present in the active catalog.
export const oldSax = {
  source:
    'https://raw.githubusercontent.com/nbrosowsky/tonejs-instruments/622c2f1c32c8cfce4158ddc3eb26e518ddef37e5/samples/saxophone/Fs4.ogg',
  sha256: '65a7c17a4faa7fc48eac2defe2053850d88945f2a3591c5da5d7d41a95184eb8',
  license:
    'nbrosowsky / tonejs-instruments · CC BY 3.0 · https://creativecommons.org/licenses/by/3.0/',
};

export async function compareInstrument(item: PublicSound, profile: string, output: string) {
  const { key } = item;
  const id = 'harp',
    i = 0;
  const samples = await makePublicInstrument({ id, key }, profile);
  assert.equal(samples.length, item.zones?.length ?? 1);
  const file = join(output, key + '.rsn');
  const doc = {
    format: 'RSNote-prototype-1',
    project: {
      ...blank(),
      revision: crypto.randomUUID(),
      name: key,
      gameVersion: '26.1.2',
      samples,
    },
  };
  await writeFile(file, serialize(doc));
  const { project } = validate(JSON.parse(await readFile(file, 'utf8')));
  const pack = await gamePack(project);
  const restored = await readPack(pack);
  const metadata = ({ root, source, license, unpitched, ogg }: Sample) => ({
    root,
    source,
    license,
    unpitched,
    hash: hash(ogg),
  });
  assert.deepEqual(restored.map(metadata), samples.map(metadata));
  const defaultSample = samples.find((s) => s.source === item.source);
  assert.equal(defaultSample.sha256, item.sha256);
  const previous =
    key === 'saxophone'
      ? await makeSample({
          id,
          ...oldSax,
          file: 'saxophone-Fs4.ogg',
          bytes: await publicAudio({ ...item, ...oldSax }, profile),
          root: 66,
        })
      : { ...defaultSample, unpitched: undefined };
  const root = previous.root ?? midi(12, i);
  const offsets = [-7, -3, 0, 4, 7, 0];
  const notes = offsets.map((offset, index) => ({
    i,
    k: 12 + root + offset - midi(12, i),
    a: 0.55,
    t: index * 6,
  }));
  const selected = notes.map((n) => selectSample(restored, i, midi(n.k, i)));
  if (item.unpitched) assert.ok(selected.every((s) => s.shift === 0));
  else assert.ok(new Set(selected.map((s) => s.root)).size >= 2, key);
  const waves = [];
  for (const bank of [[previous], restored]) {
    const { data, sampleRate } = await decode(
      await render(notes, { ...project, samples: bank }, {}, 0, 65),
    );
    let peak = 0,
      energy = 0;
    for (let j = 0; j < data.length; j++) {
      data[j] *= Math.min(1, (data.length - j - 1) / (sampleRate * 0.08));
      peak = Math.max(peak, Math.abs(data[j]));
      energy += data[j] ** 2;
    }
    assert.ok(peak > 0.001 && Number.isFinite(energy), key);
    waves.push({ data, sampleRate, peak, rms: Math.sqrt(energy / data.length) });
  }
  const target = Math.min(0.07, ...waves.map((w) => (0.85 * w.rms) / w.peak));
  for (const [index, w] of waves.entries()) {
    await writeFile(
      join(output, key + (index ? '-new.wav' : '-old.wav')),
      pcm(
        w.data.map((x) => (x * target) / w.rms),
        w.sampleRate,
      ),
    );
  }
  return {
    key,
    roots: samples.map((x) => x.root),
    notes: notes.map((n) => midi(n.k, i)),
    selected: selected.map((s) => s.root),
    shift: selected.map((s) => s.shift),
    rms: target,
    bytes: pack.length,
    source: item.source,
    license: item.license,
  };
}
