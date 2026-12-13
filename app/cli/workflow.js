import { importTrack } from '../domain/adapt.ts';
import { budgetSettings } from '../domain/optimize.ts';
import { registerProject } from '../native/library.js';
import releases from '../domain/releases.json' with { type: 'json' };
import { join, basename, extname, resolve } from 'node:path';
import { homedir } from 'node:os';
import { statSync, readFileSync, writeFileSync } from 'node:fs';
import { assets, mediaAt } from '../native/minecraft.js';
import { serialize, hash, atomic, Drafts } from '../native/storage.js';
import { blank, uid, triggers, heard, modify, vis } from '../domain/score.js';
import { sampleProject } from '../domain/sample.js';
import { readMidi, readNbs, readLyrics, writeMidi, writeNbs } from '../domain/codecs.js';
import { edit, operations, voiceId } from '../domain/edit.js';
import { checkProposal } from '../domain/proposal.js';
import { validate } from '../domain/validate.js';
import { render, play, reference } from './audio.js';

export const profile =
  process.env.RSNOTE_PROFILE ||
  join(
    process.platform === 'darwin'
      ? join(homedir(), 'Library/Application Support')
      : (process.env.APPDATA ?? join(homedir(), 'AppData/Roaming')),
    'RSNote',
  );
const reads = ['track', 'start', 'end', 'revision'],
  save = ['revision', 'out', 'in-place', 'dry-run'],
  audio = [...reads, 'audible', 'mix', 'proposal'];
