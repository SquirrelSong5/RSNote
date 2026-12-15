import { existsSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { extname } from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import { sourceLimit } from '../domain/samples.ts';
import { makeSample, recordingPack } from '../native/samples.ts';
import { hash } from '../native/storage.js';
import { writeNew } from './workflow.js';

const release =
  'https://github.com/facebookincubator/Meta-open-sound/releases/tag/meta-piano-v1.0.0';
const asset = release.replace('/tag/', '/download/') + '/meta-open-sound-meta-piano-wav.zip';
const archiveBytes = 752311261;
const indexSha256 = '31488a1a4b5152922596e5c93be47c90da6306a183debed7342b6dbd49d4b046';
const endRecordBytes = 22;
const tailOffset = archiveBytes - 65535 - endRecordBytes;
const labels = ['C', 'Cs', 'D', 'Ds', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'As', 'B'];
const velocities: [number, number][] = [[0, 0.25], [0.25, 0.5], [0.5, 0.75], [0.75, 1]];
const memberName = (root: number, layer: number) =>
  `INSPiano_Vel0${layer}_${labels[root % 12]}${Math.floor(root / 12) - 1}_01.wav`;
type ReadRange = (offset: number, length: number) => Promise<Buffer>;

async function download(offset: number, length: number) {
  const end = offset + length - 1;
  const response = await fetch(asset, {
    headers: { Range: `bytes=${offset}-${end}` },
    signal: AbortSignal.timeout(45000),
  }).catch((error: Error) => {
    throw Error(`无法下载 Meta Piano 发布包（${error.message}），可用 --from 指定原版 ZIP`, { cause: error });
  });
  if (
    response.status !== 206 ||
    response.headers.get('content-range') !== `bytes ${offset}-${end}/${archiveBytes}` ||
    Number(response.headers.get('content-length')) !== length ||
    !response.body
  ) {
    await response.body?.cancel();
    throw Error(`Meta Piano 发布包范围响应无效（HTTP ${response.status}），可用 --from 指定原版 ZIP`);
  }
  const data = Buffer.alloc(length);
  let received = 0;
  try {
    for await (const chunk of response.body) {
      if (received + chunk.length > length) throw Error('Meta Piano 发布包响应超出请求长度');
      data.set(chunk, received);
      received += chunk.length;
    }
  } catch (error) {
    throw Error('Meta Piano 发布包读取中断，可用 --from 指定原版 ZIP', { cause: error });
  }
  if (received !== length) throw Error('Meta Piano 发布包响应长度不符');
  return data;
}

async function readKey(root: number, readRange: ReadRange) {
  const tail = await readRange(tailOffset, archiveBytes - tailOffset);
  const end = tail.length - endRecordBytes;
  if (tail.readUInt32LE(end) !== 0x06054b50) throw Error('Meta Piano 发布包 ZIP 目录无效');
  const indexStart = tail.readUInt32LE(end + 16);
  const indexSize = tail.readUInt32LE(end + 12);
  if (indexStart < tailOffset || indexStart + indexSize !== archiveBytes - endRecordBytes)
    throw Error('Meta Piano 发布包 ZIP 目录范围不符');
  const index = tail.subarray(indexStart - tailOffset, end);
  if (hash(index) !== indexSha256) throw Error('Meta Piano 发布包 ZIP 目录 SHA-256 不符');

  const entries = [];
  for (let pos = 0; pos < index.length;) {
    const length = index.readUInt16LE(pos + 28);
    entries.push({
      file: index.toString('utf8', pos + 46, pos + 46 + length),
      checksum: index.readUInt32LE(pos + 16),
      compressed: index.readUInt32LE(pos + 20),
      size: index.readUInt32LE(pos + 24),
      offset: index.readUInt32LE(pos + 42),
      method: index.readUInt16LE(pos + 10),
    });
    pos += 46 + length + index.readUInt16LE(pos + 30) + index.readUInt16LE(pos + 32);
  }
  entries.sort((a, b) => a.offset - b.offset);
  const selected = velocities.map((velocity, i) => {
    const index = entries.findIndex((entry) => entry.file === memberName(root, i + 1));
    const entry = entries[index];
    if (!entry || entry.method !== 8 || entry.compressed > entry.size)
      throw Error(`Meta Piano MIDI ${root} 第 ${i + 1} 档 ZIP 成员无效`);
    return { ...entry, velocity, end: entries[index + 1]?.offset ?? indexStart };
  });
  const oversized = selected.filter((entry) => entry.size > sourceLimit);
  if (oversized.length)
    throw Error(`Meta Piano MIDI ${root} 有录音超过 4 MiB 上限：${oversized.map((entry) => entry.file).join('、')}`);

  const samples = [];
  for (const { file, offset, end, size, compressed, checksum, velocity } of selected) {
    const length = end - offset;
    if (length < compressed + 30 || length - compressed > 1024)
      throw Error(`Meta Piano ZIP 成员范围无效：${file}`);
    const member = await readRange(offset, length);
    const nameLength = member.readUInt16LE(26);
    const start = 30 + nameLength + member.readUInt16LE(28);
    if (
      member.readUInt32LE(0) !== 0x04034b50 ||
      member.toString('utf8', 30, 30 + nameLength) !== file ||
      start + compressed > member.length
    )
      throw Error(`Meta Piano ZIP 成员头无效：${file}`);
    const original = inflateRawSync(member.subarray(start, start + compressed), { maxOutputLength: size });
    if (original.length !== size || crc32(original) !== checksum)
      throw Error(`Meta Piano ZIP 成员长度或 CRC-32 不符：${file}`);
    const layer = { articulation: 'natural', velocity, source: release + '#' + file };
    samples.push(await makeSample({
      id: 'harp', root, name: 'Meta Piano', file, layer, bytes: original,
      license: 'Meta Open Sound · Meta Piano · CC0 1.0',
    }));
  }
  return samples;
}

async function readLocalKey(root: number, path: string) {
  const file = await open(path, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size !== archiveBytes)
      throw Error('--from 需要原版 Meta Piano WAV ZIP，文件大小与发布包不符');
    return await readKey(root, async (offset, length) => {
      const data = Buffer.alloc(length);
      let received = 0;
      while (received < length) {
        const { bytesRead } = await file.read(data, received, length - received, offset + received);
        if (!bytesRead) throw Error('Meta Piano 发布包读取中断');
        received += bytesRead;
      }
      return data;
    });
  } finally {
    await file.close();
  }
}

export async function prepareMetaPiano({ root, from, out }: { root?: string; from?: string; out?: string }) {
  const midi = Number(root);
  if (!root || !/^\d{2,3}$/.test(root) || midi < 21 || midi > 108)
    throw Error('请用 --root 指定一个 MIDI 键（21–108）');
  if (!out || extname(out).toLowerCase() !== '.zip') throw Error('请用 --out 指定新的音色 ZIP');
  if (existsSync(out)) throw Error(`${out} 已存在，不覆盖`);
  if (from === '') throw Error('--from 需要原版 Meta Piano WAV ZIP');
  const samples = from === undefined ? await readKey(midi, download) : await readLocalKey(midi, from);
  const pack = recordingPack({ name: 'Meta Piano', gameVersion: '26.1.2', samples });
  return {
    ...writeNew(out, pack, false),
    root: midi,
    bytes: pack.length,
    sha256: hash(pack),
    source: { license: 'CC0-1.0', asset, indexSha256, keys: 88, originalCount: 352, via: from === undefined ? 'network' : 'from-archive' },
    takes: samples.map(({ file, sha256, root, recordedDurationMs, layer }) => ({
      file, sha256, root, recordedDurationMs, velocity: layer!.velocity,
    })),
  };
}
