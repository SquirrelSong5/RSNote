import { clamp } from './score.js';
import { enc, chunk } from './codecs.js';

export interface PCM {
  data: Float32Array;
  right?: Float32Array;
  sampleRate: number;
  offset?: number;
}
type Checkpoint = (progress: number) => Promise<void>;
export interface DetectedNote {
  t: number;
  midi: number;
  a: number;
  frames: number;
  confidence: number;
}
export interface DetectedChord {
  t: number;
  name: string;
  keys: number[];
  confidence: number;
}
export interface Analysis {
  bpm: number | null;
  notes: DetectedNote[];
  chords: DetectedChord[];
}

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

function tempo(x: Float32Array) {
  const flux = [];
  let last = 0;
  for (let i = 0; i + 80 <= x.length; i += 80) {
    let power = 0;
    for (let k = i; k < i + 80; k++) power += x[k] * x[k];
    const value = Math.log1p(100 * power);
    flux.push(Math.max(0, value - last));
    last = value;
  }
  let best = 0,
    lag = 0;
  const total = flux.reduce((s, v) => s + v * v, 0);
  if (total < 0.01) return null;
  const corr = (d) => {
    let sum = 0;
    for (let i = d; i < flux.length; i++)
      sum += flux[i] * (flux[i - d] + 0.5 * ((flux[i - d - 1] || 0) + (flux[i - d + 1] || 0)));
    return sum / total;
  };
  for (let d = 30; d <= 100 && d * 2 < flux.length; d++) {
    const value = corr(d) + 0.35 * corr(d * 2) + 0.15 * corr(d * 3);
    if (value > best) {
      best = value;
      lag = d;
    }
  }
  if (best < 0.18) return null;
  const left = corr(lag - 1),
    right = corr(lag + 1);
  const offset = clamp((right - left) / (2 * (2 * corr(lag) - right - left) || 1), -0.5, 0.5);
  return Math.round(60000 / (lag + offset)) / 10;
}

// Cumulative mean normalized difference on 8 kHz mono, followed by parabolic refinement.
function fundamental(x: Float32Array, i: number) {
  let energy = 0;
  for (let k = 0; k < 400; k++) energy += x[i + k] ** 2;
  if (energy < 0.0064) return null;
  const diff = new Float64Array(122);
  let total = 0;
  for (let d = 1; d < diff.length; d++) {
    let sum = 0;
    for (let j = i; j < i + 400; j += 2) sum += (x[j] - x[j + d]) ** 2;
    total += sum;
    diff[d] = total ? (sum * d) / total : 1;
    const k = d - 1;
    if (k >= 7 && diff[k] < 0.22 && diff[k] <= diff[k - 1] && diff[k] < diff[d]) {
      const tau = k + (diff[k - 1] - diff[d]) / (2 * (diff[k - 1] + diff[d] - 2 * diff[k]));
      const key = Math.round(69 + 12 * Math.log2(8000 / tau / 440));
      return { midi: key, confidence: 1 - diff[k], a: clamp(Math.sqrt(energy / 400) * 3, 0.18, 1) };
    }
  }
  return null;
}
const names = 'C C♯ D D♯ E F F♯ G G♯ A A♯ B'.split(' ');
function chord(x: Float32Array, i: number, size: number) {
  const frame = new Float32Array(size),
    energy = new Float64Array(12);
  for (let j = 0; j < size; j++) frame[j] = x[i + j] * (1 - Math.cos((2 * Math.PI * j) / size));
  for (let key = 40; key <= 83; key++) {
    const coeff = 2 * Math.cos((2 * Math.PI * 440 * 2 ** ((key - 69) / 12)) / 8000);
    let a = 0,
      b = 0;
    for (let j = 0; j < size; j++) {
      const v = frame[j] + coeff * a - b;
      b = a;
      a = v;
    }
    energy[key % 12] += Math.sqrt(Math.max(0, a * a + b * b - coeff * a * b)) / size;
  }
  const sum = energy.reduce((a, b) => a + b, 0);
  if (sum < 0.01) return null;
  let best: Omit<DetectedChord, 't'>;
  for (let r = 0; r < 12; r++)
    for (const third of [3, 4]) {
      const keys = [r, (r + third) % 12, (r + 7) % 12],
        values = keys.map((k) => energy[k] / sum);
      const score = values.reduce((a, b) => a + b, 0);
      if (Math.min(...values) > 0.065 && score > 0.52 && score > (best?.confidence || 0))
        best = {
          name: names[r] + (third === 3 ? 'm' : ''),
          confidence: score,
          keys: [48 + r, 48 + r + third, 55 + r],
        };
    }
  return best;
}
export async function analyze(audio: PCM, checkpoint?: Checkpoint): Promise<Analysis> {
  if (audio.data.length / audio.sampleRate > 300) throw Error('请选取不超过 5 分钟的片段');
  const x = resample(audio, 8000),
    offset = audio.offset || 0;
  if (x.length < 522) throw Error('片段太短');
  const notes: DetectedNote[] = [],
    chords: DetectedChord[] = [],
    bpm = tempo(x);
  let prev: DetectedNote;
  for (let i = 0; i + 522 <= x.length; i += 400) {
    if (checkpoint && i % 40000 === 0) await checkpoint(i / x.length);
    const t = Math.round(offset + i / 800);
    const f = fundamental(x, i);
    if (f && f.midi !== prev?.midi) {
      prev = { ...f, t, frames: 1 };
      notes.push(prev);
    } else if (f) {
      prev.frames++;
      prev.confidence = (prev.confidence * (prev.frames - 1) + f.confidence) / prev.frames;
    } else prev = null;
    if (i % 4000 === 0 && i + 2000 <= x.length) {
      const match = chord(x, i, Math.min(4000, x.length - i));
      if (match) chords.push({ t, ...match });
    }
  }
  return { bpm, notes: notes.filter((n) => n.frames >= 2), chords };
}
