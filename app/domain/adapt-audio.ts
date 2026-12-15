import { clamp } from './score.js';
import { enc, chunk } from './codecs.js';

export interface PCM {
  data: Float32Array;
  right?: Float32Array;
  sampleRate: number;
  offset?: number;
}
type Checkpoint = (progress: number) => Promise<void>;

export function segment(audio: PCM, shift: number, start: number, end: number): PCM {
  const { data, sampleRate, right } = audio;
  const a = Math.max(0, Math.round(((start - shift) * sampleRate) / 10));
  const b = Math.min(data.length, Math.round(((end - shift) * sampleRate) / 10));
  if (b <= a) throw Error('片段与原曲没有交集');
  return {
    data: data.subarray(a, b),
    right: right?.subarray(a, b),
    sampleRate,
    offset: shift + (a * 10) / sampleRate,
  };
}

function resample({ data, right, sampleRate }: PCM, rate: number) {
  const ratio = sampleRate / rate,
    out = new Float32Array(Math.ceil(data.length / ratio));
  const read = (i) => (right ? (data[i] + right[i]) * 0.5 : data[i]);
  for (let j = 0; j < out.length; j++) {
    const t = j * ratio,
      i = Math.floor(t);
    if (ratio <= 1) out[j] = read(i) + (read(Math.min(i + 1, data.length - 1)) - read(i)) * (t - i);
    else {
      const end = Math.min(data.length, t + ratio);
      let sum = 0;
      for (let k = i; k < end; k++) sum += read(k) * (Math.min(end, k + 1) - Math.max(t, k));
      out[j] = sum / (end - t);
    }
  }
  return out;
}

// Resample for pitch, then overlap-add correlated windows on an absolute time grid.
// The search is bounded so local phase corrections cannot accumulate as tempo drift.
export async function transform(audio: PCM, speed = 1, semitones = 0, checkpoint?: Checkpoint) {
  if (
    !Number.isFinite(speed) ||
    speed < 0.5 ||
    speed > 2 ||
    !Number.isInteger(semitones) ||
    Math.abs(semitones) > 12
  )
    throw Error('原曲速度须为 0.5–2 倍，移调限 ±12 半音');
  const sampleRate = 24000,
    pitch = 2 ** (semitones / 12);
  const length = Math.ceil((audio.data.length * sampleRate) / audio.sampleRate / speed);
  if (!length || length > 41000000) throw Error('原曲处理结果过长，请先截取片段');
  const src = resample(audio, sampleRate / pitch);
  if (pitch === speed) return { data: src, sampleRate };
  const data = new Float32Array(length),
    hop = 480;
  for (let j = 0; j < length; j += hop) {
    if (checkpoint && j % (hop * 100) === 0) await checkpoint(j / length);
    const expected = Math.round((j * speed) / pitch);
    let at = expected;
    if (j && j + hop <= length) {
      let score = -Infinity;
      const search = (center, radius, stride) => {
        for (
          let pos = Math.max(0, center - radius);
          pos <= center + radius && pos + hop < src.length;
          pos += stride
        ) {
          let cross = 0,
            power = 0,
            base = 0;
          for (let k = 0; k < hop; k += 5) {
            const x = src[pos + k],
              y = data[j + k];
            cross += x * y;
            power += x * x;
            base += y * y;
          }
          const value =
            cross / Math.sqrt(1e-12 + power * base) - Math.abs(pos - expected) * 0.00025;
          if (value > score) {
            score = value;
            at = pos;
          }
        }
      };
      search(expected, 216, 4);
      search(at, 4, 1);
    }
    for (let k = 0; k < hop * 2 && j + k < length; k++) {
      const weight = j && k < hop ? k / hop : 1;
      data[j + k] += ((src[at + k] || 0) - data[j + k]) * weight;
    }
  }
  return { data, sampleRate };
}
export function wave({ data, sampleRate }: PCM) {
  const bytes = new Uint8Array(44 + data.length * 2),
    view = new DataView(bytes.buffer);
  bytes.set([
    ...enc('RIFF'),
    ...chunk(bytes.length - 8, 4),
    ...enc('WAVEfmt '),
    16,
    0,
    0,
    0,
    1,
    0,
    1,
    0,
    ...chunk(sampleRate, 4),
    ...chunk(sampleRate * 2, 4),
    2,
    0,
    16,
    0,
    ...enc('data'),
    ...chunk(bytes.length - 44, 4),
  ]);
  for (let i = 0; i < data.length; i++)
    view.setInt16(44 + i * 2, Math.round(clamp(data[i], -1, 1) * 32766), true);
  return bytes;
}
