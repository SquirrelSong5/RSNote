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
const ids = voices.map((v) => v.id);
const json = (x) => strToU8(JSON.stringify(x, null, 2));
const folder = 'assets/minecraft/';
const audioPath = (id) => folder + 'sounds/rsnote/' + id + '.ogg';
const event = (id) => 'block.note_block.' + id;
function checkOgg(buf: Buffer) {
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
async function mono(raw: Buffer, decoded?: Awaited<ReturnType<typeof decode>>) {
  const { data, sampleRate } = decoded ?? (await decode(raw));
  if (!decoded && data.length > sampleRate * 15) throw Error('请使用不超过 15 秒的音色单音');
  if (sampleRate < 8000 || sampleRate > 192000) throw Error('采样率须在 8000–192000 Hz 之间');
  if (raw.toString('ascii', 0, 4) === 'OggS' && raw[39] === 1) {
    checkOgg(raw);
    return raw;
  }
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
export async function makeSample({
  id,
  name,
  file,
  bytes,
  key,
  license = '',
  source = '本地文件',
}: SampleInput): Promise<Sample> {
  if (!ids.includes(id)) throw Error('请选择音符盒槽位');
  if (key !== undefined) {
    const item = publicSounds.find((x) => x.key === key);
    if (!item) throw Error('公共音色不存在');
    ({ source, license } = item);
    name = name || item.title;
    file = key + '-Fs4.ogg';
    const res = await fetch(source, { signal: AbortSignal.timeout(20000), redirect: 'error' });
    if (!res.ok) throw Error('下载失败 HTTP ' + res.status);
    const parts = [];
    let total = 0;
    for await (const part of res.body) {
      if ((total += part.length) > sourceLimit) throw Error('音色过大');
      parts.push(part);
    }
    bytes = Buffer.concat(parts);
  }
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > sourceLimit)
    throw Error('音色文件需在 4 MiB 以内');
  const raw = Buffer.from(bytes);
  const ext = { RIFF: 'wav', OggS: 'ogg', fLaC: 'flac' }[raw.toString('ascii', 0, 4)] || 'mp3';
  if (!file?.toLowerCase().endsWith('.' + ext)) throw Error('文件扩展名与音频格式不匹配');
  const ogg = await mono(raw);
  const sample = {
    id,
    name: name?.trim() || file.replace(/\.[^.]+$/, ''),
    file,
    source,
    license,
    original: raw.toString('base64'),
    ogg: ogg.toString('base64'),
    sha256: hash(raw),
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
export function makePack(
  { name, gameVersion, samples = [], cues = [] }: SamplePack,
  version?: number | number[] | null,
) {
  validateSamples(samples, ids);
  checkCues(cues);
  if (!samples?.length && !cues.length) throw Error('工程没有自定义音色或音效');
  const value = version ?? formats[gameVersion];
  if (!value) throw Error('请先下载目标 Java 版本资源以确定资源包格式');
  const [major, minor = 0] = Array.isArray(value) ? value : [value];
  if (!Number.isInteger(major) || !Number.isInteger(minor)) throw Error('未知的资源包版本');
  const format =
    major >= 65
      ? { min_format: [major, minor], max_format: [major, minor] }
      : { pack_format: major };
  const entries = { 'pack.mcmeta': json({ pack: { description: 'RSNote · ' + name, ...format } }) };
  const sounds = {},
    list = [];
  for (const s of samples) {
    if (s.id.startsWith('trumpet') && major < 84) throw Error('当前游戏版本不支持铜号');
    const buf = Buffer.from(s.ogg, 'base64');
    checkOgg(buf);
    if (hash(Buffer.from(s.original, 'base64')) !== s.sha256) throw Error('原始采样文件校验失败');
    entries[audioPath(s.id)] = buf;
    sounds[event(s.id)] = { replace: true, sounds: ['rsnote/' + s.id] };
    list.push({ id: s.id, name: s.name, license: s.license, source: s.source, sha256: hash(buf) });
  }
  if (samples.length) entries[folder + 'sounds.json'] = json(sounds);
  const clips = {};
  for (const cue of cues) {
    const buf = Buffer.from(cue.ogg, 'base64');
    checkOgg(buf);
    if (hash(buf) !== cue.sha256) throw Error('人声或音效文件校验失败');
    const path = cueSound(cue).split(':')[1];
    entries['assets/rsnote/sounds/' + path + '.ogg'] = buf;
    clips[path] = { sounds: [{ name: cueSound(cue), stream: cue.duration > 5 }] };
  }
  if (cues.length) entries['assets/rsnote/sounds.json'] = json(clips);
  entries['rsnote.json'] = json({ format: 1, gameVersion, samples: list });
  entries['CREDITS.txt'] = strToU8(
    list
      .map((s) => [s.name, s.source, s.license, 'Mono Ogg Vorbis for RSNote'].join('\n'))
      .join('\n\n'),
  );
  return archive(entries);
}
export async function readPack(input: Uint8Array): Promise<Sample[]> {
  if (!(input instanceof Uint8Array) || input.length > 32 * 1048576)
    throw Error('请选择 32 MiB 以内的音色包');
  let total = 0;
  const seen = new Set();
  const files = unzipSync(input, {
    filter(f) {
      if (f.name !== 'rsnote.json' && !ids.some((id) => f.name === audioPath(id))) return false;
      if (
        seen.has(f.name) ||
        f.originalSize > (f.name === 'rsnote.json' ? 65536 : sourceLimit) ||
        (total += f.originalSize) > 16 * 1048576
      )
        throw Error('音色包内容过大或重复');
      seen.add(f.name);
      return true;
    },
  });
  if (!files['rsnote.json']) throw Error('需要 RSNote 导出的音色资源包 ZIP');
  const m = JSON.parse(Buffer.from(files['rsnote.json']).toString());
  if (
    m.format !== 1 ||
    !Array.isArray(m.samples) ||
    !m.samples.length ||
    m.samples.length > ids.length
  )
    throw Error('音色清单无效');
  const list = [];
  for (const s of m.samples) {
    const bytes = files[audioPath(s.id)];
    if (!ids.includes(s.id) || !bytes || hash(bytes) !== s.sha256)
      throw Error('音色资源缺失或校验失败');
    checkOgg(Buffer.from(bytes));
    list.push(
      await makeSample({
        id: s.id,
        file: s.id + '.ogg',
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
  const data = makePack(project, version);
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
