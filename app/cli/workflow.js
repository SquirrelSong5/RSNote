import { packReport } from '../domain/pack-need.ts';
import { creditsPath, creditsText, hasRecordings } from '../domain/project-credits.ts';
import { writeDiagnostics } from '../domain/write-diagnostics.ts';
import { importData } from './materials.ts';
import { recordingWarnings } from '../domain/recording-layers.ts';
import { activityProject, activityScope, activityChanges, activitySession } from './activity.ts';
import { buildSettings } from '../domain/build-settings.ts';
import { registerProject } from '../native/library.js';
import releases from '../domain/releases.json' with { type: 'json' };
import { join, extname, resolve } from 'node:path';
import { homedir } from 'node:os';
import { statSync, readFileSync, writeFileSync } from 'node:fs';
import { assets, mediaAt } from '../native/minecraft.js';
import { serialize, hash, Drafts } from '../native/storage.js';
import { history, navigate, saveWithHistory } from './history.ts';
import { midi, blank, uid, triggers, heard, modify, vis } from '../domain/score.js';
import { sampleProject } from '../domain/sample.js';
import { writeMidi, writeNbs } from '../domain/codecs.js';
import { edit, operations, editUsage } from '../domain/edit.js';
import { checkProposal } from '../domain/proposal.js';
import { applyProposal } from '../domain/proposal-ops.ts';
import { propose as proposeV2, audition, choiceOf, usesV2, pairedWav } from './proposal.ts';
import { validate } from '../domain/validate.js';
import { render, renderMix, play, pcm } from './audio.js';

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
  pick = ['only', 'tracks', 'accept-start', 'accept-end'],
  audio = [...reads, 'audible', 'mix', 'proposal', 'side', ...pick];
