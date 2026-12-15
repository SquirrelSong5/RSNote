// Builds an importable RSNote recording pack for one folk instrument archive.
// Sources come from the network or a local --from directory and are always
// checked against the ledger hashes. A take keeps the source's channels,
// sample rate and samples; only the frame range between performances is chosen.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { open, readFile, stat } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import mp3 from '@audio/decode-mp3';
import { folkArchive, folkGaps, type FolkArchive, type FolkSource, type FolkTake } from '../domain/folk-recordings.ts';
import type { Sample } from '../domain/samples.ts';
import { archive, makeSample } from '../native/samples.ts';
import { hash } from '../native/storage.js';
import { writeNew } from './workflow.js';

export type FetchVia = 'network' | 'from-take' | 'from-source' | 'from-archive';
export type FetchResult = {
  key: string;
  out: string;
  bytes: number;
  sha256: string;
  sources: { id: string; sha256: string; via: FetchVia | 'unused' }[];
  takes: {
    file: string;
    root: number;
    articulation: string;
    sha256: string;
    via: FetchVia;
    recordedDurationMs: number;
  }[];
  sums: string;
};

export function gaps({ key }: { key?: string } = {}) {
  return folkGaps(key);
}

type Pcm = { channels: number; sampleRate: number; bits: 16 | 24; frames: number; data: Buffer; fmt?: Buffer };

function riff(pcm: Pcm) {
  const block = (pcm.channels * pcm.bits) / 8;
  const fmt =
    pcm.fmt ??
    (() => {
      const b = Buffer.alloc(16);
      b.writeUInt16LE(1, 0);
      b.writeUInt16LE(pcm.channels, 2);
      b.writeUInt32LE(pcm.sampleRate, 4);
      b.writeUInt32LE(pcm.sampleRate * block, 8);
      b.writeUInt16LE(block, 12);
      b.writeUInt16LE(pcm.bits, 14);
      return b;
    })();
  const head = Buffer.alloc(12 + 8 + fmt.length + 8);
  head.write('RIFF', 0, 'ascii');
  const padding = pcm.data.length & 1;
  head.writeUInt32LE(head.length - 8 + pcm.data.length + padding, 4);
  head.write('WAVEfmt ', 8, 'ascii');
  head.writeUInt32LE(fmt.length, 16);
  fmt.copy(head, 20);
  head.write('data', 20 + fmt.length, 'ascii');
  head.writeUInt32LE(pcm.data.length, 24 + fmt.length);
  return Buffer.concat([head, pcm.data, Buffer.alloc(padding)]);
}

function parseWav(bytes: Buffer, streaming = false): Pcm {
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE')
    throw Error('来源不是 WAV 文件');
  let fmt: Buffer | undefined;
  for (let p = 12; p + 8 <= bytes.length; ) {
    const id = bytes.toString('ascii', p, p + 4);
    const declared = bytes.readUInt32LE(p + 4);
    const size = streaming && id === 'data' && declared === 0xffffffff ? bytes.length - p - 8 : declared;
    if (p + 8 + size > bytes.length) throw Error('WAV 段超出文件长度');
    const body = bytes.subarray(p + 8, p + 8 + size);
    if (id === 'fmt ') fmt = Buffer.from(body);
    if (id === 'data') {
      if (!fmt || fmt.length < 16) throw Error('WAV 缺少有效的 fmt 段');
      const channels = fmt.readUInt16LE(2);
      const bits = fmt.readUInt16LE(14);
      const format = fmt.readUInt16LE(0);
      const pcm = format === 1 || (format === 0xfffe && fmt.length >= 40 &&
        fmt.subarray(24, 40).toString('hex') === '0100000000001000800000aa00389b71');
      if (!pcm || (bits !== 16 && bits !== 24)) throw Error('只支持 16 或 24 位 PCM WAV 来源');
      const sampleRate = fmt.readUInt32LE(4);
      const block = channels * bits / 8;
      if (!sampleRate || !block || body.length % block) throw Error('WAV 帧格式无效');
      return { channels, sampleRate, bits, frames: body.length / block, data: body, fmt };
    }
    p += 8 + size + (size & 1);
  }
  throw Error('WAV 缺少 data 段');
}

function slice(pcm: Pcm, frames?: [number, number]): Pcm {
  if (!frames) return pcm;
  const end = frames[1] < 0 ? pcm.frames : frames[1];
  if (frames[0] < 0 || end > pcm.frames || frames[0] >= end) throw Error('取次区间超出来源长度');
  const block = (pcm.channels * pcm.bits) / 8;
  return { ...pcm, frames: end - frames[0], data: pcm.data.subarray(frames[0] * block, end * block) };
}

function quantize(channelData: Float32Array[], sampleRate: number): Pcm {
  const channels = channelData.length;
  const frames = channelData[0].length;
  const data = Buffer.alloc(frames * channels * 3);
  for (let i = 0, p = 0; i < frames; i++)
    for (let c = 0; c < channels; c++, p += 3) {
      const v = Math.max(-8388608, Math.min(8388607, Math.round(channelData[c][i] * 8388608)));
      data.writeIntLE(v, p, 3);
    }
  return { channels, sampleRate, bits: 24, frames, data };
}

