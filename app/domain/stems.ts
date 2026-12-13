import { segment, wave, type PCM } from './adapt-audio.ts';

export const stemNames = {
  bass: '低频 · 贝斯',
  melody: '中频 · 旋律',
  drums: '瞬态 · 鼓点',
  treble: '高频 · 泛音',
  original: '原曲对照',
};
export type Stem = keyof typeof stemNames;
export type Stems = Record<Stem, Float32Array> & { sampleRate: number; offset: number };
export const stemLimit = (rate: number) => Math.min(3000, Math.floor(160000000 / rate));
type Progress = (fraction: number) => Promise<void>;

// A Butterworth biquad in both directions removes phase delay. Initialize
// each pass with constant extension to avoid an artificial attack at the cut.
async function lowpass(x: Float32Array, rate: number, hz: number, progress?: Progress) {
  const k = Math.tan((Math.PI * hz) / rate);
  const norm = 1 / (1 + Math.SQRT2 * k + k * k);
  const b = k * k * norm,
    a1 = 2 * (k * k - 1) * norm,
    a2 = (1 - Math.SQRT2 * k + k * k) * norm;
  const y = new Float32Array(x.length);
  for (const forward of [true, false]) {
    const input = forward ? x : y;
    let i = forward ? 0 : x.length - 1;
    let x1 = input[i],
      x2 = x1,
      y1 = x1,
      y2 = x1;
    for (let n = 0; n < x.length; n++, i += forward ? 1 : -1) {
      if (progress && n % 524288 === 0) await progress(((forward ? 0 : 1) + n / x.length) / 2);
      const v = input[i];
      const out = b * (v + 2 * x1 + x2) - a1 * y1 - a2 * y2;
      y[i] = out;
      x2 = x1;
      x1 = v;
      y2 = y1;
      y1 = out;
    }
  }
  return y;
}

export async function separate(
  audio: PCM,
  shift: number,
  start: number,
  end: number,
  progress?: Progress,
): Promise<Stems> {
  const rate = audio.sampleRate;
  if (
    !Number.isInteger(rate) ||
    rate < 8000 ||
    rate > 192000 ||
    (audio.right && audio.right.length !== audio.data.length)
  )
    throw Error('原曲采样率或声道无效');
  if (![shift, start, end].every(Number.isSafeInteger) || start < 0 || end <= start || end > 360000)
    throw Error('请填写有效的起止刻，终点须晚于起点');
  const { data, right, offset } = segment(audio, shift, start, end);
  if (data.length > Math.min(300 * rate, 16000000))
    throw Error('片段过长，当前采样率每次最多 ' + stemLimit(rate) + ' 刻');
  const original = new Float32Array(data.length);
  for (let i = 0; i < data.length; i++) {
    if (progress && i % 1048576 === 0) await progress((i / data.length) * 0.1);
    const v = right ? (data[i] + right[i]) / 2 : data[i];
    if (!Number.isFinite(v)) throw Error('原曲包含无效采样');
    original[i] = v;
  }
  const bass = await lowpass(original, rate, 170, progress && ((p) => progress(0.1 + p * 0.3)));
  const melody = await lowpass(
    original,
    rate,
    Math.min(3500, rate * 0.4),
    progress && ((p) => progress(0.4 + p * 0.3)),
  );
  const treble = new Float32Array(data.length),
    drums = new Float32Array(data.length);
  // Compare 5 ms band energy to its trailing envelope. Smooth the mask
  // across block boundaries, then subtract exactly the routed samples.
  const step = Math.round(rate * 0.005);
  const masks = new Float32Array(Math.ceil(data.length / step) + 1);
  let floor = 0;
  for (let i = 0; i < data.length; i += step) {
    if (progress && i % (step * 2000) === 0) await progress(0.7 + (0.15 * i) / data.length);
    const stop = Math.min(i + step, data.length);
    let energy = 0;
    for (let j = i; j < stop; j++) {
      treble[j] = original[j] - melody[j];
      melody[j] -= bass[j];
      energy += melody[j] ** 2 + 4 * treble[j] ** 2 + 0.25 * bass[j] ** 2;
    }
    const level = Math.sqrt(energy / (stop - i));
    if (!i) floor = level;
    const onset = level > 1e-6 ? Math.max(0, 1 - (1.35 * floor) / level) : 0;
    const index = i / step;
    masks[index] = Math.max(onset, index ? masks[index - 1] * 0.85 : 0);
    floor += (level - floor) * 0.085;
  }
  // Ramp up before the attack, so even an impulse on a block edge survives.
  masks[masks.length - 1] = masks[masks.length - 2];
  for (let i = 0; i < data.length; i += step) {
    if (progress && i % (step * 2000) === 0) await progress(0.85 + (0.15 * i) / data.length);
    const stop = Math.min(i + step, data.length);
    const mask = masks[i / step],
      target = masks[i / step + 1];
    for (let j = i; j < stop; j++) {
      const gain = mask + ((target - mask) * (j - i + 1)) / (stop - i);
      drums[j] = original[j] * gain;
      bass[j] *= 1 - gain;
      melody[j] *= 1 - gain;
      treble[j] *= 1 - gain;
    }
  }
  if (progress) await progress(1);
  return { bass, melody, treble, drums, original, sampleRate: rate, offset };
}

export function stemAudio(parts: Stems, stem: Stem): PCM {
  if (!Object.hasOwn(stemNames, stem)) throw Error('未知声部');
  return { data: parts[stem], sampleRate: parts.sampleRate, offset: parts.offset };
}

export function stemWave(audio: PCM) {
  let peak = 1;
  for (const x of audio.data) peak = Math.max(peak, Math.abs(x));
  return wave(peak === 1 ? audio : { ...audio, data: audio.data.map((x) => x / peak) });
}
