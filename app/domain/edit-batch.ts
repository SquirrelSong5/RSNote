import type { Score } from './community.ts';
import { keyFor, midi, uid, voice } from './score.js';
import { editSelection } from './edit-selection.ts';

const scope = 'kind tracks ids start end';
export const batchOperations = {
  'group.add': 'name tracks',
  'group.set': 'group name tracks mute solo',
  'group.move': 'group to',
  'group.copy': 'group name to',
  'group.dissolve': 'group',
  'group.delete': 'group',
  'track.voice': 'track voice keepClicks',
  'selection.copy': scope + ' at to',
  'selection.move': scope + ' at to',
  'selection.delete': scope + ' ripple',
  'selection.split': scope + ' at',
  'selection.set': scope + ' shift transpose voice a tail articulation soundRoute dynamics',
};
export const editUsage = [
  'group.add 以 name 和非空 tracks 建组。其余 group 操作用 group 指定原组名（含默认分组、延音辅助）。',
  'group.set 可用 name 改名、tracks 替换全部成员、布尔 mute/solo 修改全组。group.move 的 to 是移动后首轨序号。group.copy 必须给新 name，省略 to 则追加。group.dissolve 解散保留轨，group.delete 连轨删除。',
  'track.voice 用 voice 同步更改轨默认和所有音符（包括裁剪隐藏音），默认保留 MIDI，keepClicks:true 保留调音次数。',
  'selection 需 kind:notes 或 clips，至少提供 tracks、ids、[start,end) 一种，可交集。音符按可见起音，片段按相交整段选择。tracks 是从 1 起的轨号数组，ids 是对象编号数组。',
  'selection.copy/move 以 at 指定目标起刻，to 指定目标首轨，保留相对间距。省略项保持原值，copy 两者均省略时向后紧接复制。selection.delete 可加 ripple:true 波纹删除同轨连续整片段。selection.split 在 at 拆分选中的跨点片段。selection.set 与 note.set 同字段批量修改所选音符。',
  '改 a 只改音符力度。游戏声音为 auto 时，原版音域里的音用游戏原声，一样响；同时给 dynamics:true（track.set、note.add、note.set、selection.set 都可用）让整条轨分力度，低于满响度的音改由借用方块或头颅发声，工程随之需要资源包。false 或 null 关闭，省略则不变。',
].join(' ');

export type Row = Score['tracks'][number];
export type EditDoc = {
  project: Score & { buildSoundScheme?: string };
  view: { focus?: number; guide?: number };
};
export type Operation = Record<string, unknown> & { op: string };
export type Apply = (doc: EditDoc, op: Operation) => void;

export function indexes(ids: unknown, count: number) {
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    new Set(ids).size !== ids.length ||
    !ids.every((n) => Number.isInteger(n) && n >= 1 && n <= count)
  )
    throw Error('tracks 需要非空、不重复的有效轨号数组，从 1 开始');
  return new Set<number>(ids.map((n) => n - 1));
}
function changeVoice(project: EditDoc['project'], row: Row, i: number, keep: unknown) {
  if (i === undefined || (keep !== undefined && typeof keep !== 'boolean'))
    throw Error('请指定 voice，keepClicks 须为布尔值');
  const vanilla = (project.buildSoundScheme ?? project.buildRange) === 'vanilla';
  for (const c of row.clips) {
    const keys = new Map<string, number>();
    for (const n of c.ns) {
      const old = midi(n.k, n.i);
      const key = keep ? midi(n.k, i) : old;
      if (key < 0 || key > 127) throw Error('保留调音次数会超出 MIDI 0–127');
      const slot = n.t + '_' + key;
      if (keys.has(slot) && keys.get(slot) !== old) throw Error('换音色后同轨同刻音高冲突');
      keys.set(slot, old);
      n.k = keyFor(key, i);
      if (!keep && vanilla && (n.k < 0 || n.k > 24))
        throw Error('有音超出目标原版音域，请换音色或启用 keepClicks');
      n.i = i;
    }
  }
  if (row.name === voice[row.i]) row.name = voice[i];
  row.i = i;
}

function editGroup({ project, view }: EditDoc, o: Operation) {
  const rows = project.tracks;
  const implicit = !rows.some((r) => r.group || r.aux);
  const label = (r: Row) => r.group || (r.aux ? '延音辅助' : implicit ? '默认分组' : '');
  const add = o.op === 'group.add';
  const members = add ? [] : rows.filter((r) => label(r) === o.group);
  if (!add && (!o.group || !members.length)) throw Error('找不到指定分组');
  let name: string;
  if (add || o.op === 'group.copy' || o.name !== undefined) {
    if (typeof o.name !== 'string' || !o.name.trim() || o.name.trim().length > 40)
      throw Error('分组名称应为 1 到 40 个字符');
    name = o.name.trim();
    if (!(o.op === 'group.set' && name === o.group) && rows.some((r) => label(r) === name))
      throw Error('分组名称已存在');
  }
  function assign(row: Row, next?: string) {
    delete row.aux;
    if (next) row.group = next;
    else delete row.group;
  }
  if (add || o.op === 'group.set') {
    if (!add && Object.keys(o).length === 2) throw Error('缺少分组修改内容');
    const selected = add || o.tracks !== undefined ? indexes(o.tracks, rows.length) : undefined;
    const target = selected ? rows.filter((_, i) => selected.has(i)) : members;
    if (selected) for (const row of members) if (!target.includes(row)) assign(row);
    for (const row of target) {
      if (name || selected) assign(row, name ?? (o.group as string));
      for (const key of ['mute', 'solo'] as const) {
        if (o[key] === undefined) continue;
        if (typeof o[key] !== 'boolean') throw Error(key + ' 须为布尔值');
        row[key] = o[key];
      }
    }
    return;
  }
  if (o.op === 'group.dissolve') {
    for (const row of members) assign(row);
    return;
  }
  const copy = o.op === 'group.copy';
  const rest = copy ? [...rows] : rows.filter((r) => !members.includes(r));
  if (!rest.length && o.op === 'group.delete') throw Error('至少保留一条音轨');
  if (o.op !== 'group.delete') {
    const to = copy && o.to === undefined ? rest.length + 1 : o.to;
    if (typeof to !== 'number' || !Number.isInteger(to) || to < 1 || to > rest.length + 1)
      throw Error('目标首轨序号无效');
    if (copy) {
      if (rest.length + members.length > 256) throw Error('最多 256 条音轨');
      if (implicit) for (const row of rows) assign(row, '默认分组');
    }
    const inserted = copy ? structuredClone(members) : members;
    if (copy)
      for (const row of inserted) {
        assign(row, name);
        for (const c of row.clips) {
          c.id = uid();
          for (const n of c.ns) n.id = uid();
        }
      }
    rest.splice(to - 1, 0, ...inserted);
  }
  for (const key of ['focus', 'guide'] as const) {
    const next = rest.indexOf(rows[view[key]]);
    if (next === -1) delete view[key];
    else view[key] = next;
  }
  project.tracks = rest;
}
export function editBatch(doc: EditDoc, o: Operation, row: Row, i: number, apply: Apply) {
  if (o.op === 'track.voice') return changeVoice(doc.project, row, i, o.keepClicks);
  if (o.op.startsWith('group.')) return editGroup(doc, o);
  return editSelection(
    doc,
    o,
    apply,
    o.tracks === undefined ? undefined : indexes(o.tracks, doc.project.tracks.length),
  );
}
