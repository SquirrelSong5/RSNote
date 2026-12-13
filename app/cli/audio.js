import mp3 from '@audio/decode-mp3';
import wav from '@audio/decode-wav';
import vorbis from '@audio/decode-vorbis';
import flac from '@audio/decode-flac';
import { voices } from '../domain/catalog.js';
import { synth } from '../domain/synth.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const rate = 32000;
export async function decode(input) {
  const format = input.toString('ascii', 0, 4);
  const decoder = { RIFF: wav, OggS: vorbis, fLaC: flac }[format] ?? mp3;
  const { sampleRate, channelData } = await decoder(new Uint8Array(input));
  if (!sampleRate || !channelData?.[0]?.length)
    throw Error('无法解析音频，请使用 WAV、MP3、FLAC 或 Ogg Vorbis');
  const data = channelData[0];
  if (channelData.length > 1)
    for (let j = 0; j < data.length; j++) data[j] = (data[j] + channelData[1][j]) * 0.5;
  return { data, sampleRate };
}
export function pcm(data, sampleRate) {
  const buf = Buffer.alloc(44 + data.length * 2);
  buf.write('RIFF');
  buf.writeUInt32LE(buf.length - 8, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(data.length * 2, 40);
  let peak = 1;
  for (const x of data) peak = Math.max(peak, Math.abs(x));
  for (let i = 0; i < data.length; i++)
    buf.writeInt16LE(Math.round((32766 * data[i]) / peak), 44 + i * 2);
  return buf;
}
export async function reference(input) {
  const { data, sampleRate } = await decode(input);
  if (input.length <= 12582912) return { data: input.toString('base64'), proxy: false };
  const length = Math.ceil((data.length * 24000) / sampleRate);
  if (length > 41000000) throw Error('原曲过长，请先截取片段');
  const samples = new Float32Array(length);
  for (let j = 0; j < length; j++) samples[j] = data[Math.floor((j * sampleRate) / 24000)];
  return { data: pcm(samples, 24000).toString('base64'), proxy: true };
}
export async function render(ns, p, media, start, end, mix = 'score') {
  if (!['ref', 'score', 'mix'].includes(mix)) throw Error('混音选项为 score、mix 或 ref');
  let ref;
  if (mix !== 'score') {
    const encoded = p.ref?.sample ? media.ref : p.ref?.data;
    if (!encoded) throw Error('缺少原曲');
    ref = await decode(Buffer.from(encoded, 'base64'));
    end ??= Math.ceil((ref.data.length * 10) / ref.sampleRate) + p.shift;
  }
  const last = Math.max(
    0,
    ...(p.cues ?? []).map((c) => c.t + Math.ceil(c.duration * 10)),
    ...p.tracks.map((t) => t.clips.reduce((b, c) => Math.max(b, c.b), 0)),
  );
  const ticks = (end ?? last) - start;
  if (ticks <= 0 || ticks > 18000) throw Error('请指定不超过 30 分钟的时间范围');
  const result = new Float32Array((ticks + 20) * 3200);
  function layer({ sampleRate, data }, offset, speed, amp) {
    const ratio = (sampleRate / rate) * speed;
    for (let j = Math.max(0, offset); j < result.length; j++) {
      const x = (j - offset) * ratio,
        k = Math.floor(x);
      if (k >= data.length - 1) break;
      result[j] += amp * (data[k] + (data[k + 1] - data[k]) * (x - k));
    }
  }
  if (ref) layer(ref, (p.shift - start) * 3200, 1, mix === 'ref' ? 0.8 : 0.44);
  if (mix !== 'ref') {
    for (const c of p.cues ?? [])
      if (c.t < start + ticks && c.t + c.duration * 10 > start)
        layer(await decode(Buffer.from(c.ogg, 'base64')), (c.t - start) * 3200, 1, c.volume * 0.68);
    const buffers = new Map();
    for (const n of ns) {
      if (!buffers.has(n.i)) {
        const sample =
          p.samples?.find((s) => s.id === voices[n.i].id)?.ogg ?? media.bank?.[voices[n.i].id];
        buffers.set(
          n.i,
          sample
            ? await decode(Buffer.from(sample, 'base64'))
            : { data: synth(n.i), sampleRate: rate },
        );
      }
      layer(buffers.get(n.i), n.t * 3200, 2 ** ((n.k - 12) / 12), 0.68 * n.a);
    }
  }
  if (ref) result.fill(0, ticks * 3200);
  return pcm(result, rate);
}
export function play(buf, loops) {
  if (!Number.isInteger(loops) || loops < 1 || loops > 100) throw Error('播放次数 1–100');
  const work = mkdtempSync(join(tmpdir(), 'rsnote-play-')),
    path = join(work, 'preview.wav');
  try {
    writeFileSync(path, buf);
    for (let j = 0; j < loops; j++) {
      if (process.platform === 'darwin') execFileSync('/usr/bin/afplay', [path]);
      else
        execFileSync(
          join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            "$ErrorActionPreference='Stop'; (New-Object System.Media.SoundPlayer $env:RSNOTE_AUDIO).PlaySync()",
          ],
          { windowsHide: true, env: { ...process.env, RSNOTE_AUDIO: path } },
        );
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