export const commands = {
  doctor: [0],
  schema: [0],
  assets: [1],
  drafts: [0],
  recover: [1, 'out', 'dry-run'],
  new: [0, 'game', 'template', 'name', 'out', 'dry-run'],
  edit: [1, 'ops', ...save],
  apply: [1, 'proposal', ...save],
  undo: [1, ...save],
  redo: [1, ...save],
  import: [1, 'game', 'into', 'lyrics', 'voice', 'track', ...save],
  inspect: [1, ...reads, 'full'],
  triggers: [1, ...reads, 'audible', 'proposal'],
  propose: [1, ...reads, 'out', 'shift', 'voice', 'dry-run'],
  export: [1, ...audio, 'out', 'dry-run'],
  play: [1, ...audio, 'loops'],
};
function number(raw, def) {
  if (raw === undefined) return def;
  if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(+raw)) throw Error('需要整数参数');
  return +raw;
}
function load(path, limit = 16) {
  if (!path) throw Error('缺少输入文件');
  const info = statSync(path);
  if (!info.isFile() || info.size > limit * 1048576)
    throw Error('文件无效或超过 ' + limit + ' MiB');
  return readFileSync(path);
}
const parse = (b) => JSON.parse(b.toString('utf8').replace(/^\uFEFF/, ''));
export function readDoc(path) {
  if (!/\.(rsn|bak)$/i.test(path)) throw Error('需要 .rsn 或 .bak 工程');
  const raw = load(path, 128);
  return { doc: validate(parse(raw)), expected: hash(raw) };
}
function summary({ project: p, view }, start = 0, end = Infinity, r) {
  const { routing, support, layout, width } = budgetSettings(p);
  const notes = (t) =>
    t.clips.flatMap((c) => c.ns.filter((n) => vis(c, n) && n.t >= start && n.t < end));
  return {
    project: p.name,
    gameVersion: p.gameVersion ?? null,
    buildRouting: routing,
    buildSupport: support,
    buildLayout: layout,
    buildWidth: width,
    revision: p.revision,
    bpm: p.bpm,
    meter: p.meter,
    origin: p.origin,
    shift: p.shift,
    marks: p.marks,
    lyrics: p.lyrics,
    samples: p.samples?.map(({ id, name, file, sha256 }) => ({ id, name, file, sha256 })),
    reference: p.ref?.name ?? null,
    range: view.range ?? null,
    view,
    tracks: p.tracks.map((t, j) => ({
      index: j + 1,
      name: t.name,
      voice: t.i,
      mute: t.mute,
      solo: t.solo,
      aux: t.aux,
      group: t.group,
      notes: notes(t).length,
      clips: t.clips.map((c, k) => ({ index: k + 1, id: c.id, start: c.a, end: c.b })),
    })),
    notes: r ? notes(p.tracks[r - 1]) : undefined,
  };
}
export function writeNew(path, data, dry) {
  if (!path && !dry) throw Error('请用 --out 指定新文件');
  if (!dry) writeFileSync(path, data, { flag: 'wx', flush: true });
  return { dryRun: dry, out: dry ? null : resolve(path) };
}
async function importData(doc, file, v) {
  const ext = extname(file).toLowerCase(),
    p = doc.project;
  const music = ['.mid', '.midi', '.nbs'].includes(ext),
    audio = ['.wav', '.mp3', '.ogg', '.flac'].includes(ext);
  if (v.lyrics !== undefined) {
    if (!audio) throw Error('只有导入原曲时可用 --lyrics');
    if (extname(v.lyrics).toLowerCase() !== '.lrc') throw Error('--lyrics 需要 .lrc 歌词文件');
  }
  if (!music && (v.track !== undefined || v.voice !== undefined))
    throw Error('只有乐谱可选轨或换音色');
  if (music) {
    const rows = (ext === '.nbs' ? readNbs : readMidi)(load(file));
    if (!rows.length || rows.length > 256 || rows.reduce((n, r) => n + r.ns.length, 0) > 60000)
      throw Error('乐谱为空或过大');
    if (!v.into) p.tracks = [];
    const chosen = number(v.track);
    if (chosen !== undefined && !(chosen >= 1 && chosen <= rows.length)) throw Error('源轨不存在');
    for (const [j, row] of rows.entries()) {
      if (chosen && chosen !== j + 1) continue;
      const forced = v.voice === undefined ? undefined : voiceId(v.voice);
      p.tracks.push(importTrack(row, forced ?? -1));
    }
  } else if (audio || ext === '.lrc') {
    const lyrics = audio ? v.lyrics : file;
    const rows = lyrics === undefined ? undefined : readLyrics(load(lyrics).toString('utf8'));
    if (audio) {
      p.ref = { name: basename(file), ...(await reference(load(file, 128))) };
      p.shift = 0;
    }
    if (rows) p.lyrics = rows;
  } else throw Error('支持 MIDI、NBS、LRC、WAV、MP3、Ogg Vorbis、FLAC');
  if (!v.into) p.name = basename(file, extname(file));
}
export async function workflow(cmd, args, v) {
  const [count, ...allowed] = commands[cmd];
  if (args.length !== (cmd === 'assets' && args[0] === 'use' ? 2 : count))
    throw Error('参数数量错误，请运行 rsnote --help');
  for (const key of Object.keys(v))
    if (key !== 'json' && !allowed.includes(key)) throw Error('此命令不接受 --' + key);
  const [file] = args;
  if (cmd === 'schema')
    return {
      operations,
      example: [
        { op: 'clip.add', track: 1, start: 0, end: 60 },
        {
          op: 'note.add',
          track: 1,
          t: 0,
          k: 12,
          voice: 'flute',
          a: 0.6,
          tail: { kind: 'repeat', ticks: 6, step: 2 },
        },
      ],
      units:
        '1 tick = 0.1s, 1-based track/clip/index, [start,end), k=0..24, a=0..1. tail: null | {kind: hold/fade/repeat, ticks: 2..6000, step (repeat only)}',
    };
  if (cmd === 'assets') return assets(profile, ...args);
  const drafts = new Drafts(join(profile, 'drafts'));
  if (cmd === 'drafts') return drafts.recent();
  if (cmd === 'import' && v.into === '') throw Error('--into 需要源工程路径');
  const source = cmd === 'import' ? v.into : ['new', 'recover'].includes(cmd) ? undefined : file;
  if (!source && (v['in-place'] || v.revision !== undefined)) throw Error('未指定源工程');
  let { doc, expected } = source
    ? readDoc(source)
    : { doc: { format: 'RSNote-prototype-1', project: blank(), view: {} } };
  let p = doc.project;
  const dry = !!v['dry-run'],
    out = v.out,
    r = number(v.track),
    start = number(v.start, 0),
    end = number(v.end);
  if (v.revision !== undefined && p.revision !== v.revision)
    throw Error('工程版本已变化，请重新读取');
  if (cmd !== 'import' && r !== undefined && !(r >= 1 && r <= p.tracks.length))
    throw Error('音轨不存在');
  if (start < 0 || start > 360000 || (end !== undefined && (end <= start || end > 360000)))
    throw Error('无效起止范围');
  if (cmd === 'inspect') return v.full ? doc : summary(doc, start, end, r);
  if (cmd === 'propose') {
    const shift = number(v.shift, 0);
    if (
      !r ||
      (!shift && !v.voice) ||
      (!dry && !out) ||
      (out !== undefined && !/\.rsnp$/i.test(out))
    )
      throw Error('需要 --track、--shift 或 --voice，以及 --out 新文件.rsnp 或 --dry-run');
    const ns = summary(doc, start, end, r).notes;
    if (!ns.length) throw Error('范围内没有音符');
    const patch = {
      format: 'RSNote-proposal-1',
      revision: p.revision,
      track: r - 1,
      ids: ns.map((n) => n.id),
      shift,
      voice: v.voice ?? null,
    };
    checkProposal(patch, p);
    return {
      revision: p.revision,
      track: r,
      notes: ns.length,
      shift,
      voice: patch.voice,
      ...writeNew(out, JSON.stringify(patch), dry),
    };
  }
  if (cmd === 'apply' || v.proposal !== undefined) {
    const patch = parse(load(v.proposal));
    const checked = checkProposal(patch, p);
    if (!modify(p, patch.ids, patch.shift, 0, checked.v)) throw Error('试改冲突');
  }
  if (['play', 'export', 'triggers'].includes(cmd)) {
    const ns = [];
    for (const n of triggers(p))
      if (
        n.t >= start &&
        (end === undefined || n.t < end) &&
        (!r || r === n.r + 1) &&
        (!(v.audible || cmd === 'play') || heard(n.r, p))
      )
        ns.push(n);
    ns.sort((a, b) => a.t - b.t);
    if (cmd === 'triggers') return ns;
    const ext = cmd === 'play' ? '.wav' : extname(out ?? '').toLowerCase();
    if (!['.wav', '.mid', '.midi', '.nbs'].includes(ext))
      throw Error('请用 --out 指定 WAV、MIDI 或 NBS');
    if (v.mix && ext !== '.wav') throw Error('仅 WAV 支持 --mix');
    if (
      !ns.length &&
      (!v.mix || v.mix === 'score') &&
      !(
        ext === '.wav' &&
        !r &&
        p.cues?.some((c) => c.t < (end ?? Infinity) && c.t + c.duration * 10 > start)
      )
    )
      throw Error('范围内没有可用音符');
    for (const n of ns) n.t -= start;
    const data =
      ext === '.wav'
        ? await render(
            ns,
            r ? { ...p, cues: [] } : p,
            await mediaAt(profile, profile, p.gameVersion),
            start,
            end,
            v.mix,
          )
        : ext === '.nbs'
          ? writeNbs(ns, p)
          : writeMidi(ns, p);
    if (cmd === 'play') {
      play(data, number(v.loops, 1));
      return { played: true, hits: ns.length };
    }
    return { hits: ns.length, ...writeNew(out, data, dry) };
  }
  if (cmd === 'new') {
    if (v.template === 'sample') {
      doc.project = sampleProject();
    } else if (v.template !== undefined && v.template !== 'blank')
      throw Error('模板为 blank 或 sample');
    if (v.name !== undefined) doc.project.name = v.name;
  }
  if (cmd === 'edit') {
    if (!v.ops) throw Error('需要 --ops 操作列表.json 或 --ops -');
    const ops = v.ops === '-' ? readFileSync(0) : load(v.ops);
    if (ops.length > 16777216) throw Error('操作文件超过 16 MiB');
    doc = edit(doc, parse(ops));
  }
  if (cmd === 'new' || (cmd === 'import' && !v.into)) {
    if (
      !releases.includes(v.game) &&
      !(v.game && (await assets(profile, 'status')).cached.includes(v.game))
    )
      throw Error('新建工程需要 --game 指定 Java 版本，例如 --game 26.1.2');
    doc.project.gameVersion = v.game;
  } else if (v.game !== undefined) throw Error('导入已有工程时沿用工程版本');
  if (cmd === 'import') await importData(doc, file, v);
  if (cmd === 'recover') doc = await drafts.read(file);
  if (cmd === 'undo' || cmd === 'redo') {
    const backup = readDoc(file + '.bak').doc;
    if (backup.project.id !== doc.project.id) throw Error('备份不属于该工程');
    doc = backup;
  }
  if (!['recover', 'undo', 'redo'].includes(cmd)) doc.project.revision = uid();
  const text = serialize(doc);
  let result;
  if (v['in-place']) {
    if (out !== undefined || !v.revision || !source.toLowerCase().endsWith('.rsn'))
      throw Error('原位修改需要 .rsn 及 --revision，不能同时指定 --out');
    if (!dry) await atomic(source, text, { backup: true, expected });
    result = { dryRun: dry, out: dry ? null : resolve(source) };
  } else {
    if (out !== undefined && !/\.rsn$/i.test(out)) throw Error('请保存为 .rsn');
    result = writeNew(out, text, dry);
  }
  if (result.out) {
    try {
      await registerProject(profile, result.out, doc.project.name);
    } catch {
      result.warning = '工程已写入，但无法登记到最近工程';
    }
  }
  return {
    ...result,
    project: doc.project.name,
    revision: doc.project.revision,
    tracks: doc.project.tracks.length,
  };
}
