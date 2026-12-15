// 端到端验收用的原创素材。旋律、和声、鼓组、歌词和音频均由本脚本合成，作者授权 CC0 1.0，
// 不含任何第三方录音、乐谱或个人数据。150 BPM 下一拍正好 4 个红石刻（0.1 秒），便于逐音核对时序。
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const BPM = 150;
export const PPQ = 480;
/** 1 个红石刻对应的 MIDI tick（150 BPM，一拍 0.4 秒 = 4 刻）。 */
export const TICK = PPQ / 4;

export type SourceNote = { track: number; beat: number; midi: number; len: number; vel: number };

const melody: [number, number, number][] = [
  // [拍, MIDI, 时值拍] 两个四小节乐句，第二句上行回应
  [0, 67, 1],
  [1, 69, 0.5],
  [1.5, 71, 0.5],
  [2, 72, 1],
  [3, 71, 1],
  [4, 69, 1.5],
  [5.5, 67, 0.5],
  [6, 64, 2],
  [8, 65, 1],
  [9, 67, 1],
  [10, 69, 0.5],
  [10.5, 71, 0.5],
  [11, 72, 1],
  [12, 74, 1],
  [13, 72, 1],
  [14, 71, 2],
  [16, 72, 1],
  [17, 74, 0.5],
  [17.5, 76, 0.5],
  [18, 77, 1],
  [19, 76, 1],
  [20, 74, 1.5],
  [21.5, 72, 0.5],
  [22, 69, 2],
  [24, 71, 1],
  [25, 72, 1],
  [26, 74, 1],
  [27, 71, 1],
  [28, 72, 4],
];
const roots = [48, 45, 41, 43, 48, 45, 43, 48]; // C Am F G C Am G C，每小节一个和弦
const triads: Record<number, number[]> = {
  48: [60, 64, 67],
  45: [57, 60, 64],
  41: [57, 60, 65],
  43: [59, 62, 67],
};

export function sourceNotes(): SourceNote[] {
  const out: SourceNote[] = [];
  for (const [beat, midi, len] of melody) out.push({ track: 1, beat, midi, len, vel: 100 });
  roots.forEach((root, bar) => {
    out.push({ track: 2, beat: bar * 4, midi: root, len: 2, vel: 90 });
    out.push({ track: 2, beat: bar * 4 + 2, midi: root + 7, len: 2, vel: 80 });
    triads[root].forEach((m, i) =>
      out.push({ track: 3, beat: bar * 4 + i + 0.5, midi: m, len: 0.5, vel: 70 }),
    );
    for (let b = 0; b < 4; b++)
      out.push({ track: 4, beat: bar * 4 + b, midi: b % 2 ? 38 : 36, len: 0.25, vel: 110 });
  });
  return out;
}

const vlq = (n: number) => {
  const bytes = [n & 0x7f];
  while ((n >>= 7)) bytes.unshift((n & 0x7f) | 0x80);
  return bytes;
};
const text = (s: string) => [...Buffer.from(s, 'utf8')];

function chunk(id: string, body: number[]) {
  const len = body.length;
  return [...text(id), len >>> 24, (len >>> 16) & 255, (len >>> 8) & 255, len & 255, ...body];
}

const names = ['', '主旋律', '低音', '分解和弦', '鼓组'];
const programs = [0, 0, 32, 46, 0];

export function midiFile(notes = sourceNotes()) {
  const usec = Math.round(60_000_000 / BPM);
  const tempo = [0, 0xff, 0x51, 3, usec >>> 16, (usec >>> 8) & 255, usec & 255];
  const meter = [0, 0xff, 0x58, 4, 4, 2, 24, 8];
  const tracks = [chunk('MTrk', [...tempo, ...meter, 0, 0xff, 0x2f, 0])];
  for (let t = 1; t <= 4; t++) {
    const ch = t === 4 ? 9 : t - 1;
    const ev: { at: number; bytes: number[] }[] = [];
    for (const n of notes.filter((x) => x.track === t)) {
      const at = Math.round(n.beat * PPQ);
      ev.push({ at, bytes: [0x90 | ch, n.midi, n.vel] });
      ev.push({ at: at + Math.round(n.len * PPQ), bytes: [0x80 | ch, n.midi, 0] });
    }
    ev.sort((a, b) => a.at - b.at || a.bytes[0] - b.bytes[0]); // 同刻先关后开
    const name = text(names[t]);
    const body = [0, 0xff, 0x03, ...vlq(name.length), ...name, 0, 0xc0 | ch, programs[t]];
    let last = 0;
    for (const e of ev) {
      body.push(...vlq(e.at - last), ...e.bytes);
      last = e.at;
    }
    body.push(0, 0xff, 0x2f, 0);
    tracks.push(chunk('MTrk', body));
  }
  const header = chunk('MThd', [0, 1, 0, tracks.length, PPQ >>> 8, PPQ & 255]);
  return Buffer.from([...header, ...tracks.flat()]);
}