export const commands = {
  doctor: [0],
  schema: [0],
  assets: [1],
  drafts: [0],
  recover: [1, 'out', 'dry-run'],
  new: [0, 'game', 'template', 'name', 'out', 'dry-run'],
  edit: [1, 'ops', ...save],
  apply: [1, 'proposal', ...pick, ...save],
  history: [1, 'revision'],
  restore: [1, 'to', ...save],
  undo: [1, 'steps', ...save],
  redo: [1, 'steps', ...save],
  import: [1, 'game', 'into', 'lyrics', 'audio', 'shift', 'parts', 'fit', 'voice', 'track', ...save],
  inspect: [1, ...reads, 'full'],
  triggers: [1, ...reads, 'audible', 'proposal', 'side', ...pick],
  propose: [1, ...reads, 'tracks', 'ops', 'out', 'shift', 'transpose', 'voice', 'dry-run'],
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
export function readDoc(path, command = undefined) {
  if (!/\.(rsn|bak)$/i.test(path)) throw Error('需要 .rsn 或 .bak 工程');
  activityProject(path, command);
  const raw = load(path, 128);
  const source = parse(raw);
  return { doc: validate(source), expected: hash(raw), source };
}
function summary({ project: p, view }, start = 0, end = Infinity, r) {
  const { routing, support, layout, width } = buildSettings(p);
  const notes = (t) =>
    t.clips.flatMap((c) => c.ns.filter((n) => vis(c, n) && n.t >= start && n.t < end));
  return {
    project: p.name,
    ...recordingWarnings(p, start, end, r),
    gameVersion: p.gameVersion ?? null,
    buildRange:p.buildRange??null,
    buildSoundScheme: p.buildSoundScheme ?? null,
    buildRouting: routing,
    buildSupport: support,
    buildLayout: p.buildSpatial ? 'spatial' : p.buildRule ? 'custom' : layout,
    ...(p.buildSpatial ? { buildSpatial: p.buildSpatial } : {}),
    ...(p.buildRule ? { buildRule: p.buildRule } : {}),
    buildWidth: p.buildRule?.width ?? width,
    revision: p.revision,
    bpm: p.bpm,
    meter: p.meter,
    origin: p.origin,
    shift: p.shift,
    marks: p.marks,
    lyrics: p.lyrics,
    samples: p.samples?.map(({ id, name, file, sha256 }) => ({ id, name, file, sha256 })),
    reference: p.ref?.name ?? null,
    ...packReport(p),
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
      soundRoute: t.soundRoute,
      dynamics: t.dynamics,
      notes: notes(t).length,
      clips: t.clips.map((c, k) => ({ index: k + 1, id: c.id, start: c.a, end: c.b })),
    })),
    notes: r ? notes(p.tracks[r - 1]).map(n=>({...n,midi:midi(n.k,n.i)})) : undefined,
  };
}
export function writeNew(path, data, dry) {
  if (!path && !dry) throw Error('请用 --out 指定新文件');
  if (!dry) writeFileSync(path, data, { flag: 'wx', flush: true });
  return { dryRun: dry, out: dry ? null : resolve(path) };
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
      editUsage,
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
        '1 tick = 0.1s, 1-based track/clip/index, [start,end), midi=0..127 or signed k=midi-54-12*octave (vanilla k=0..24), a=0..1. tail: null | {kind: hold/fade/repeat, ticks: 2..6000, step (repeat only)} | {kind: recording, ticks: 1..6000}. articulation: a recording technique, legacy, or null to clear. buildSoundScheme: vanilla | auto | no-heads | heads | custom | null (legacy). soundRoute: auto | vanilla | base | head | null (inherit), active in custom. dynamics: true | false, per track: velocity is heard in the game for notes that would use game sounds under auto; needs the resource pack.',
    };
  if (cmd === 'assets') return assets(profile, ...args);
  const drafts = new Drafts(join(profile, 'drafts'));
  if (cmd === 'drafts') return drafts.recent();
  if (cmd === 'import' && v.into === '') throw Error('--into 需要源工程路径');
  const source = cmd === 'import' ? v.into : ['new', 'recover'].includes(cmd) ? undefined : file;
  if (!source && (v['in-place'] || v.revision !== undefined)) throw Error('未指定源工程');
  let { doc, expected } = source
    ? readDoc(source, cmd)
    : { doc: { format: 'RSNote-prototype-1', project: blank(), view: {} } };
  let p = doc.project;
  let dry = !!v['dry-run'],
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
  const scope = { tracks: r ? [r] : undefined, start: v.start !== undefined || end !== undefined ? start : undefined, end };
  if (cmd === 'history') return history(source, p, expected);
  if (cmd === 'inspect') {
    if (!v.full) activityScope(scope, p);
    return v.full ? doc : summary(doc, start, end, r);
  }
  if (cmd === 'propose' && usesV2(v)) {
    if ((!dry && !out) || (out !== undefined && !/\.rsnp$/i.test(out)))
      throw Error('需要 --out 新文件.rsnp 或 --dry-run');
    const opsText =
      v.ops === undefined ? null : (v.ops === '-' ? readFileSync(0) : load(v.ops)).toString('utf8');
    const made = proposeV2(doc, v, opsText, r, start, end);
    return {
      revision: p.revision,
      tracks: made.proposal.tracks,
      range: made.proposal.range,
      window: made.window,
      ...made.summary,
      ...writeNew(out, JSON.stringify(made.proposal), dry),
    };
  }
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
    checkProposal(patch, p, activityChanges);
    return {
      revision: p.revision,
      track: r,
      notes: ns.length,
      shift,
      voice: patch.voice,
      ...writeNew(out, JSON.stringify(patch), dry),
    };
  }
  let heardWindow, applied;
  if (v.proposal === undefined && ['side', 'only', 'tracks', 'accept-start', 'accept-end'].some((k) => v[k] !== undefined))
    throw Error('--side、--only、--tracks、--accept-start、--accept-end 需要 --proposal');
  if (cmd === 'apply' && !v.proposal) throw Error('需要 --proposal 建议.rsnp');
  if (cmd === 'apply') {
    const patch = parse(load(v.proposal));
    const res = applyProposal(doc, patch, choiceOf(v));
    activityChanges(p, res.doc.project);
    applied = { merged: res.merged, ...res.summary };
    doc = res.doc;
    p = doc.project;
  } else if (v.proposal !== undefined) {
    const heard = audition(doc, parse(load(v.proposal)), v);
    p = heard.project;
    start = heard.start;
    end = heard.end;
    heardWindow = heard;
  }
  if (['play', 'export', 'triggers'].includes(cmd)) {
    const ext = cmd === 'play' ? '.wav' : extname(out ?? '').toLowerCase();
    const collect = (q) => {
      const list = [];
      for (const n of triggers(q, { recordings: ext === '.wav' }))
        if (
          n.t >= start &&
          (end === undefined || n.t < end) &&
          (!r || r === n.r + 1) &&
          (!(v.audible || cmd === 'play') || heard(n.r, q))
        )
          list.push(n);
      return list.sort((a, b) => a.t - b.t);
    };
    if (heardWindow)
      activityChanges(heardWindow.before, heardWindow.after, { ...scope, start, end, side: heardWindow.side });
    else {
      const silent = v.mix === 'ref' || (r && (cmd === 'play' || v.audible) && !heard(r - 1, p));
      activityScope(scope, silent ? undefined : p);
    }
    const ns = collect(p);
    // A proposal comparison may legitimately be silent on one or both sides.
    const paired = heardWindow && ext === '.wav';
    if (cmd === 'triggers')
      return heardWindow
        ? { side: heardWindow.side, start, end, window: heardWindow.window, hits: ns }
        : ns;
    if (!['.wav', '.mid', '.midi', '.nbs'].includes(ext))
      throw Error('请用 --out 指定 WAV、MIDI 或 NBS');
    if (v.mix && ext !== '.wav') throw Error('仅 WAV 支持 --mix');
    if (
      !paired &&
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
    const warnings = [];
    let gain;
    const media = ext === '.wav' ? await mediaAt(profile, profile, p.gameVersion) : null;
    let data = paired
      ? await pairedWav(
          async (which) => {
            const q = heardWindow[which],
              list = which === heardWindow.side ? ns : collect(q);
            if (list !== ns) for (const n of list) n.t -= start;
            return renderMix(list, r ? { ...q, cues: [] } : q, media, start, end, v.mix, warnings);
          },
          heardWindow.side,
          end - start,
          pcm,
        ).then((x) => ((gain = x.gain), x.data))
      : ext === '.wav'
        ? await render(
            ns,
            r ? { ...p, cues: [] } : p,
            media,
            start,
            end,
            v.mix,
            warnings,
          )
        : ext === '.nbs'
          ? writeNbs(ns, p)
          : writeMidi(ns, p);
    const side = heardWindow ? { side: heardWindow.side, start, end, ...(gain && { gain }) } : {};
    if (cmd === 'play') {
      play(data, number(v.loops, 1));
      return { played: true, hits: ns.length, ...side, ...(warnings.length && { warnings }) };
    }
    const saved = writeNew(out, data, dry);
    // WAV 里听得到工程的录音，旁边附一份署名。
    const credits = ext === '.wav' && !dry && hasRecordings(p) ? writeNew(creditsPath(out), creditsText(p), false).out : undefined;
    return { hits: ns.length, ...side, ...saved, ...(credits && { credits }), ...(warnings.length && { warnings }) };
  }
  if (cmd === 'new') {
    if(v.template!=='sample') p.buildRange='vanilla';
    if (v.template === 'sample') {
      // Matches the desktop sample and new projects.
      doc.project = { ...sampleProject(), buildSoundScheme: 'auto' };
    } else if (v.template !== undefined && v.template !== 'blank')
      throw Error('模板为 blank 或 sample');
    if (v.name !== undefined) doc.project.name = v.name;
  }
  if (cmd === 'edit') {
    if (!v.ops) throw Error('需要 --ops 操作列表.json 或 --ops -');
    const ops = v.ops === '-' ? readFileSync(0) : load(v.ops);
    if (ops.length > 16777216) throw Error('操作文件超过 16 MiB');
    const changes = parse(ops);
    doc = edit(doc, changes);
    activityChanges(p, doc.project, {}, changes);
  }
  if (cmd === 'new' || (cmd === 'import' && !v.into)) {
    if (
      !releases.includes(v.game) &&
      !(v.game && (await assets(profile, 'status')).cached.includes(v.game))
    )
      throw Error('新建工程需要 --game 指定 Java 版本，例如 --game 26.1.2');
    doc.project.gameVersion = v.game;
  } else if (v.game !== undefined) throw Error('导入已有工程时沿用工程版本');
  const imported = cmd === 'import' ? await importData(p, file, v, load) : undefined;
  if (cmd === 'recover') doc = await drafts.read(file);
  let move;
  if (['undo', 'redo', 'restore'].includes(cmd)) {
    const selected = await navigate(source, p, expected, cmd, number(v.steps, 1), v.to);
    activityChanges(p, selected.doc.project);
    doc = selected.doc;
    move = selected.move;
  } else if (cmd !== 'recover') doc.project.revision = uid();
  const text = serialize(doc);
  const warnings = recordingWarnings(doc.project);
  let result;
  if (v['in-place']) {
    if (out !== undefined || !v.revision || !source.toLowerCase().endsWith('.rsn'))
      throw Error('原位修改需要 .rsn 及 --revision，不能同时指定 --out');
    if (!dry) await saveWithHistory(source, text, expected, move);
    result = { dryRun: dry, out: dry ? null : resolve(source) };
  } else {
    if (out !== undefined && !/\.rsn$/i.test(out)) throw Error('请保存为 .rsn');
    result = writeNew(out, text, dry);
  }
  if (result.out) {
    if (!source) activityProject(result.out, cmd);
    try {
      await registerProject(profile, result.out, doc.project.name, {
        openInDesktop: cmd === 'new' || (cmd === 'import' && !v.into),
        source: source && resolve(source), expected, digest: hash(text), session: activitySession(),
      });
    } catch {
      result.warning = '工程已写入，但无法登记到最近工程';
    }
  }
  return {
    ...result,
    project: doc.project.name,
    ...warnings,
    ...writeDiagnostics(doc.project, undefined, warnings),
    revision: doc.project.revision,
    tracks: doc.project.tracks.length,
    ...imported,
    ...(applied && { applied }),
  };
}
