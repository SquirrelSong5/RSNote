import { publicSounds, validateSamples, type Sample, type SampleInput } from '../domain/samples.ts';
import { normalizePublicSound } from '../domain/sample-catalog.ts';
import { decode } from '../cli/audio.js';
import { hash } from './storage.js';
import { encodeMono, makeSample } from './samples.ts';
import { instrumentAudio, selectedRecordings } from './sample-cache.ts';
import { voices } from '../domain/catalog.js';
import { projectSoundBudget, recordedFilename, type PublicSelection } from '../domain/recorded-public-sound.ts';
import { isMonoVorbis } from '../domain/audio-format.ts';

export async function makePublicInstrument(
  { key, id, name, roots, articulation, velocity, notes }: SampleInput & PublicSelection,
  profile?: string,
  list?: Sample[],
): Promise<Sample[]> {
  const item = publicSounds.find((x) => x.key === key);
  if (!item) throw Error('公共音色不存在');
  if (!voices.some((v) => v.id === id)) throw Error('请选择音符盒槽位');
  const zones = selectedRecordings(item, { roots, articulation, velocity, notes });
  if (!zones)
    return [await makeSample({ key, id, name, unpitched: item.unpitched }, profile, list)];
  const sourceBytes = zones.reduce((total, zone) => total + (zone.bytes ?? 0), 0);
  if ((sourceBytes * 4) / 3 > projectSoundBudget)
    throw Error('选中录音超过工程 32 MiB 限制，请缩小 MIDI 范围或选择力度');
  const buffers = await instrumentAudio(item, profile, list, zones);
  const samples: Sample[] = [];
  for (const [index, zone] of zones.entries()) {
    const raw = buffers[index];
    if (zone.layer) {
      samples.push(
        await makeSample({
          id,
          root: zone.root,
          name: name?.trim() || item.title,
          file: recordedFilename(zone.source),
          bytes: raw,
          layer: zone.layer,
          license: [
            item.provider,
            item.license,
            item.homepage,
            item.licenseUrl,
            'RSNote mono Ogg Vorbis',
          ].join(' · '),
        }),
      );
      continue;
    }
    const { data, sampleRate } = await decode(raw);
    if (data.length > sampleRate * 15) throw Error('公共音色超过 15 秒');
    normalizePublicSound(item.key, data);
    const primary = zone.source === item.source;
    const ogg =
      isMonoVorbis(raw)
        ? raw
        : await encodeMono(data, sampleRate);
    const original = primary ? raw : ogg;
    samples.push({
      id,
      root: zone.root,
      name: name?.trim() || item.title,
      file: primary ? item.file : item.key + '-' + zone.root + '.ogg',
      source: zone.source,
      license: item.license + (primary ? '' : ' · RSNote mono Ogg Vorbis'),
      original: original.toString('base64'),
      sha256: hash(original),
      ogg: ogg.toString('base64'),
    });
  }
  validateSamples(samples, [id]);
  return samples;
}