function wav(samples: Float32Array, rate = 22050) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) =>
    data.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(s * 32767))), i * 2),
  );
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

/** 参考伴奏：按谱面合成的正弦波低音与节拍咔嗒声，作为「原曲」导入。 */
export function referenceWav(notes = sourceNotes(), rate = 22050) {
  const seconds = (32 * 60) / BPM + 1;
  const buf = new Float32Array(Math.ceil(seconds * rate));
  for (const n of notes) {
    if (n.track !== 1 && n.track !== 4) continue;
    const start = Math.round(((n.beat * 60) / BPM) * rate);
    const len = Math.round(((n.len * 60) / BPM) * rate);
    const f = 440 * 2 ** ((n.midi - 69) / 12);
    for (let i = 0; i < len && start + i < buf.length; i++) {
      const env = Math.exp((-4 * i) / len);
      buf[start + i] +=
        n.track === 4
          ? i < 200
            ? 0.3 * (1 - i / 200)
            : 0
          : 0.2 * env * Math.sin((2 * Math.PI * f * i) / rate);
    }
  }
  return wav(buf, rate);
}

/** 单音采样：C4（MIDI 60）拨弦，0.8 秒衰减，供本地选样。 */
export function pluckWav(rate = 22050) {
  const buf = new Float32Array(Math.round(rate * 0.8));
  const f = 261.6256;
  for (let i = 0; i < buf.length; i++)
    buf[i] =
      0.5 *
      Math.exp((-6 * i) / buf.length) *
      (Math.sin((2 * Math.PI * f * i) / rate) + 0.3 * Math.sin((4 * Math.PI * f * i) / rate));
  return wav(buf, rate);
}

export function lyrics() {
  const line = (beat: number, s: string) => {
    const sec = (beat * 60) / BPM;
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const r = (sec % 60).toFixed(2).padStart(5, '0');
    return `[${m}:${r}]${s}`;
  };
  return [
    '[ti:验收短曲]',
    '[ar:RSNote 验收（原创，CC0）]',
    line(0, '晨光落在山谷'),
    line(8, '回声沿着溪流'),
    line(16, '越过第二道岭'),
    line(24, '归途灯火亮起'),
    '',
  ].join('\n');
}

/** 32×18 的 RGB24 测试画面，8 帧色带滚动，供 show video。 */
export function rgbFrames(width = 32, height = 18, frames = 8) {
  const out = Buffer.alloc(width * height * 3 * frames);
  for (let f = 0; f < frames; f++)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const o = ((f * height + y) * width + x) * 3;
        const band = Math.floor((x + f * 4) / 8) % 3;
        out[o + band] = 220;
        out[o + ((band + 1) % 3)] = (y * 12) & 255;
      }
  return out;
}

export function writeFixtures(dir: string) {
  const files = {
    midi: join(dir, '验收短曲.mid'),
    audio: join(dir, '验收短曲-参考.wav'),
    lyrics: join(dir, '验收短曲.lrc'),
    pluck: join(dir, 'C4-拨弦.wav'),
    video: join(dir, '色带.rgb'),
    license: join(dir, 'LICENSE-素材.txt'),
  };
  writeFileSync(files.midi, midiFile());
  writeFileSync(files.audio, referenceWav());
  writeFileSync(files.lyrics, lyrics(), 'utf8');
  writeFileSync(files.pluck, pluckWav());
  writeFileSync(files.video, rgbFrames());
  writeFileSync(
    files.license,
    '本目录素材由 app/tests/acceptance-fixture.ts 原创合成，以 CC0 1.0 放弃权利，可任意复制、修改和分发。\n',
    'utf8',
  );
  return files;
}
