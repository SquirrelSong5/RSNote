import { playbackGains } from '../domain/playback-gain.ts';
import { recordingRequest, recordingTail, selectRecording } from '../domain/recording-layers.ts';
import { decodeAiff } from '../domain/aiff-pcm.ts';
import mp3 from '@audio/decode-mp3';
import wav from '@audio/decode-wav';
import vorbis from '@audio/decode-vorbis';
import flac from '@audio/decode-flac';
import { decodeOggOpus as opus } from '../domain/ogg-opus.ts';
import { audioFormat } from '../domain/audio-format.ts';
import { voices } from '../domain/catalog.js';
import { synth } from '../domain/synth.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const rate = 32000;
export async function decode(input) {
  const bytes = new Uint8Array(input);
  const decoder = { wav, vorbis, opus, flac, aiff: decodeAiff, mp3 }[audioFormat(bytes)];
  const { sampleRate, channelData } = decoder ? await decoder(bytes) : {};
  if (!sampleRate || !channelData?.[0]?.length)
    throw Error('无法解析音频，请使用 WAV、MP3、FLAC、Ogg Vorbis 或 Opus');
  const data = channelData[0];
  if (channelData.length > 1)
    for (let j = 0; j < data.length; j++) data[j] = (data[j] + channelData[1][j]) * 0.5;
  return { data, sampleRate };
}
// peak: optional shared gain reference (>= 1). Omitted, each call scales by
// its own max(1, |sample|) as before, so only overloads are attenuated.
export function pcm(data, sampleRate, peak) {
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
  if (peak === undefined) {
    peak = 1;
    for (const x of data) peak = Math.max(peak, Math.abs(x));
  }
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
export async function render(ns, p, media, start, end, mix = 'score', warnings = []) {
  const { data, rate: sampleRate } = await renderMix(ns, p, media, start, end, mix, warnings);
  return pcm(data, sampleRate);
}
// The unscaled float mix ({ data, rate }), so callers can encode several
// renders against one shared gain with pcm(data, rate, peak).
export async function renderMix(ns, p, media, start, end, mix = 'score', warnings = []) {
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
  const buffers = new Map();
  const scheduled = [];
  let frames = (ticks + 20) * 3200;
  if (mix !== 'ref') {
    // Plain written notes keep their velocity. A song plays as it will in the game.
    const gains = playbackGains(p);
    for (const n of ns) {
      if (n.a === 0 && !n.recording) continue;
      const request = n.recording ?? recordingRequest(n);
      const { sample, shift, kind, diagnostic } = selectRecording(
        p.samples, n.i, request,
      );
      if (kind === 'missing') throw Error(diagnostic + ' · 第 ' + (n.t + start) + ' 刻');
      const warning = kind === 'recording' && recordingTail(request, sample.recordedDurationMs, sample.layer);
      if (warning && !warnings.includes(warning)) warnings.push(warning);
      const key = sample ?? n.i;
      if (!buffers.has(key)) {
        const audio = (kind === 'recording' ? sample.original : sample?.ogg) ?? media.bank?.[voices[n.i].id];
        buffers.set(key, audio ? await decode(Buffer.from(audio, 'base64')) : { data: synth(n.i), sampleRate: rate });
      }
      const buf = buffers.get(key);
      const endFrame = kind === 'recording' ? Math.ceil(n.t * 3200 + buf.data.length * rate / buf.sampleRate) : 0;
      frames = Math.max(frames, endFrame);
      scheduled.push({ buf, n, shift, level: !n.written && !n.recording ? gains(n, kind === 'recording') : kind === 'recording' ? 1 : n.a, endFrame });
    }
  }
  const result = new Float32Array(frames);
  function layer({ sampleRate, data }, offset, speed, amp, end = result.length) {
    const ratio = (sampleRate / rate) * speed;
    for (let j = Math.max(0, offset); j < end; j++) {
      const x = (j - offset) * ratio,
        k = Math.floor(x);
      if (k >= data.length) break;
      result[j] += amp * (data[k] + ((data[k + 1] ?? 0) - data[k]) * (x - k));
    }
  }
  if (ref) layer(ref, (p.shift - start) * 3200, 1, mix === 'ref' ? 0.8 : 0.44, ticks * 3200);
  if (mix !== 'ref') {
    for (const c of p.cues ?? [])
      if (c.t < start + ticks && c.t + c.duration * 10 > start)
        layer(await decode(Buffer.from(c.ogg, 'base64')), (c.t - start) * 3200, 1, c.volume * 0.68, ref ? ticks * 3200 : undefined);
    for (const { buf, n, shift, level, endFrame } of scheduled)
      layer(buf, n.t * 3200, 2 ** (shift / 12), 0.68 * level, ref ? Math.max(ticks * 3200, endFrame) : undefined);
  }
  return { data: result, rate };
}
export function play(buf, loops) {
  if (!Number.isInteger(loops) || loops < 1 || loops > 100) throw Error('播放次数 1–100');
  // Tests and headless automation route playback to a file instead of the speakers.
  const sink = process.env.RSNOTE_AUDIO_SINK;
  if (sink) {
    writeFileSync(join(sink, 'rsnote-play.wav'), buf);
    return;
  }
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
