import { sampleKey, selectSample } from '../domain/multisample.ts';
import { selectRecording, type RecordingLayer, type RecordingRequest } from '../domain/recording-layers.ts';
import { midi } from '../domain/pitch.ts';
import { bytes } from '../domain/score.js';
import { decodeAiff } from '../domain/aiff-pcm.ts';

type Entry = { id?: string; ogg: string; original?: string; root?: number; unpitched?: boolean; layer?: RecordingLayer };
type Recording = Omit<Entry, 'ogg'> & { buffer: AudioBuffer };
const zones = new WeakMap<AudioBuffer, Recording[]>();

function decodeSource(ctx: AudioContext, data: Uint8Array<ArrayBuffer>) {
  if (data[0] !== 70 || data[1] !== 79 || data[2] !== 82 || data[3] !== 77)
    return ctx.decodeAudioData(data.buffer);
  const { sampleRate, channelData } = decodeAiff(data);
  const buffer = ctx.createBuffer(channelData.length, channelData[0].length, sampleRate);
  channelData.forEach((channel, index) => buffer.copyToChannel(channel, index));
  return buffer;
}

// Keep bank[i] a playable AudioBuffer for older consumers and sliced banks.
export async function decodeZones(ctx: AudioContext, samples: Entry[], i: number, fallback?: AudioBuffer) {
  const records = await Promise.all(
    samples.map(async ({ id, root, unpitched, ogg, original, layer }) => ({
      id,
      root,
      unpitched,
      layer,
      buffer: await decodeSource(ctx, bytes(layer ? original : ogg)),
    })),
  );
  const primary = selectSample(records, i, midi(12, i)).sample?.buffer ?? fallback ??
    ctx.createBuffer(1, 1, ctx.sampleRate);
  zones.set(primary, records);
  return primary;
}

export function pickRecording(base: AudioBuffer, i: number, request: RecordingRequest) {
  const result = selectRecording(zones.get(base), i, request);
  return { ...result, buffer: result.kind === 'missing' ? undefined : result.sample?.buffer ?? base };
}

export function bufferBySampleKey(base: AudioBuffer, key: string) {
  return zones.get(base)?.find((s) => sampleKey(s) === key)?.buffer;
}

export function pickBuffer(base: AudioBuffer, i: number, target: number, center = target) {
  const { sample, root, shift, kind } = selectSample(zones.get(base), i, target, center);
  return { buffer: sample?.buffer ?? base, root, shift, kind };
}