function ffmpeg() {
  return process.env.RSNOTE_FFMPEG || 'ffmpeg';
}

// The public stream begins with timed ID3 metadata. FFmpeg reads through it
// and reports the decoded rate and channels in its streaming WAV header.
async function decodeAac(bytes: Buffer): Promise<Pcm> {
  const data = await new Promise<Buffer>((done, fail) => {
    const child = spawn(
      ffmpeg(),
      ['-v', 'error', '-nostdin', '-f', 'aac', '-i', 'pipe:0', '-map', '0:a:0', '-bitexact', '-c:a', 'pcm_s24le', '-f', 'wav', 'pipe:1'],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    const out: Buffer[] = [];
    let err = '';
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', () =>
      fail(Error('解码 AAC 需要 FFmpeg。请安装 FFmpeg 或设置 RSNOTE_FFMPEG，或用 --from 提供已核验的取次 WAV')),
    );
    child.on('close', (code) => (code === 0 ? done(Buffer.concat(out)) : fail(Error('FFmpeg 解码 AAC 失败：' + err.trim()))));
    child.stdin.on('error', () => {});
    child.stdin.end(bytes);
  });
  return parseWav(data, true);
}

async function decodeMp3(bytes: Buffer): Promise<Pcm> {
  const { channelData, sampleRate } = await mp3(new Uint8Array(bytes));
  if (!sampleRate || !channelData?.[0]?.length) throw Error('MP3 解码失败');
  return quantize(channelData, sampleRate);
}

async function download(url: string, bytes: number, range?: { offset: number; archiveBytes: number }) {
  const end = range && range.offset + bytes - 1;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { 'user-agent': 'RSNote', ...(range ? { range: `bytes=${range.offset}-${end}` } : {}) },
      redirect: 'follow',
      signal: AbortSignal.timeout(60000),
    });
  } catch (e) {
    throw Error(`无法下载 ${url}：${(e as Error).cause ?? (e as Error).message}。可先取得源档，再用 --from 指定目录`);
  }
  if ((range ? res.status !== 206 : !res.ok) || !res.body) {
    await res.body?.cancel();
    throw Error(`下载 ${url} 返回 HTTP ${res.status}，可用 --from 提供源档`);
  }
  if (range && res.headers.get('content-range') !== `bytes ${range.offset}-${end}/${range.archiveBytes}`) {
    await res.body.cancel();
    throw Error(`下载 ${url} 的 Content-Range 与台账不符，可用 --from 提供源档`);
  }
  const reader = res.body.getReader();
  const data = Buffer.alloc(bytes);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > bytes) throw Error(`下载 ${url} 的响应超过台账大小`);
      data.set(value, offset);
      offset += value.length;
    }
  } catch (error) {
    if (error instanceof Error && ['AbortError', 'TimeoutError', 'TypeError'].includes(error.name))
      throw Error(`下载 ${url} 中断：${error.message}。可用 --from 提供源档`, { cause: error });
    throw error;
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (offset !== bytes) throw Error(`下载 ${url} 的响应长度与台账不符`);
  return data;
}

function check(source: FolkSource, bytes: Buffer, where: string) {
  if (bytes.length !== source.bytes || hash(bytes) !== source.sha256)
    throw Error(`${where}的 ${source.file} 大小或 SHA-256 与台账不符`);
  return bytes;
}

function member(source: FolkSource, compressed: Buffer, where: string) {
  const z = source.zip!;
  if (compressed.length !== z.csize) throw Error(`${where}的 ${source.member} 区间长度不符`);
  const data = z.method === 8 ? inflateRawSync(compressed, { maxOutputLength: source.bytes }) : compressed;
  if (crc32(data) >>> 0 !== z.crc32) throw Error(`${where}的 ${source.member} CRC-32 校验失败`);
  return check(source, data, where);
}

async function readRange(path: string, offset: number, length: number) {
  const fh = await open(path, 'r');
  try {
    const buf = Buffer.alloc(length);
    let received = 0;
    while (received < length) {
      const { bytesRead } = await fh.read(buf, received, length - received, offset + received);
      if (!bytesRead) break;
      received += bytesRead;
    }
    return buf.subarray(0, received);
  } finally {
    await fh.close();
  }
}

async function obtain(source: FolkSource, from?: string): Promise<{ bytes: Buffer; via: FetchVia }> {
  if (from) {
    const local = join(from, source.file);
    if (existsSync(local)) return { bytes: check(source, await readFile(local), '本机源档'), via: 'from-source' };
    const whole = join(from, basename(new URL(source.url).pathname));
    if (source.zip && existsSync(whole)) {
      const z = source.zip;
      if ((await stat(whole)).size !== z.archiveBytes)
        throw Error(`本机 ${basename(whole)} 大小与原存档不符`);
      return { bytes: member(source, await readRange(whole, z.offset, z.csize), '本机存档'), via: 'from-archive' };
    }
    throw Error(`--from 目录缺少 ${source.file}${source.zip ? ` 或 ${basename(whole)}` : ''}，未改用网络下载`);
  }
  if (source.kind === 'rar')
    throw Error(
      `${source.member} 位于 RAR 压缩存档，RSNote 不解压 RAR。请下载 ${source.url}，用 tar 或 7-Zip 提取该成员后以 --from 提供`,
    );
  if (source.kind === 'zip') {
    const z = source.zip!;
    return { bytes: member(source, await download(source.url, z.csize, z), '下载'), via: 'network' };
  }
  return { bytes: check(source, await download(source.url, source.bytes), '下载'), via: 'network' };
}

