import { batchOperations, editBatch } from './edit-batch.ts';
export { editUsage } from './edit-batch.ts';
import { voices } from './catalog.js';
import {
  midi, keyFor,
  track,
  clip,
  note,
  vis,
  modify,
  splitGesture,
  moveClip,
  uid,
  commitTail,
  roomFor,
  validTail,
  spanOf,
} from './score.js';
import { validate } from './validate.js';
import { setSoundRoute, setSoundScheme } from './sound-scheme.ts';

export const operations = {
  ...batchOperations,
  project: 'name bpm meter origin shift gameVersion buildSoundScheme',
  view: 'range loop guide focus cursor writing beat pro z scroll',
  'track.add': 'name voice soundRoute',
  'track.set': 'track name voice mute solo aux group soundRoute dynamics',
  'track.copy': 'track name',
  'track.move': 'track to',
  'track.delete': 'track',
  'clip.add': 'track start end',
  'clip.split': 'track clip at',
  'clip.trim': 'track clip start end',
  'clip.move': 'track clip shift to',
  'clip.copy': 'track clip shift to',
  'clip.delete': 'track clip',
  'note.add': 'track t k midi voice a tail articulation soundRoute dynamics',
  'note.set': 'track ids start end shift transpose voice a tail articulation soundRoute dynamics',
  'note.copy': 'track ids start end shift transpose to',
  'note.delete': 'track ids start end',
  'mark.add': 't name',
  'mark.set': 'index t name',
  'mark.delete': 'index',
  'lyrics.set': 'lyrics',
  'reference.clear': '',
};
export function voiceId(id) {
  const i = voices.findIndex((v) => v.id === id);
  if (i < 0) throw Error('未知音色，请运行 rsnote voices');
  return i;
}
function requireValue(ok, msg = '字段或范围无效') {
  if (!ok) throw Error(msg);
}
function at(list, index) {
  requireValue(
    Number.isInteger(index) && index >= 1 && index <= list.length,
    '序号从 1 开始，目标不存在',
  );
  return list[index - 1];
}
function assign(dest, o, keys) {
  for (const k of keys.split(' ')) if (Object.hasOwn(o, k)) dest[k] = o[k];
}
// Belongs to the track. note.add and note.set take it too, so one operation
// can change a velocity and make it heard, like a drag in the velocity lane.
function setDynamics(tr, value) {
  requireValue(value === null || typeof value === 'boolean', 'dynamics 须为布尔值或 null');
  if (value) tr.dynamics = true;
  else delete tr.dynamics;
}
function append(tr, n) {
  requireValue(Number.isInteger(n.t) && Number.isInteger(n.k) && validTail(n.tail));
  let c = tr.clips.find((c) => vis(c, n));
  if (!c) {
    c = tr.clips.find((c) => c.b === n.t && !c.ns.some((m) => m.t === n.t));
    if (c) c.b++;
    else {
      c = clip(n.t, n.t + spanOf(n));
      tr.clips.push(c);
    }
  }
  requireValue(!c.ns.some((m) => m.t === n.t && midi(m.k,m.i) === midi(n.k,n.i)), '同轨同刻同音高已占用');
  c.ns.push(n);
  if (n.tail) duration(tr, c, n, n.tail);
}
function duration(tr, c, n, tail) {
  requireValue(tail === null || validTail(tail), '时长模式无效');
  requireValue(!tail || tail.ticks <= roomFor(tr, c, n, tail.kind === 'recording'), '时长超出片段可用空间');
  commitTail(c, n, tail);
}
function mutate({ project: p, view }, o) {
  const op = o?.op;
  requireValue(typeof op === 'string' && Object.hasOwn(operations, op), '未知操作');
  const keys = operations[op].split(' ');
  for (const k of Object.keys(o)) requireValue(k === 'op' || keys.includes(k), '未知字段 ' + k);
  const tr = keys.includes('track') ? at(p.tracks, o.track) : null;
  const i = o.voice === undefined ? undefined : voiceId(o.voice);
  const copy = op.endsWith('.copy');
  const shift = o.shift ?? 0,
    dk = o.transpose ?? 0;
  requireValue(Number.isInteger(shift) && Number.isInteger(dk));
  if (Object.hasOwn(batchOperations, op)) return editBatch({ project: p, view }, o, tr, i, mutate);
  if (op === 'project') {
    assign(p, o, 'name bpm meter origin shift gameVersion');
    if (Object.hasOwn(o, 'buildSoundScheme')) setSoundScheme(p, o.buildSoundScheme);
    return;
  }
  if (op === 'view') {
    for (let [k, v] of Object.entries(o)) {
      if (k === 'op') continue;
      if (v === null) {
        delete view[k];
        continue;
      }
      if (['focus', 'guide'].includes(k)) {
        at(p.tracks, v);
        v--;
      }
      view[k] = v;
    }
    return;
  }
  if (op === 'lyrics.set') {
    p.lyrics = o.lyrics;
    return;
  }
  if (op === 'reference.clear') {
    p.ref = null;
    p.shift = 0;
    return;
  }
  if (op === 'mark.add') {
    p.marks.push({ t: o.t, name: o.name });
    return;
  }
  if (op === 'mark.set') return assign(at(p.marks, o.index), o, 'name t');
  if (op === 'mark.delete') {
    at(p.marks, o.index);
    p.marks.splice(o.index - 1, 1);
    return;
  }
  if (op === 'track.add') {
    const added = track(o.name ?? '新轨道', i ?? 0);
    if (Object.hasOwn(o, 'soundRoute')) setSoundRoute(added, o.soundRoute);
    p.tracks.push(added);
    return;
  }
  if (op === 'track.set') {
    assign(tr, o, 'name mute solo aux');
    if (Object.hasOwn(o, 'soundRoute')) setSoundRoute(tr, o.soundRoute);
    if (Object.hasOwn(o, 'dynamics')) setDynamics(tr, o.dynamics);
    if (o.group !== undefined) {
      delete tr.aux;
      if (o.group === null) delete tr.group;
      else tr.group = o.group;
    }
    if (i !== undefined) tr.i = i;
    return;
  }
  if (op === 'track.copy') {
    const dupe = structuredClone(tr);
    dupe.name = o.name ?? tr.name + ' 副本';
    for (const c of dupe.clips) {
      c.id = uid();
      for (const n of c.ns) n.id = uid();
    }
    p.tracks.push(dupe);
    return;
  }
  if (op === 'track.move' || op === 'track.delete') {
    const focus = p.tracks[view.focus],
      guide = p.tracks[view.guide];
    if (op === 'track.move') at(p.tracks, o.to);
    p.tracks.splice(o.track - 1, 1);
    if (op === 'track.move') p.tracks.splice(o.to - 1, 0, tr);
    for (const [k, r] of [
      ['focus', focus],
      ['guide', guide],
    ]) {
      if (p.tracks.includes(r)) view[k] = p.tracks.indexOf(r);
      else delete view[k];
    }
    return;
  }
  if (op === 'clip.add') {
    tr.clips.push(clip(o.start, o.end));
    return;
  }
  if (op.startsWith('clip.')) {
    let c =
      typeof o.clip === 'string' ? tr.clips.find((c) => c.id === o.clip) : at(tr.clips, o.clip);
    requireValue(c, '找不到片段');
    if (op === 'clip.split') {
      requireValue(Number.isInteger(o.at) && c.a < o.at && o.at < c.b);
      tr.clips.push(splitGesture(c, o.at, p.samples, p.buildSoundScheme, tr.soundRoute));
      return;
    }
    if (op === 'clip.trim') {
      c.a = o.start ?? c.a;
      c.b = o.end ?? c.b;
      delete c.originalEnd;
      return;
    }
    if (copy) {
      c = structuredClone(c);
      c.id = uid();
      for (const n of c.ns) n.id = uid();
    } else tr.clips.splice(tr.clips.indexOf(c), 1);
    if (op === 'clip.delete') return;
    moveClip(c, shift);
    at(p.tracks, o.to ?? o.track).clips.push(c);
    return;
  }
  if (op === 'note.add') {
    requireValue((o.midi===undefined)!==(o.k===undefined),'请指定 k 或 midi 其中一项');
    requireValue(o.midi===undefined||Number.isInteger(o.midi)&&o.midi>=0&&o.midi<=127,'MIDI 音高须在 0–127');
    const n = note(o.t, i ?? tr.i, o.k ?? keyFor(o.midi,i??tr.i), o.a);
    if (o.tail !== undefined && o.tail !== null) n.tail = o.tail;
    if (o.articulation !== undefined && o.articulation !== null) n.articulation = o.articulation;
    if (Object.hasOwn(o, 'soundRoute')) setSoundRoute(n, o.soundRoute);
    append(tr, n);
    if (Object.hasOwn(o, 'dynamics')) setDynamics(tr, o.dynamics);
    return;
  }
  requireValue(
    o.ids !== undefined || (o.start !== undefined && o.end !== undefined),
    '请指定 ids 或 start 和 end',
  );
  if (o.start !== undefined || o.end !== undefined)
    requireValue(
      Number.isInteger(o.start) && Number.isInteger(o.end) && o.start >= 0 && o.end > o.start,
    );
  requireValue(o.ids === undefined || Array.isArray(o.ids));
  const ids = new Set(o.ids),
    pairs = [];
  for (const c of tr.clips)
    for (const n of c.ns)
      if (
        vis(c, n) &&
        (!o.ids || ids.has(n.id)) &&
        (o.start === undefined || (n.t >= o.start && n.t < o.end))
      )
        pairs.push([c, n]);
  requireValue(pairs.length && (!o.ids || pairs.length === o.ids.length), '未匹配到指定的全部音符');
  const selected = new Set(pairs.map(([, n]) => n.id));
  if (op === 'note.delete') {
    for (const c of tr.clips) c.ns = c.ns.filter((n) => !selected.has(n.id));
    return;
  }
  if (copy) {
    for (const [, n] of pairs)
      append(at(p.tracks, o.to ?? o.track), {
        ...structuredClone(n),
        id: uid(),
        t: n.t + shift,
        k: n.k + dk,
      });
    return;
  }
  requireValue(modify(p, [...selected], shift, dk, i ?? null), '音符越界或发生冲突');
  if (Object.hasOwn(o, 'dynamics')) setDynamics(tr, o.dynamics);
  for (const [c, n] of pairs) {
    if (o.a !== undefined) n.a = o.a;
    if (o.tail !== undefined) duration(tr, c, n, o.tail);
    if (o.articulation === null) delete n.articulation;
    else if (o.articulation !== undefined) n.articulation = o.articulation;
    if (Object.hasOwn(o, 'soundRoute')) setSoundRoute(n, o.soundRoute);
  }
}
// Operate only on a private snapshot. No changes are written on partial failure.
export function edit(doc, ops) {
  requireValue(
    Array.isArray(ops) && ops.length > 0 && ops.length <= 60000,
    '操作列表应有 1 到 60000 项',
  );
  const result = structuredClone(doc);
  for (const [j, o] of ops.entries()) {
    try {
      mutate(result, o);
      if (o.op === 'view') {
        const clean = validate(result).view;
        requireValue(
          Object.keys(result.view).every(
            (k) => JSON.stringify(result.view[k]) === JSON.stringify(clean[k]),
          ),
          '视图无效',
        );
      }
    } catch (e) {
      throw Error('操作 ' + (j + 1) + ' · ' + e.message);
    }
  }
  return validate(result);
}
