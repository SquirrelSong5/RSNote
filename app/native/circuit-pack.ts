import { creditsText } from '../domain/project-credits.ts';
import { decode } from '../cli/audio.js';
import { voices } from '../domain/catalog.js';
import { selectSample } from '../domain/multisample.ts';
import { midi } from '../domain/pitch.ts';
import type { CircuitPlan } from '../domain/circuit.ts';
import { circuitVersion } from '../domain/circuit-nbt.ts';
import { boundRecording, eventPayload, eventUsesHead, recordingIdentity } from '../domain/circuit-sound.ts';
import { hasHeadSkin, headSkin, headTexture, skinPath } from '../domain/head-skin.ts';
import { validateSamples, type Sample, type SamplePack } from '../domain/samples.ts';
import { requireTarget } from '../domain/schematic.ts';
import { synth } from '../domain/synth.js';
import { png } from './png.ts';
import { addCues, archive, checkOgg, encodeMono, packHeader } from './samples.ts';
import { hash } from './storage.js';
import { recordingDurationLimit } from '../domain/recording-limits.ts';
import { releaseVariant } from '../domain/note-timing.ts';
import { soundDefinition } from '../domain/loudness.ts';

const rate = 44100;
const json = (data: unknown) => Buffer.from(JSON.stringify(data, null, 2));

async function source(i: number, sample?: Sample) {
  if (!sample) return { data: synth(i, rate), sampleRate: rate, ogg: undefined };
  const original = Buffer.from(sample.original, 'base64');
  if (hash(original) !== sample.sha256)
    throw Error('自定义采样校验失败：' + sample.name);
  const ogg = Buffer.from(sample.ogg, 'base64');
  checkOgg(ogg);
  const { data, sampleRate } = await decode(ogg);
  const limitSeconds = recordingDurationLimit(sample.sha256, sample.source) / 1000;
  if (sampleRate < 8000 || sampleRate > 192000 || data.length > limitSeconds * sampleRate)
    throw Error('音色采样率或长度无效：' + sample.name);
  if (sample.layer) {
    const decoded = await decode(original);
    const ms = decoded.data.length * 1000 / decoded.sampleRate;
    if (Math.abs(ms - data.length * 1000 / sampleRate) > 1)
      throw Error('实录 OGG 与原始录音时长不一致：' + sample.name);
  }
  return { data, sampleRate, ogg };
}

export async function readCircuitRecording(sample: Partial<Sample>) {
  if (!sample.layer || !sample.original || !sample.ogg)
    throw Error('缺少实录音频：' + sample.name);
  return source(voices.findIndex(({ id }) => id === sample.id), sample as Sample);
}

// A pitched sample plays faster/slower. Limit tails on extreme downward transpositions.
// Average the source interval before decimation to reduce aliases on high notes.
async function render(
  { data, sampleRate, ogg }: Awaited<ReturnType<typeof source>>,
  shift: number,
) {
  if (!shift && ogg) return ogg;
  const step = (sampleRate / rate) * 2 ** (shift / 12);
  const length = Math.ceil(data.length / step);
  const output = new Float32Array(Math.min(rate * 15, length));
  const samples = Math.ceil(step);
  for (let j = 0; j < output.length; j++) {
    let value = 0;
    for (let s = 0; s < samples; s++) {
      const p = (j + s / samples) * step;
      const i = Math.floor(p);
      const a = data[i] ?? 0;
      value += a + ((data[i + 1] ?? 0) - a) * (p - i);
    }
    output[j] =
      (value / samples) * (length > output.length ? Math.min(1, (output.length - j) / 882) : 1);
  }
  return encodeMono(output, rate);
}

