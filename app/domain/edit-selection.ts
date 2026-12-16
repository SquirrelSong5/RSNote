import type { Apply, EditDoc, Operation, Row } from './edit-batch.ts';
import { clip, midi, moveClip, spanOf, trackNotes, uid, vis } from './score.js';

type Clip = Row['clips'][number];
type Note = Clip['ns'][number];
type Item = { row: number; part: Clip | Note };
const tick = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 360000;
const startOf = (p: Clip | Note) => ('ns' in p ? p.a : p.t);
const endOf = (p: Clip | Note) => ('ns' in p ? p.b : p.t + spanOf(p));

// Match the editor's local paste rules. Never expand a trimmed boundary and
// accidentally reveal notes. In gaps, keep a phrase together across short rests.
function pasteNotes(row: Row, notes: Note[]) {
  const occupied = new Set(trackNotes(row).map((n) => n.t + '_' + midi(n.k, n.i)));
  const ordered = [...row.clips].sort((a, b) => a.a - b.a);
  let j = 0,
    gap: Clip;
  for (const n of notes.sort((a, b) => a.t - b.t)) {
    const key = n.t + '_' + midi(n.k, n.i);
    if (occupied.has(key)) throw Error('目标位置已有同音高音符');
    occupied.add(key);
    while (ordered[j]?.b <= n.t) {
      j++;
      gap = undefined;
    }
    const next = ordered[j],
      end = endOf(n);
    if (next && n.t >= next.a) {
      if (end > next.b) throw Error('音符时长超出片段边界');
      next.ns.push(n);
    } else {
      if (next && end > next.a) throw Error('音符时长超出可用空间');
      if (!gap || n.t - gap.b > 9) {
        gap = clip(n.t, end);
        row.clips.push(gap);
      }
      gap.b = Math.max(gap.b, end);
      gap.ns.push(n);
    }
  }
}

function select(rows: Row[], o: Operation, tracks: Set<number>) {
  if (o.kind !== 'notes' && o.kind !== 'clips') throw Error('kind 须为 notes 或 clips');
  if (!tracks && o.start === undefined && o.ids === undefined)
    throw Error('请指定 tracks、ids 或 start 和 end');
  const a = o.start,
    b = o.end;
  if ((a !== undefined || b !== undefined) && (!tick(a) || !tick(b) || a >= b))
    throw Error('选择范围无效');
  const ids = o.ids === undefined ? undefined : Array.isArray(o.ids) ? new Set(o.ids) : null;
  if (o.ids !== undefined && (!ids?.size || !Array.isArray(o.ids) || ids.size !== o.ids.length))
    throw Error('ids 应为非空且不重复的编号数组');
  const items: Item[] = [];
  rows.forEach((r, row) => {
    if (tracks && !tracks.has(row)) return;
    for (const c of r.clips) {
      if (tick(a) && tick(b) && (c.a >= b || c.b <= a)) continue;
      if (o.kind === 'clips') {
        if (!ids || ids.has(c.id)) items.push({ row, part: c });
      } else
        for (const n of c.ns) {
          if (!vis(c, n) || (ids && !ids.has(n.id))) continue;
          if (tick(a) && tick(b) && (n.t < a || n.t >= b)) continue;
          items.push({ row, part: n });
        }
    }
  });
  if (!items.length || (ids && ids.size !== items.length))
    throw Error('未匹配到指定的全部选区对象');
  return items;
}

export function editSelection(doc: EditDoc, o: Operation, apply: Apply, tracks?: Set<number>) {
  const rows = doc.project.tracks;
  const items = select(rows, o, tracks);
  if (o.op === 'selection.set') {
    if (o.kind !== 'notes') throw Error('selection.set 仅支持音符');
    if (o.shift === null || o.transpose === null) throw Error('shift 与 transpose 必须为整数');
    const changes = Object.fromEntries(
      Object.entries(o).filter(
        ([k]) => !['op', 'kind', 'tracks', 'ids', 'start', 'end'].includes(k),
      ),
    );
    if (!Object.keys(changes).length) throw Error('请指定音符修改内容');
    const byRow = new Map<number, string[]>();
    for (const { row, part } of items) {
      if (!byRow.has(row)) byRow.set(row, []);
      byRow.get(row).push(part.id);
    }
    for (const [row, ids] of byRow) apply(doc, { op: 'note.set', track: row + 1, ids, ...changes });
    return;
  }
  if (o.op === 'selection.split') {
    const at = o.at;
    if (o.kind !== 'clips' || !tick(at)) throw Error('请指定片段与拆分位置 at');
    const crossing = items.filter(({ part }) => startOf(part) < at && endOf(part) > at);
    if (!crossing.length) throw Error('拆分位置不在选中片段内');
    for (const { part, row } of crossing)
      apply(doc, { op: 'clip.split', track: row + 1, clip: part.id, at });
    return;
  }
  const copy = o.op === 'selection.copy';
  const ids = new Set(items.map((i) => i.part.id));
  if (!copy)
    for (const row of rows) {
      if (o.kind === 'clips') row.clips = row.clips.filter((c) => !ids.has(c.id));
      else
        row.clips = row.clips.filter((c) => {
          if (!c.ns.length) return true;
          c.ns = c.ns.filter((n) => !ids.has(n.id));
          return c.ns.length > 0;
        });
    }
  const first = items[0].row;
  let start = Infinity,
    end = 0;
  for (const { part } of items) {
    start = Math.min(start, startOf(part));
    end = Math.max(end, endOf(part));
  }
  if (o.op === 'selection.delete') {
    if (o.ripple !== undefined && typeof o.ripple !== 'boolean') throw Error('ripple 必须为布尔值');
    if (o.ripple) {
      items.sort((a, b) => startOf(a.part) - startOf(b.part));
      if (
        o.kind !== 'clips' ||
        items.some(
          ({ row, part }, i) => row !== first || (i && endOf(items[i - 1].part) !== startOf(part)),
        ) ||
        (o.start !== undefined && (o.start !== start || o.end !== end))
      )
        throw Error('波纹删除需要同轨连续完整片段');
      for (const c of rows[first].clips) if (c.a >= end) moveClip(c, start - end);
    }
    return;
  }
  if (!copy && o.at === undefined && o.to === undefined) throw Error('请指定目标 at 或 to');
  if (o.to !== undefined && (!tick(o.to) || o.to < 1 || o.to > rows.length))
    throw Error('目标轨无效');
  const offset = tick(o.to) ? o.to - 1 - first : 0;
  const at = o.at === undefined ? (o.to === undefined ? end : start) : o.at;
  if (!tick(at) || at + end - start > 360000) throw Error('目标时间越界');
  const dt = at - start;
  const pending = new Map<Row, Note[]>();
  const destinations = new Set<Row>();
  for (const { row, part } of items) {
    const target = rows[row + offset];
    if (!target) throw Error('目标轨不存在');
    const obj = copy ? structuredClone(part) : part;
    if (copy) obj.id = uid();
    if ('ns' in obj) {
      if (copy) for (const n of obj.ns) n.id = uid();
      moveClip(obj, dt);
      target.clips.push(obj);
      destinations.add(target);
    } else {
      obj.t += dt;
      if (!pending.has(target)) pending.set(target, []);
      pending.get(target).push(obj);
    }
  }
  for (const [row, notes] of pending) pasteNotes(row, notes);
  for (const row of destinations) {
    const ordered = [...row.clips].sort((a, b) => a.a - b.a);
    if (ordered.some((c, i) => i && ordered[i - 1].b > c.a)) throw Error('目标位置已有片段');
  }
}
