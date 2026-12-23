import type { Plan, Point, ProjectMedia } from './build-plan.ts';
import { decode } from './audio.js';
import { mediaAt } from '../native/minecraft.js';
import { voices } from '../domain/catalog.js';
import { selectSample } from '../domain/multisample.ts';
import { midi } from '../domain/pitch.ts';
import { synth } from '../domain/synth.js';
import { boundRecording, eventUsesHead } from '../domain/circuit-sound.ts';
import { releaseGain } from '../domain/note-timing.ts';
import { readCircuitRecording } from '../native/circuit-pack.ts';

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
  const cues = plan.pureVanilla
    ? []
    : (project.cues ?? []).filter((c) => c.t >= origin && c.t < end);
  const ticks = Math.max(plan.ticks, ...cues.map((c) => c.t - origin + Math.ceil(c.duration * 10)));
  if (ticks + latency > 18000) throw Error('空间试听限 30 分钟，请缩短范围');
  const packaged = plan.range === 'extended' || plan.range === 'heads';
  let bank: Record<string, string> | null | undefined;
  const samples = new Map<string, { data: Float32Array; sampleRate: number }>();
  const legacy = project.samples?.filter((sample) => !sample.layer);
  const custom = new Set<string>();
  const synthetic = new Set<string>();
  const recordings = new Set<string>();
  const recordingTails = [];
  const placement = [];
  let frames = (ticks + latency + 20) * (rate / 10);
  for (const b of blocks) {
    if (b.id !== 'note_block') continue;
    const dx = b.x - listener.x;
    const distance = Math.hypot(dx, b.y - listener.y, b.z - listener.z);
    if (distance >= radius) continue;
    const start = (latency + b.t - origin) * (rate / 10);
    const recording = b.sound?.recording;
    if (recording) {
      const sample = boundRecording(project.samples ?? [], b.sound);
      const cacheKey = 'recording:' + recording.key;
      let audio = samples.get(cacheKey);
      if (!audio) {
        audio = await readCircuitRecording(sample);
        samples.set(cacheKey, audio);
        recordings.add(recording.key);
      }
      const release = b.sound.release?.ms;
      const length = Math.min(audio.data.length / audio.sampleRate, release === undefined ? Infinity : release / 1000);
      frames = Math.max(frames, start + Math.ceil(length * rate));
      const expected = b.sound.durationMs;
      const actual = Math.round(length * 1000);
      if (expected !== undefined && actual !== expected && release === undefined)
        recordingTails.push({ noteId: b.noteId, tick: b.t, expectedMs: expected, actualMs: actual });
    }
    placement.push({ b, dx, distance, start });
  }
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
  for (const { b, dx, distance, start } of placement) {
    // Use the recording selected for this physical slot, even if a different
    // recording is closer to one of the notes played by that slot.
    const center = midi(12 + (b.sound?.shift ?? 0), b.i);
    const recording = b.sound?.recording;
    const vanilla = plan.pureVanilla || b.sound?.vanilla;
    const { sample, root, shift } = selectSample(
      vanilla || recording ? undefined : legacy,
      b.i,
      b.sound?.sampleTarget ?? center,
      center,
    );
    const cacheKey = recording ? 'recording:' + recording.key : `${b.i}:${root}:${!!vanilla}`;
    const id = voices[b.i].id;
    if (recording) custom.add(id);
    if (!samples.has(cacheKey)) {
      const override = sample?.ogg;
      if (override) custom.add(id);
      else if ((!packaged || vanilla) && bank === undefined && gameVersion) {
        const media = await mediaAt(profile, profile, gameVersion);
        bank = media.version === gameVersion ? (media.bank ?? null) : null;
      }
      const encoded = override ?? ((!packaged || vanilla) ? bank?.[id] : undefined);
      if (encoded) samples.set(cacheKey, await decode(Buffer.from(encoded, 'base64')));
      else {
        synthetic.add(id);
        const sr = packaged ? 44100 : rate;
        samples.set(cacheKey, { data: synth(b.i, sr), sampleRate: sr });
      }
    }
    const { sampleRate, data: wave } = samples.get(cacheKey);
    const tuning = eventUsesHead(b.sound, plan.range) ? 0 : (b.sound?.clicks ?? b.k) - 12;
    const ratio = (sampleRate / rate) * (recording ? 1 : 2 ** ((shift + tuning) / 12));
    const gain = 0.68 * (1 - distance / radius) * (b.sound?.level ?? 1);
    const pan = dx / Math.max(1, distance);
    const left = gain * Math.sqrt((1 - pan) / 2),
      right = gain * Math.sqrt((1 + pan) / 2);
    for (let j = 0; j + start < frames; j++) {
      const pos = j * ratio,
        idx = Math.floor(pos);
      if (idx >= wave.length) break;
      const release = recording && b.sound.release ? releaseGain(pos, sampleRate, b.sound.release.ms) : 1;
      if (!release && recording && b.sound.release) break;
      const value = (wave[idx] + ((wave[idx + 1] ?? wave[idx]) - wave[idx]) * (pos - idx)) * release;
      data[(j + start) * 2] += value * left;
      data[(j + start) * 2 + 1] += value * right;
    }
  }
  return {
    bytes: stereo(data),
    listener,
    radius,
    audible: placement.length,
    inaudible: plan.hits - placement.length,
    custom: [...custom],
    synthetic: [...synthetic],
    ...(recordings.size ? { recordings: [...recordings], recordingTails } : {}),
    warnings: [
      ...(!placement.length ? ['听音范围内没有音符盒'] : []),
      ...(synthetic.size ? ['缺少目标版本采样，已合成试听 ' + [...synthetic].join(', ')] : []),
      ...(recordingTails.length ? ['部分实录的自然音尾与谱面时值不同，详情见 recordingTails。'] : []),
    ],
  };
}
