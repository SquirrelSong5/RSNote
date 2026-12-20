import { creditsText } from '../domain/project-credits.ts';
import { midi } from '../domain/pitch.ts';
import { sampleRoot, selectSample } from '../domain/multisample.ts';
import { checkCues, cueLimit, cueSound, type Cue, type CueInput } from '../domain/cues.ts';
import { zipSync, unzipSync, strToU8 } from 'fflate';
import { writeFile, stat, mkdir, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { decode } from '../cli/audio.js';
import { voices } from '../domain/catalog.js';
import formats from '../domain/pack-formats.json' with { type: 'json' };
import type { Sample, SampleInput, SamplePack } from '../domain/samples.ts';
import { publicSounds, sourceLimit, validateSamples } from '../domain/samples.ts';
import { hash } from './storage.js';
import { publicAudio } from './sample-cache.ts';
import { normalizePublicSound } from '../domain/sample-catalog.ts';
import { iowaArchiveByteLimit, iowaArchiveEntry, iowaArchiveSize } from '../domain/sample-recordings-iowa.ts';
import { recordingDurationLimit } from '../domain/recording-limits.ts';
import { audioExtensions, audioFormat, isMonoVorbis } from '../domain/audio-format.ts';
export { cacheSample, sampleStatus } from './sample-cache.ts';
const ids = voices.map((v) => v.id);
const json = (x) => strToU8(JSON.stringify(x, null, 2));
const folder = 'assets/minecraft/';
const audioPath = (id) => folder + 'sounds/rsnote/' + id + '.ogg';
const event = (id) => 'block.note_block.' + id;
export function checkOgg(buf: Buffer) {
  if (
    buf.toString('ascii', 0, 4) !== 'OggS' ||
    buf.toString('ascii', 29, 35) !== 'vorbis' ||
    buf[39] !== 1
  )
    throw Error('资源包需要单声道 Ogg Vorbis');
}
export async function makeCue({ name, kind, t, volume, bytes }: CueInput): Promise<Cue> {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > cueLimit)
    throw Error('音频需在 64 MiB 以内');
  const raw = Buffer.from(bytes);
  const audio = await decode(raw);
  const duration = audio.data.length / audio.sampleRate;
  if (duration > 600) throw Error('请截取 10 分钟以内的人声或音效');
  const buf = await mono(raw, audio);
  const cue = { name, kind, t, volume, duration, ogg: buf.toString('base64'), sha256: hash(buf) };
  checkCues([cue]);
  return cue;
}
async function mono(raw: Buffer, decoded?: Awaited<ReturnType<typeof decode>>, key?: string) {
  const { data, sampleRate } = decoded ?? (await decode(raw));
  if (!decoded && data.length > sampleRate * 15) throw Error('请使用不超过 15 秒的音色单音');
  if (sampleRate < 8000 || sampleRate > 192000) throw Error('采样率须在 8000–192000 Hz 之间');
  if (isMonoVorbis(raw)) {
    checkOgg(raw);
    return raw;
  }
  if (key) normalizePublicSound(key, data);
  return encodeMono(data, sampleRate);
}

