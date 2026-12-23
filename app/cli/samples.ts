import type { PublicSelection } from '../domain/recorded-public-sound.ts';
import { writeDiagnostics } from '../domain/write-diagnostics.ts';
import { parseRoot, sampleRoot, sampleKey } from '../domain/multisample.ts';
import { recordingTail, recordingWarnings, selectRecording, validArticulation } from '../domain/recording-layers.ts';
import { recordingMap } from '../domain/recording-map.ts';
import { midi, keyFor } from '../domain/pitch.ts';
import { parseArgs } from 'node:util';
import { basename, dirname, extname, resolve } from 'node:path';
import { stat, readFile } from 'node:fs/promises';
import { readDoc, writeNew, profile } from './workflow.js';
import { serialize } from '../native/storage.js';
import { saveWithHistory } from './history.ts';
import { activitySession } from './activity.ts';
import { hash as versionHash } from '../native/storage.js';
import { registerProject } from '../native/library.js';
import { makeSample, gamePack, readPack, installPack, recordingPack } from '../native/samples.ts';
import { publicSounds, sourceLimit, mergeSamples, sampleInfo, validateSamples } from '../domain/samples.ts';
import type { Sample } from '../domain/samples.ts';
import { packVersion } from '../native/minecraft.js';
import { defaultVelocity, uid, vis } from '../domain/score.js';
import { recordingSlot, retargetTrack, slotSample, slotUsage, trackNotes, trackRoots } from '../domain/voice-slots.ts';
import type { ScoreTrack } from '../domain/adapt.ts';
import { render, play } from './audio.js';
import { voices } from '../domain/catalog.js';
import { cacheSample, sampleStatus, selectedRecordings } from '../native/sample-cache.ts';
import { recommendedPublicSound } from '../domain/sample-catalog.ts';
import { catalogCredit, creditLine } from '../domain/sound-credits.ts';
import { creditsReport, creditsText } from '../domain/project-credits.ts';
const recommended = recommendedPublicSound;
const help = `rsnote samples catalog | list 工程.rsn
rsnote samples credits 工程.rsn [--out CREDITS.txt]  所用录音的作者、许可、出处和能否商用，导出时附带的就是这份
rsnote samples usage 工程.rsn [--voice ID]    换声影响，含默认写入该槽的空轨和被裁剪隐藏的音符
rsnote samples status
rsnote samples cache --public 音色ID [--roots 60-72|48,52,55-60] [--public-articulation 奏法] [--public-velocity 0.8]
rsnote samples gaps [民族音色ID]
rsnote samples fetch 民族音色ID [--from 源档目录] --out 实录.zip
rsnote samples prepare-meta-piano --root MIDI [--from 原版WAV.zip] --out 立式钢琴.zip
rsnote samples add 工程.rsn --track 2 (--public 音色ID | --file 单音.wav [--root MIDI]) --out 新.rsn
                   一步换成录音乐器：自动挑一个没被别的轨占用的原版乐器位，整轨移过去，音高不变
rsnote samples add 工程.rsn --voice harp --public 音色ID [--roots 60-72|48,52,55-60] [--public-articulation 奏法] [--public-velocity 0.8] --out 新.rsn
rsnote samples add 工程.rsn --voice harp (--file 单音.wav|.opus [--root MIDI] [--license 授权说明] | --public piano) [--name 名称] [--replace] --out 新.rsn
rsnote samples rename 工程.rsn --voice harp --name 名称 --out 新.rsn
rsnote samples map 工程.rsn --file 录音映射.json [--replace] --out 新.rsn
rsnote samples remove 工程.rsn --voice harp [--root MIDI | --sample-key 键] --out 新.rsn
rsnote samples original 工程.rsn --voice harp [--root MIDI | --sample-key 键] --out 原文件.wav
rsnote samples preview 工程.rsn --voice harp [--midi MIDI] [--velocity 力度] [--articulation 奏法] [--duration-ms 毫秒] [--out 试听.wav]
rsnote samples pack 工程.rsn --out 音色.zip
rsnote samples import 工程.rsn --file 音色.zip [--replace] --out 新.rsn
rsnote samples install 工程.rsn --world 存档目录
用 --json 查目录、缺口或取包校验结果；目录每项带 credit（许可证 SPDX 或「声明」、出处、作者、能否商用、要不要署名、固定版本）。民族音色 ID 为 folk-erhu、folk-dizi、folk-guzheng、folk-pipa。
推荐钢琴是 ${recommended.key}（${recommended.title.replace(/（推荐）$/, '')}，${recommended.license}）：88 键逐键 Opus 原录音，每键四档力度。
不给 --roots 时只取这个乐器位（或 --track 那条轨）已写到的键，空的取 55-72；键多到放不下时只留写到的力度层。
Iowa 三角钢琴 recorded-iowa-steinway-b 可选，直接从学院官网下载，只有「可用于任何项目」的声明，不在 RSNote 商业授权范围内。旧版 tonejs 钢琴 piano 仍可选。
prepare-meta-piano 另取原版 WAV：每键四档，任一原 WAV 超过 4 MiB 时该键报错。用 samples import 离线导入生成的 ZIP。
同一音符盒槽位会全局换声。编辑可用 --dry-run 或 --in-place --revision 版本。仅 install 写入存档，不覆盖已有 resources.zip。`;
const save = ['dry-run', 'in-place', 'revision', 'out'];
const publicSelection = ['public', 'roots', 'public-articulation', 'public-velocity'];
const options = {
  catalog: [],
  status: [],
  cache: publicSelection,
  gaps: [],
  fetch: ['from', 'out'],
  'prepare-meta-piano': ['root', 'from', 'out'],
  list: [],
  usage: ['voice'],
  credits: ['out'],
  add: [...save, 'voice', 'track', 'name', 'file', ...publicSelection, 'replace', 'license', 'root'],
  map: [...save, 'file', 'replace'],
  remove: [...save, 'voice', 'root', 'sample-key'],
  rename: [...save, 'voice', 'name'],
  original: ['voice', 'out', 'root', 'sample-key'],
  preview: ['voice', 'out', 'midi', 'velocity', 'articulation', 'duration-ms'],
  pack: ['out'],
  import: [...save, 'file', 'replace'],
  install: ['world'],
};
function usage(score: ScoreTrack[], samples: Sample[], voice?: string) {
  if (voice !== undefined && !voices.some((v) => v.id === voice))
    throw Error('需要 --voice 指定有效的槽位 ID');
  return voices.flatMap(({ id, name }, index) => {
    if (voice !== undefined && id !== voice) return [];
    const tracks = score.flatMap((tr, r) => {
      const { affected, notes } = slotUsage([tr], index);
      if (!affected) return [];
      let hiddenNotes = 0;
      for (const clip of tr.clips)
        for (const n of clip.ns) if (n.i === index && !vis(clip, n)) hiddenNotes++;
      return [{ track: r + 1, name: tr.name, defaultVoice: tr.i === index, notes, hiddenNotes }];
    });
    return [{
      id, name, index,
      customName: slotSample(samples, index)?.name ?? null,
      samples: sampleInfo(samples.filter((s) => s.id === id)),
      affected: tracks.length,
      notes: tracks.reduce((sum, t) => sum + t.notes, 0),
      hiddenNotes: tracks.reduce((sum, t) => sum + t.hiddenNotes, 0),
      tracks,
    }];
  });
}