export async function writeCircuitPack(plan: CircuitPlan, pack?: SamplePack): Promise<Uint8Array> {
  const { name, gameVersion, range } = plan;
  if (range !== 'heads' && range !== 'extended') throw Error('请指定扩展底座或自定义头颅方案。');
  if (pack?.gameVersion && gameVersion !== pack.gameVersion)
    throw Error('资源包和线路的目标版本不一致。');
  requireTarget(plan, gameVersion);
  circuitVersion(plan);
  if (pack?.hideHeads || pack?.visibleHeadsOnly) {
    const heads = plan.blocks.filter(b => b.id === 'player_head');
    if (!heads.length || !hasHeadSkin(gameVersion))
      throw Error('隐藏头颅需要 Java 1.21.9 或更新版本，且结构中有玩家头颅。');
    if (pack.visibleHeadsOnly) {
      const skins: Record<string, Uint8Array> = {
        'pack.mcmeta': packHeader(name + ' · 恢复头颅外观', gameVersion).metadata,
      };
      for (const i of new Set(heads.map(b => b.sound.i)))
        skins[skinPath(headTexture(i, plan))] = png(headSkin(i), 64, 64);
      return archive(skins);
    }
  }
  const samples = pack?.samples ?? [];
  validateSamples(
    samples,
    voices.map((v) => v.id),
  );
  const entries: Record<string, Uint8Array> = {
    'pack.mcmeta': packHeader(name, gameVersion).metadata,
  };
  const clips = addCues(entries, pack?.cues);
  const baseSounds: Record<string, unknown> = {};
  const vanillaEvents = new Set(plan.sounds.events.filter((e) => e.vanilla).map((e) => e.event));
  const groups = new Map<string, typeof plan.sounds.events>();
  for (const e of plan.sounds.events) {
    if (!groups.has(e.event)) groups.set(e.event, []);
    groups.get(e.event).push(e);
  }
  const mapping = [];
  const credits = new Set<string>();
  let total = 0;
  let previous: { i: number; sample?: Sample; audio: Awaited<ReturnType<typeof source>> };
  // Every loudness of one recording plays the same file. Quieter events come
  // last, so they find the full-level file whenever the song has one.
  const files = new Map<string, { file: string; sha256: string }>();
  const ordered = [...groups.values()].sort(([a], [b]) => Number(a.level !== undefined) - Number(b.level !== undefined));
  for (const group of ordered) {
    const [e] = group;
    const head = eventUsesHead(e, range);
    const payload = eventPayload(e);
    if (group.some((other) => eventUsesHead(other, range) !== head || eventPayload(other) !== payload))
      throw Error('同一声音事件绑定了冲突的发声内容：' + e.event);
    if (e.vanilla) continue;
    const { i, recording } = e;
    const voice = voices[i];
    const texture = head && hasHeadSkin(gameVersion) ? headTexture(i, plan) : undefined;
    if (texture && !entries[skinPath(texture)])
      entries[skinPath(texture)] = png(pack?.hideHeads ? new Uint8ClampedArray(64 * 64 * 4) : headSkin(i), 64, 64);
    const center = recording ? e.midi : midi(12 + e.shift, i);
    const selected = recording
      ? { sample: boundRecording(samples, e), root: e.midi, shift: 0, kind: 'original' }
      : selectSample(samples, i, e.sampleTarget ?? center, center);
    const { sample, root, shift, kind } = selected;
    const bindings = new Map<string, typeof e>();
    const keys = new Map<number, number>();
    for (const event of group) {
      keys.set(event.midi, event.clicks);
      if (event.recording)
        bindings.set(event.midi + '/' + recordingIdentity(event.recording), event);
    }
    if (!previous || previous.i !== i || previous.sample !== sample)
      previous = { i, sample, audio: await source(i, sample) };
    const recordingLayers = recording ? [] : undefined;
    for (const event of bindings.values()) {
      const bound = boundRecording(samples, event);
      if (bound.sha256 !== sample.sha256 || bound.original !== sample.original)
        throw Error('同一声音事件的原录音不一致：' + e.event);
      if (bound.ogg !== sample.ogg) {
        // Vorbis containers can differ while playing exactly the same decoded signal.
        const other = await source(event.i, bound);
        const expected = previous.audio;
        if (other.sampleRate !== expected.sampleRate || other.data.length !== expected.data.length ||
          !other.data.every((value, j) => value === expected.data[j]))
          throw Error('同一声音事件的 OGG 播放内容不一致：' + e.event);
      }
      recordingLayers.push({
        ...event.recording,
        voice: voices[event.i].id,
        midi: event.midi,
        recordedDurationMs: bound.recordedDurationMs,
        oggHash: hash(Buffer.from(bound.ogg, 'base64')),
      });
      credits.add([voices[event.i].id, 'MIDI ' + event.midi, bound.name, bound.layer.source, bound.license].join(' · '));
    }
    const take = JSON.stringify([i, sample?.sha256, sample?.root, shift, !recording, e.release]);
    let stored = e.level === undefined ? undefined : files.get(take);
    if (!stored) {
      // An exact release keeps the original speed and gain and only ends early.
      const data = !recording
        ? await render(previous.audio, shift)
        : e.release
          ? await encodeMono(
              releaseVariant(previous.audio.data, previous.audio.sampleRate, e.release.ms),
              previous.audio.sampleRate,
            )
          : previous.audio.ogg;
      if ((total += data.length) > 134217728) throw Error('音色包过大，请缩短采样或分段导出。');
      stored = { file: 'circuit/' + e.event, sha256: hash(data) };
      entries['assets/rsnote/sounds/' + stored.file + '.ogg'] = data;
      files.set(take, stored);
    }
    const { file, sha256 } = stored;
    const sounds = head ? clips : baseSounds;
    sounds[e.event] = { replace: true, sounds: [soundDefinition('rsnote:' + file, e.level)] };
    if (!recording) {
      credits.add(
        [
          voice.id,
          'MIDI ' + root,
          sample?.name ?? voice.name,
          sample?.source ?? 'RSNote 原创合成',
          sample?.license ?? '',
        ].join(' · '),
      );
    }
    mapping.push({
      event: (head ? 'rsnote:' : 'minecraft:') + e.event,
      voice: voice.id,
      texture,
      slot: head ? undefined : voices[e.slot].id,
      base: voices[e.slot].id,
      source: sample ? 'sample' : 'synth',
      sourceHash: sample?.sha256,
      recordingLayers,
      ...(e.release ? { release: e.release } : {}),
      ...(e.level === undefined ? {} : { level: e.level }),
      root,
      center,
      shift,
      kind,
      unpitched: sample?.unpitched,
      keys: [...keys]
        .sort(([a], [b]) => a - b)
        .map(([midi, clicks]) => ({
          midi,
          clicks,
          playbackShift: shift + (head ? 0 : clicks - 12),
        })),
      sha256,
    });
  }
  const baseEvents = Object.keys(baseSounds);
  for (const event of baseEvents)
    if (vanillaEvents.has(event)) throw Error('资源包不能覆盖保留的 Minecraft 原声事件：' + event);
  if (baseEvents.length) entries['assets/minecraft/sounds.json'] = json(baseSounds);
  if (Object.keys(clips).length) entries['assets/rsnote/sounds.json'] = json(clips);
  entries['circuit.json'] = json({
    gameVersion, range, soundMode: plan.sounds.soundMode, soundScheme: plan.sounds.soundScheme, mapping,
  });
  entries['CREDITS.txt'] = Buffer.from(
    creditsText({ name: plan.name, samples }, ['逐音明细 Per-note details:', ...credits]) + '实录层使用原速 OGG，按刻收音的事件只在谱面终点加 25 ms 线性淡出。旧音色移调按半音变速渲染，最长保留 15 秒。分享前请核对自定义音频授权。',
  );
  return archive(entries);
}