export async function encodeMono(data: Float32Array, sampleRate: number) {
  const { default: lib } = await import('vorbis-encoder-js');
  const encoder = new lib.encoder(44100, 1, 0.5, {});
  // Convert to one spatial source per note block.
  const n = Math.round((data.length * 44100) / sampleRate);
  for (let j = 0; j < n; j += 4096) {
    const chunk = new Float32Array(Math.min(4096, n - j));
    for (let k = 0; k < chunk.length; k++) {
      const p = ((j + k) * sampleRate) / 44100,
        i = Math.floor(p);
      chunk[k] = data[i] + ((data[i + 1] ?? data[i]) - data[i]) * (p - i);
    }
    encoder.encode([chunk]);
  }
  const result = Buffer.from(await encoder.finish().arrayBuffer());
  checkOgg(result);
  return result;
}
export async function makeSample(
  { id, root, unpitched, name, file, bytes, key, layer, license = '', source = '本地文件' }: SampleInput,
  profile?: string,
  list?: Sample[],
): Promise<Sample> {
  if (!ids.includes(id)) throw Error('请选择音符盒槽位');
  if (key !== undefined) {
    const item = publicSounds.find((x) => x.key === key);
    if (!item) throw Error('公共音色不存在');
    ({ source, license } = item);
    name = name || item.title;
    file = item.file;
    bytes = await publicAudio(item, profile, list);
  }
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > iowaArchiveByteLimit)
    throw Error('音色文件需在 4 MiB 以内');
  const raw = Buffer.from(bytes);
  const sha256 = hash(raw);
  const archive = layer && iowaArchiveEntry(sha256, layer.source);
  if (raw.length > (archive?.bytes ?? sourceLimit)) throw Error('音色文件需在 4 MiB 以内');
  const format = audioFormat(raw);
  if (!format) throw Error('无法解析音频，请使用 WAV、MP3、FLAC、Ogg Vorbis 或 Opus');
  if (format === 'aiff' && !archive)
    throw Error('AIFF 仅支持目录中已校验的 Iowa 原档');
  // Iowa publishes its 2014 single-note files with the short .aif suffix.
  // Ogg Opus may be named .opus or .ogg.
  const named = file?.toLowerCase();
  if (!audioExtensions[format].some((ext) => named?.endsWith('.' + ext)))
    throw Error('文件扩展名与音频格式不匹配');
  const decoded = layer ? await decode(raw) : undefined;
  const recordedDurationMs = decoded && decoded.data.length * 1000 / decoded.sampleRate;
  if (recordedDurationMs > recordingDurationLimit(sha256, layer?.source ?? source))
    throw Error('录音层需使用最长 15 秒的完整单音录音');
  const ogg = await mono(raw, decoded, layer ? undefined : key);
  const sample = {
    id,
    root,
    unpitched,
    name: name?.trim() || file.replace(/\.[^.]+$/, ''),
    file,
    source: layer?.source ?? source,
    license,
    original: raw.toString('base64'),
    ogg: ogg.toString('base64'),
    sha256,
    layer,
    recordedDurationMs,
  };
  validateSamples([sample], ids);
  return sample;
}
export function archive(entries: Record<string, Uint8Array>) {
  let total = 0;
  for (const [name, data] of Object.entries(entries)) {
    if (
      !(data instanceof Uint8Array) ||
      /(^[\\/]|[\\:\0]|(^|\/)\.\.(\/|$))/.test(name) ||
      (total += data.length) > 134217728
    )
      throw Error('压缩包名称或大小无效');
  }
  return zipSync(entries, { level: 1 });
}
export function packHeader(name: string, gameVersion: string, version?: number | number[] | null) {
  const value = version ?? formats[gameVersion];
  if (!value) throw Error('请先下载目标 Java 版本资源以确定资源包格式');
  const [major, minor = 0] = Array.isArray(value) ? value : [value];
  if (!Number.isInteger(major) || !Number.isInteger(minor)) throw Error('未知的资源包版本');
  const format =
    major >= 65
      ? { min_format: [major, minor], max_format: [major, minor] }
      : { pack_format: major };
  return { major, metadata: json({ pack: { description: 'RSNote · ' + name, ...format } }) };
}
// A standalone vanilla event has only one base recording. Keep every
// original zone separately in the archive for lossless Ogg re-import.
export async function gamePack(pack: SamplePack, version?: number | number[] | null) {
  if (pack.samples?.some((s) => s.layer)) throw Error('原版全局资源包无法按音符使用实录层，请导出结构交付包');
  const centers = new Map<string, Buffer>();
  validateSamples(pack.samples, ids);
  for (const id of new Set((pack.samples ?? []).map((s) => s.id))) {
    const i = ids.indexOf(id);
    const { sample, shift } = selectSample(pack.samples, i, midi(12, i));
    const raw = Buffer.from(sample.ogg, 'base64');
    if (!shift) {
      centers.set(id, raw);
      continue;
    }
    checkOgg(raw);
    const { data, sampleRate } = await decode(raw);
    if (sampleRate < 8000 || sampleRate > 192000 || data.length > 15 * sampleRate)
      throw Error('音色采样率或长度无效');
    const step = (sampleRate / 44100) * 2 ** (shift / 12);
    const output = new Float32Array(Math.min(15 * 44100, Math.ceil(data.length / step)));
    for (let j = 0; j < output.length; j++) {
      const x = j * step,
        k = Math.floor(x);
      const fade = data.length / step > output.length ? Math.min(1, (output.length - j) / 882) : 1;
      output[j] = (data[k] + ((data[k + 1] ?? 0) - data[k]) * (x - k)) * fade;
    }
    centers.set(id, await encodeMono(output, 44100));
  }
  return makePack(pack, version, centers);
}

