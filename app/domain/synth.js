import { midi } from './score.js';
// Original preview voices for installations without a local game sound bank.
// Harmonic amplitudes, decay, noise, attack and partial stretch.
const timbres = [
  [[1, 0.36, 0.14, 0.09], 5],
  [[1, 0.15, 0.28], 4, 0, 0.002, 1.05],
  [[1, 0.1, 0.04], 3, 0.015, 0.045],
  [[1, 0.6, 0.32, 0.14], 6, 0.02],
  [[1, 0.43, 0.18], 7],
  [[1, 0.18, 0.36], 3, 0, 0.001, 1.18],
  [[1, 0.12, 0.28, 0.1], 2.7, 0, 0.006, 1.23],
  [[1], 16, 0.09],
  [[0.34, 0.06], 19, 0.84],
  [[0.08], 36, 1],
  [[1, 0.62, 0.47, 0.36, 0.16], 12, 0.06],
  [[1, 0, 0.33, 0, 0.2, 0, 0.14], 6],
  [[1, 0.74], 12, 0, 0.001, 0.76],
  [[1, 0.7, 0.07, 0.42, 0.22], 5, 0.025, 0.04],
  [[1, 0.32, 0.1], 9, 0, 0.002, 1.38],
  [[1, 0.05, 0.35], 14, 0.04],
  [[0.8, 1, 0.67, 0.52, 0.47, 0.44, 0.31], 4, 0.015, 0.022],
  [[1, 0.87, 0.63, 0.45, 0.25, 0.17], 4.6, 0.025, 0.028],
  [[1, 0.69, 0.53, 0.23, 0.08], 5, 0.03, 0.033],
  [[1, 0.44, 0.27, 0.1], 5.6, 0.04, 0.041],
];
export function synth(i, rate = 32000) {
  const [weights, decay, noise = 0, attack = 0.003, stretch = 1] = timbres[i];
  const data = new Float32Array(Math.ceil(rate * Math.min(2, 9 / decay)));
  const hz = [65, 190, 6100][i - 7] ?? 440 * 2 ** ((midi(12, i) - 69) / 12);
  let seed = 2026,
    prev = 0,
    peak = 0.01;
  for (let j = 0; j < data.length; j++) {
    const t = j / rate,
      phase = 2 * Math.PI * (hz * t + (i === 7 ? 3 * (1 - Math.exp(-45 * t)) : 0));
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const x = seed / 2147483648 - 1;
    let val = noise * (x - (i === 9 ? prev : 0));
    prev = x;
    for (let h = 0; h < weights.length; h++)
      val += weights[h] * Math.sin(phase * (1 + h * stretch)) * Math.exp(-t * h * 3);
    data[j] =
      val * Math.min(1, t / attack) * Math.exp(-t * decay) * Math.min(1, (data.length - j) / 160);
    peak = Math.max(peak, Math.abs(data[j]));
  }
  for (let j = 0; j < data.length; j++) data[j] *= 0.78 / peak;
  return data;
}