async function input(file, max) {
  if (!file || (await stat(file)).size > max) throw Error('需要 --file 指定大小合适的音色或资源包');
  return new Uint8Array(await readFile(file));
}
type Options = Partial<
  Record<
    | 'root'
    | 'midi'
    | 'voice'
    | 'world'
    | 'track'
    | 'file'
    | 'from'
    | 'name'
    | 'license'
    | 'public'
    | 'roots'
    | 'public-articulation'
    | 'public-velocity'
    | 'out'
    | 'revision',
    string
  > &
    Record<'in-place' | 'dry-run' | 'replace', boolean>
>;
export async function run(args: string[]) {
  if (!args.length || args.includes('--help')) return help;
  const [op, ...rest] = args;
  if (!Object.hasOwn(options, op)) throw Error('请查看 samples --help');
  const { values, positionals, tokens } = parseArgs({
    args: rest,
    options: Object.fromEntries(
      options[op].map((k) => [
        k,
        { type: ['in-place', 'replace', 'dry-run'].includes(k) ? 'boolean' : 'string' },
      ]),
    ),
    allowPositionals: true,
    tokens: true,
  });
  const v = values as Options & Partial<Record<'velocity' | 'articulation' | 'duration-ms' | 'sample-key', string>>;
  if (tokens.filter((t) => t.kind === 'option').length !== Object.keys(v).length)
    throw Error('参数重复');
  const count = ['catalog', 'status', 'cache', 'prepare-meta-piano'].includes(op) ? 0 : 1;
  if (positionals.length !== count && !(op === 'gaps' && positionals.length === 0))
    throw Error('参数数量错误');
  if (op === 'catalog')
    return publicSounds.map((item) => {
      const credit = catalogCredit(item);
      return { ...item, creditLine: creditLine(credit), credit };
    });
  if (op === 'status') return sampleStatus(profile);
  if (op === 'prepare-meta-piano') {
    const { prepareMetaPiano } = await import('./meta-piano.ts');
    return prepareMetaPiano(v);
  }
  if (op === 'gaps' || op === 'fetch') {
    const [key] = positionals;
    const folk = await import('./folk.ts');
    if (op === 'gaps') return folk.gaps({ key });
    if (!/\.zip$/i.test(v.out ?? '')) throw Error('请指定 --out 新.zip');
    if (v.from === '') throw Error('--from 需要源档目录');
    return folk.fetchArchive({ key, from: v.from, out: v.out });
  }
  const selection: PublicSelection = {
    roots: v.roots,
    articulation: v['public-articulation'],
    velocity: v['public-velocity'] === undefined ? undefined :
      v['public-velocity'].trim() ? Number(v['public-velocity']) : NaN,
  };
  if (op === 'cache') {
    if (!v.public) throw Error('需要 --public 指定公共音色');
    return cacheSample(profile, { key: v.public, ...selection });
  }
  const [path] = positionals,
    { doc, expected } = readDoc(path),
    p = doc.project,
    list = p.samples ?? [],
    dry = !!v['dry-run'];
  if (v.revision !== undefined && v.revision !== p.revision) throw Error('工程版本已变化');
  if (op === 'list') return sampleInfo(list);
  if (op === 'credits') {
    const credits = creditsReport(p);
    if (v.out === undefined) return { credits, text: creditsText(p) };
    if (!/\.txt$/i.test(v.out)) throw Error('请指定 .txt 文件');
    return { credits, ...writeNew(v.out, creditsText(p), false) };
  }
  if (op === 'usage') return { revision: p.revision, slots: usage(p.tracks, list, v.voice) };
  if (op === 'pack' || op === 'install') {
    if (op === 'pack' && list.some((s) => s.layer)) {
      if (!/\.zip$/i.test(v.out ?? '')) throw Error('请指定 .zip 文件');
      return writeNew(v.out, recordingPack(p), false);
    }
    const ver = await packVersion(profile, p.gameVersion);
    if (op === 'install') {
      if (!v.world) throw Error('需要 --world 指定存档目录');
      return { installed: await installPack(resolve(v.world), p, ver) };
    }
    if (!/\.zip$/i.test(v.out ?? '')) throw Error('请指定 .zip 文件');
    return writeNew(v.out, await gamePack(p, ver), false);
  }
  // --track：和桌面「选音色」里的录音乐器一样，一步挑好乐器位。
  let moved: { track: number; voice: string } | undefined;
  if (v.track !== undefined) {
    if (op !== 'add' || v.voice !== undefined) throw Error('--track 只用于 samples add，且不能和 --voice 同时用');
    const r = Number(v.track) - 1;
    if (!Number.isInteger(r) || !p.tracks[r]) throw Error('--track 须为有效的轨号（从 1 起）');
    const slot = recordingSlot(p, r);
    if (slot === undefined) throw Error('原版乐器位都被别的轨占用了，请用 --voice 指定要替换的乐器');
    if (v.public && v.roots === undefined && publicSounds.find((s) => s.key === v.public)?.revision)
      Object.assign(selection, { roots: trackRoots(p.tracks[r]), notes: trackNotes(p.tracks[r]) });
    if (v.root === undefined && v.file) v.root = '60';
    v.voice = voices[slot].id;
    v.replace = true;
    moved = { track: r + 1, voice: v.voice };
    retargetTrack(p.tracks[r], slot);
  }
  const id = v.voice,
    i = voices.findIndex((s) => s.id === id),
    root = v.root === undefined ? undefined : parseRoot(v.root),
    candidates = list.filter((s) => s.id === id && (root === undefined || sampleRoot(s) === root) &&
      (v['sample-key'] === undefined || sampleKey(s) === v['sample-key'])),
    sample = candidates[0];
  if (root !== undefined && v['sample-key'] !== undefined) throw Error('请仅指定 --root 或 --sample-key');
  if (!['import', 'map'].includes(op) && !voices.some((s) => s.id === id))
    throw Error('需要 --voice 指定有效的槽位 ID');
  if (!['add', 'import', 'map', 'preview'].includes(op) && !sample) throw Error('该槽位尚无匹配音色');
  if (op === 'original') {
    if (candidates.length > 1)
      throw Error('匹配多个录音，请指定 --root，或用 samples list 查询并指定 --sample-key');
    if (extname(v.out ?? '').toLowerCase() !== extname(sample.file).toLowerCase())
      throw Error('请保留原文件扩展名');
    return writeNew(v.out, Buffer.from(sample.original, 'base64'), false);
  }
  if (op === 'preview') {
    const target = v.midi === undefined ? midi(12, i) : parseRoot(v.midi);
    const velocity = v.velocity === undefined ? defaultVelocity : Number(v.velocity);
    const durationMs = v['duration-ms'] === undefined ? undefined : Number(v['duration-ms']);
    if (!Number.isFinite(velocity) || velocity < 0 || velocity > 1 || v.velocity?.trim() === '')
      throw Error('力度须为 0–1');
    if (durationMs !== undefined && (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > 600000))
      throw Error('时值须为 1–600000 毫秒');
    if (v.articulation !== undefined && !validArticulation(v.articulation)) throw Error('奏法名称无效');
    const recording = { pitch: target, velocity, articulation: v.articulation, durationMs };
    const selected = selectRecording<Sample>(list, i, recording);
    if (selected.kind === 'missing') throw Error(selected.diagnostic);
    const info = {
      target, velocity, root: selected.root, shift: selected.shift,
      kind: selected.kind === 'legacy' ? selected.legacyKind : selected.kind,
      sample: selected.sample && sampleInfo([selected.sample])[0],
      timing: selected.kind === 'recording' ? recordingTail(recording, selected.sample.recordedDurationMs, selected.sample.layer) : undefined,
    };
    const data = await render([{ i, k: keyFor(target, i), t: 0, a: velocity, recording }], p, {}, 0, 150);
    if (!v.out) {
      play(data, 1);
      return { played: true, ...info };
    }
    if (!/\.wav$/i.test(v.out)) throw Error('请指定 .wav 文件');
    return { ...writeNew(v.out, data, false), ...info };
  }
  if (
    v['in-place']
      ? v.out !== undefined || !v.revision || !/\.rsn$/i.test(path)
      : (!dry || v.out !== undefined) && !/\.rsn$/i.test(v.out ?? '')
  )
    throw Error('请指定 --out 新.rsn 或 --in-place --revision 版本');
  if (op === 'add') {
    if (!!v.public === !!v.file) throw Error('请指定 --public 或 --file 其中一项');
    if (v.public && root !== undefined) throw Error('公共音色已标明根音');
    if (v.public) {
      const item = publicSounds.find((s) => s.key === v.public);
      if (!item) throw Error('公共音色不存在');
      if (item.revision && v.roots === undefined && !moved) {
        // 没给 --roots：只取已经写在这个乐器位上的键，和桌面「用在这条轨」一样。
        const slot = { i, name: '', clips: p.tracks.flatMap((t) => t.clips.map((c) => ({ ns: c.ns.filter((n) => n.i === i) }))) };
        Object.assign(selection, { roots: trackRoots(slot), notes: trackNotes(slot) });
      }
      const zones = selectedRecordings(item, selection);
      const keys = new Set(zones?.map((zone) => sampleKey({ ...zone, id })));
      if (!v.replace && list.some((s) => s.id === id &&
        (item.revision ? keys.has(sampleKey(s)) : !s.layer)))
        throw Error('已有自定义音色，请用 --replace 确认替换');
      const { makePublicInstrument } = await import('../native/public-instrument.ts');
      const items = await makePublicInstrument({ id, key: v.public, name: v.name, ...selection }, profile, list);
      p.samples = item.revision
        ? mergeSamples(list, items, v.replace)
        : [...list.filter((s) => s.id !== id || s.layer), ...items];
    } else {
      if (v.roots !== undefined || v['public-articulation'] !== undefined || selection.velocity !== undefined)
        throw Error('--roots、--public-articulation 和 --public-velocity 需要 --public');
      if (!v.replace && list.some((s) => !s.layer && sampleKey(s) === sampleKey({ id, root })))
        throw Error('已有自定义音色，请用 --replace 确认替换');
      const s = await makeSample(
        {
          id,
          root,
          name: v.name,
          license: v.license,
          file: v.file && basename(v.file),
          bytes: v.file && (await input(v.file, sourceLimit)),
        },
        profile,
        list,
      );
      p.samples = mergeSamples(list, [s], v.replace);
    }
  } else if (op === 'map') {
    const mapping = recordingMap(JSON.parse(Buffer.from(await input(v.file, 1048576)).toString('utf8')));
    let next = list;
    for (const row of mapping) {
      const sample = await makeSample({
        ...row,
        file: basename(row.file),
        bytes: await input(resolve(dirname(v.file), row.file), sourceLimit),
      });
      next = mergeSamples(next, [sample], v.replace);
      validateSamples(next, voices.map((voice) => voice.id));
    }
    p.samples = next;
  } else if (op === 'import') {
    p.samples = mergeSamples(list, await readPack(await input(v.file, 32 * 1048576)), v.replace);
  } else if (op === 'remove') {
    if (root !== undefined && candidates.length > 1) throw Error('同根音有多层，请用 --sample-key 指定');
    p.samples = list.filter((s) => !candidates.includes(s));
  }
  else {
    if (!v.name?.trim()) throw Error('请指定 --name');
    for (const zone of list) if (zone.id === id) zone.name = v.name.trim();
  }
  p.revision = uid();
  const data = serialize(doc);
  const warnings = recordingWarnings(p);
  const out = v['in-place'] ? path : v.out;
  if (!dry) {
    if (v['in-place']) await saveWithHistory(path, data, expected);
    else writeNew(out, data, false);
    await registerProject(profile, resolve(out), p.name, {source: resolve(path), expected, digest: versionHash(data), session: activitySession()}).catch(() => {});
  }
  return {
    dryRun: dry,
    out: dry ? null : resolve(out),
    revision: p.revision,
    ...warnings,
    ...writeDiagnostics(p),
    ...(moved ? { moved } : {}),
    samples: sampleInfo(p.samples),
  };
}