function zoneId(s: Pick<Sample, 'id' | 'root'>) {
  return s.root === undefined ? s.id : s.id + '_' + s.root;
}
export function makePack(
  { name, gameVersion, samples = [], cues = [] }: SamplePack,
  version?: number | number[] | null,
  centers?: Map<string, Buffer>,
) {
  validateSamples(samples, ids);
  if (samples.some((s) => s.layer)) throw Error('原版全局资源包无法按音符使用实录层，请导出结构交付包');
  if (!samples?.length && !cues.length) throw Error('工程没有自定义音色或音效');
  const { major, metadata } = packHeader(name, gameVersion, version);
  const entries = { 'pack.mcmeta': metadata };
  const sounds = {},
    list = [];
  const mapping = [];
  for (const s of samples) {
    if (s.id.startsWith('trumpet') && major < 84) throw Error('当前游戏版本不支持铜号');
    const buf = Buffer.from(s.ogg, 'base64');
    checkOgg(buf);
    if (hash(Buffer.from(s.original, 'base64')) !== s.sha256) throw Error('原始采样文件校验失败');
    entries[audioPath(zoneId(s))] = buf;
    const i = ids.indexOf(s.id);
    const chosen = selectSample(samples, i, midi(12, i));
    if (chosen.sample === s) {
      const base = centers?.get(s.id) ?? buf;
      entries[audioPath(s.id)] = base;
      mapping.push({
        id: s.id,
        root: chosen.root,
        shift: centers ? chosen.shift : 0,
        kind: centers ? chosen.kind : 'original',
        sha256: hash(base),
      });
    }
    sounds[event(s.id)] = { replace: true, sounds: ['rsnote/' + s.id] };
    list.push({
      id: s.id,
      root: s.root,
      unpitched: s.unpitched,
      name: s.name,
      license: s.license,
      source: s.source,
      sha256: hash(buf),
    });
  }
  if (samples.length) entries[folder + 'sounds.json'] = json(sounds);
  const clips = addCues(entries, cues);
  if (cues.length) entries['assets/rsnote/sounds.json'] = json(clips);
  entries['rsnote.json'] = json({
    format: samples.some((s) => s.root !== undefined) ? 2 : 1,
    gameVersion,
    samples: list,
    mapping,
  });
  entries['CREDITS.txt'] = strToU8(
    creditsText({ name, samples }, ['资源包里的录音都转成单声道 Ogg Vorbis。Mono Ogg Vorbis for RSNote.']),
  );
  return archive(entries);
}
// Portable project recordings archive. Original bytes are stored once per
// hash. The mono resource-pack copy can be rebuilt during import.
export function recordingPack({ samples }: SamplePack) {
  validateSamples(samples, ids);
  const entries: Record<string, Uint8Array> = {};
  const items = samples.map(({ original, ogg, recordedDurationMs, ...s }) => {
    const data = Buffer.from(original, 'base64');
    if (hash(data) !== s.sha256) throw Error('原始采样文件校验失败');
    entries['recordings/' + s.sha256] ??= data;
    return s;
  });
  entries['rsnote-recordings.json'] = json(items);
  return archive(entries);
}
export function addCues(entries: Record<string, Uint8Array>, cues: Cue[] = []) {
  checkCues(cues);
  const clips: Record<string, unknown> = {};
  for (const cue of cues) {
    const buf = Buffer.from(cue.ogg, 'base64');
    checkOgg(buf);
    if (hash(buf) !== cue.sha256) throw Error('人声或音效文件校验失败');
    const path = cueSound(cue).split(':')[1];
    entries['assets/rsnote/sounds/' + path + '.ogg'] = buf;
    clips[path] = { sounds: [{ name: cueSound(cue), stream: cue.duration > 5 }] };
  }
  return clips;
}
export async function readPack(input: Uint8Array): Promise<Sample[]> {
  if (!(input instanceof Uint8Array) || input.length > 32 * 1048576)
    throw Error('请选择 32 MiB 以内的音色包');
  let total = 0;
  const seen = new Set();
  const files = unzipSync(input, {
    filter(f) {
      if (
        f.name !== 'rsnote.json' &&
        f.name !== 'rsnote-recordings.json' &&
        !/^recordings\/[0-9a-f]{64}$/.test(f.name) &&
        !/^assets\/minecraft\/sounds\/rsnote\/[a-z0-9_]+\.ogg$/.test(f.name)
      )
        return false;
      if (
        seen.has(f.name) ||
        f.originalSize > (f.name.startsWith('recordings/') ?
          (iowaArchiveSize(f.name.slice('recordings/'.length)) ?? sourceLimit) : sourceLimit) ||
        (total += f.originalSize) > 32 * 1048576
      )
        throw Error('音色包内容过大或重复');
      seen.add(f.name);
      return true;
    },
  });
  if (files['rsnote-recordings.json']) {
    const items = JSON.parse(Buffer.from(files['rsnote-recordings.json']).toString());
    if (!Array.isArray(items) || !items.length || items.length > ids.length * 128)
      throw Error('实录音色包清单无效');
    const list: Sample[] = [];
    for (const s of items) {
      const bytes = files['recordings/' + s.sha256];
      if (!bytes || hash(bytes) !== s.sha256) throw Error('实录原文件缺失或校验失败');
      const { id, root, unpitched, name, file, source, license, layer } = s;
      list.push(await makeSample({ id, root, unpitched, name, file, source, license, layer, bytes }));
      validateSamples(list, ids);
    }
    return list;
  }
  if (!files['rsnote.json']) throw Error('需要 RSNote 导出的音色资源包 ZIP');
  const m = JSON.parse(Buffer.from(files['rsnote.json']).toString());
  if (
    ![1, 2].includes(m.format) ||
    !Array.isArray(m.samples) ||
    !m.samples.length ||
    m.samples.length > ids.length * 128
  )
    throw Error('音色清单无效');
  if (m.mapping !== undefined) {
    if (!Array.isArray(m.mapping) || m.mapping.length > ids.length) throw Error('声音映射无效');
    for (const base of m.mapping) {
      const data = files[audioPath(base.id)];
      if (!ids.includes(base.id) || !data || hash(data) !== base.sha256)
        throw Error('基础音色缺失或校验失败');
    }
  }
  const list = [];
  for (const s of m.samples) {
    const bytes = files[audioPath(zoneId(s))];
    if (!ids.includes(s.id) || !bytes || hash(bytes) !== s.sha256)
      throw Error('音色资源缺失或校验失败');
    checkOgg(Buffer.from(bytes));
    list.push(
      await makeSample({
        id: s.id,
        root: s.root,
        unpitched: s.unpitched,
        file: zoneId(s) + '.ogg',
        name: s.name,
        source: s.source,
        license: s.license,
        bytes,
      }),
    );
  }
  validateSamples(list, ids);
  return list;
}
export async function installPack(
  world: string,
  project: SamplePack,
  version?: number | number[] | null,
) {
  const level = join(world, 'level.dat');
  if (!(await stat(level).catch(() => null))?.isFile())
    throw Error('请选择包含 level.dat 的 Java 存档目录');
  const data = await gamePack(project, version);
  const modern = Number(project.gameVersion.split('.')[0]) >= 26;
  const folder = modern ? join(world, 'resourcepacks') : world;
  if (modern) {
    await mkdir(folder, { recursive: true });
    const info = await lstat(folder);
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('存档资源目录无效，未安装');
  }
  const dest = join(folder, 'resources.zip');
  try {
    await writeFile(dest, data, { flag: 'wx', flush: true });
  } catch (e) {
    if (e.code === 'EEXIST')
      throw Error('存档已有 resources.zip，未覆盖。请另存资源包并手动管理。');
    throw e;
  }
  return dest;
}
