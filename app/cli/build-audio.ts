import type { Plan, Point, ProjectMedia } from './build-plan.ts';
import { decode } from './audio.js';
import { mediaAt } from '../native/minecraft.js';
import { voices } from '../domain/catalog.js';
import { slotSample } from '../domain/voice-slots.ts';
import { synth } from '../domain/synth.js';

const rate = 24000;
function stereo(data: Float32Array) {
  const buf = Buffer.alloc(44 + data.length * 2);
  buf.write('RIFF');
  buf.writeUInt32LE(buf.length - 8, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(buf.length - 44, 40);
  let peak = 1;
  for (const x of data) peak = Math.max(peak, Math.abs(x));
  for (let i = 0; i < data.length; i++)
    buf.writeInt16LE(Math.round((data[i] * 32766) / peak), 44 + 2 * i);
  return buf;
}

export async function spatial(
  plan: Plan,
  profile: string,
  listener: Point,
  radius: number,
  project: ProjectMedia,
  end = Infinity,
) {
  const { origin, latency, gameVersion, blocks } = plan;
  const cues = (project.cues ?? []).filter((c) => c.t >= origin && c.t < end);
  const ticks = Math.max(plan.ticks, ...cues.map((c) => c.t - origin + Math.ceil(c.duration * 10)));
  if (ticks + latency > 18000) throw Error('空间试听限 30 分钟，请缩短范围');
  let bank: Record<string, string> | null | undefined;
  const samples = new Map<number, { data: Float32Array; sampleRate: number }>(),
    custom: string[] = [],
    synthetic: string[] = [];
  const frames = (ticks + latency + 20) * (rate / 10);
  const data = new Float32Array(frames * 2);
  for (const c of cues) {
    const wave = await decode(Buffer.from(c.ogg, 'base64'));
    const start = ((latency + c.t - origin) * rate) / 10;
    for (let i = 0; i + start < frames; i++) {
      const j = Math.floor((i * wave.sampleRate) / rate);
      if (j >= wave.data.length) break;
      const level = wave.data[j] * c.volume * 0.48;
      data[2 * (start + i)] += level;
      data[2 * (start + i) + 1] += level;
    }
  }
  let audible = 0;
  for (const b of blocks) {
    if (b.id !== 'note_block') continue;
    const dx = b.x - listener.x,
      dz = b.z - listener.z;
    const distance = Math.hypot(dx, b.y - listener.y, dz);
    if (distance >= radius) continue;
    audible++;
    if (!samples.has(b.i)) {
      const id = voices[b.i].id;
      const override = slotSample(project.samples, b.i)?.ogg;
      if (override) custom.push(id);
      else if (bank === undefined && gameVersion) {
        const media = await mediaAt(profile, profile, gameVersion);
        bank = media.version === gameVersion ? (media.bank ?? null) : null;
      }
      const encoded = override ?? bank?.[id];
      if (encoded) samples.set(b.i, await decode(Buffer.from(encoded, 'base64')));
      else {
        synthetic.push(id);
        samples.set(b.i, { data: synth(b.i, rate), sampleRate: rate });
      }
    }
    const { sampleRate, data: wave } = samples.get(b.i);
    const ratio = (sampleRate / rate) * 2 ** ((b.k - 12) / 12);
    const gain = 0.68 * (1 - distance / radius);
    const pan = dx / Math.max(1, distance);
    const left = gain * Math.sqrt((1 - pan) / 2),
      right = gain * Math.sqrt((1 + pan) / 2);
    const start = (latency + b.t - origin) * (rate / 10);
    for (let j = 0; j + start < frames; j++) {
      const pos = j * ratio,
        idx = Math.floor(pos);
      if (idx + 1 >= wave.length) break;
      const value = wave[idx] + (wave[idx + 1] - wave[idx]) * (pos - idx);
      data[(j + start) * 2] += value * left;
      data[(j + start) * 2 + 1] += value * right;
    }
  }
  return {
    bytes: stereo(data),
    listener,
    radius,
    audible,
    inaudible: plan.hits - audible,
    custom,
    synthetic,
    warnings: [
      ...(!audible ? ['听音范围内没有音符盒'] : []),
      ...(synthetic.length ? ['缺少目标版本采样，已合成试听 ' + synthetic.join(', ')] : []),
    ],
  };
}