async function derive(take: FolkTake, source: FolkSource, bytes: Buffer) {
  if (source.format === 'wav') {
    if (!take.frames) return bytes;
    return riff(slice(parseWav(bytes), take.frames));
  }
  const pcm = source.format === 'aac' ? await decodeAac(bytes) : await decodeMp3(bytes);
  return riff(slice(pcm, take.frames));
}

function notice(a: FolkArchive) {
  return [
    `# ${a.title}`,
    '',
    `许可：${a.license} · ${a.licenseUrl}`,
    `署名：${a.credit}`,
    '',
    '分发或再利用这些录音时请保留本文件与 SHA256SUMS.txt。取次只在两次独立演奏之间的静音处分开，未变速、变调、循环、裁短音头尾音或改变增益。',
    '',
    '| 文件 | MIDI | 奏法 | 实测偏差 | 来源 |',
    '| --- | ---: | --- | ---: | --- |',
    ...a.takes.map((t) => `| ${t.file} | ${t.root} | ${t.articulation} | ${t.cents} 音分 | ${t.title} · ${t.page} |`),
    '',
  ].join('\n');
}

export async function fetchArchive({ key, from, out }: { key: string; from?: string; out: string }): Promise<FetchResult> {
  const a = folkArchive(key);
  if (!out || extname(out).toLowerCase() !== '.zip') throw Error('请用 --out 指定新的音色 ZIP');
  if (existsSync(out)) throw Error(`${out} 已存在，不覆盖`);
  if (from && !(await stat(from).catch(() => undefined))?.isDirectory())
    throw Error(`--from 不是可读目录：${from}`);
  const cache = new Map<string, { bytes: Buffer; via: FetchVia }>();
  const samples: Sample[] = [];
  const takes: FetchResult['takes'] = [];
  for (const take of a.takes) {
    const source = a.sources.find((s) => s.id === take.source);
    if (!source) throw Error(`台账缺少来源 ${take.source}`);
    let bytes: Buffer | undefined;
    let via: FetchVia;
    const local = from && join(from, take.file);
    if (local && existsSync(local)) {
      bytes = await readFile(local);
      if (![take.sha256, take.legacy].includes(hash(bytes)))
        throw Error(`本机取次 ${take.file} 的 SHA-256 与台账不符`);
      via = 'from-take';
    } else {
      if (!cache.has(source.id)) cache.set(source.id, await obtain(source, from));
      const got = cache.get(source.id)!;
      bytes = await derive(take, source, got.bytes);
      if (hash(bytes) !== take.sha256)
        throw Error(`${take.file} 生成结果与台账 SHA-256 不符${source.format === 'aac' ? '（FFmpeg 解码版本可能不同，可用 --from 提供已核验的取次）' : ''}`);
      via = got.via;
    }
    const sample = await makeSample({
      id: a.slot,
      root: take.root,
      name: a.instrument,
      file: take.file,
      bytes,
      license: `${a.license} · ${a.credit} · ${a.licenseUrl} · ${take.title}`,
      layer: { articulation: take.articulation, velocity: [0, 1], source: take.page },
    });
    samples.push(sample);
    takes.push({
      file: take.file,
      root: take.root,
      articulation: take.articulation,
      sha256: sample.sha256,
      via,
      recordedDurationMs: Math.round(sample.recordedDurationMs ?? 0),
    });
  }
  const entries: Record<string, Uint8Array> = {};
  const items = samples.map(({ original, ogg, recordedDurationMs, ...s }) => {
    entries['recordings/' + s.sha256] ??= Buffer.from(original, 'base64');
    return s;
  });
  const sums = Object.keys(entries).map((path) => `${basename(path)}  ${path}`).join('\n') + '\n';
  entries['rsnote-recordings.json'] = Buffer.from(JSON.stringify(items, null, 2));
  entries['SHA256SUMS.txt'] = Buffer.from(sums);
  entries['NOTICE.md'] = Buffer.from(notice(a));
  entries['provenance.json'] = Buffer.from(
    JSON.stringify({
      key: a.key, license: a.license, licenseUrl: a.licenseUrl, credit: a.credit, sources: a.sources,
      takes: a.takes.map((take, index) => ({ ...take, ...takes[index] })),
    }, null, 2),
  );
  const zip = archive(entries);
  writeNew(out, zip, false);
  return {
    key: a.key,
    out: resolve(out),
    bytes: zip.length,
    sha256: hash(zip),
    sources: a.sources.map((s) => ({ id: s.id, sha256: s.sha256, via: cache.get(s.id)?.via ?? 'unused' })),
    takes,
    sums,
  };
}
