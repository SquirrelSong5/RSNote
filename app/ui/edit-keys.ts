import { visibleTrack } from './roll-tracks.ts';
import { allowWrite } from './roll-pitch.ts';
import { midi, clip, moveClip, spanOf, trackNotes, uid } from '../domain/score.js';
import type { Score, Note } from '../domain/community.ts';
import { state } from './session.js';
import { update, curr } from './history.js';
import { del, pickClips, targets } from './selection.js';
import { groupName } from './groups.js';
import { render } from './workspace.js';
import { tip } from './dom.js';

type Track = Score['tracks'][number];
type Clip = Track['clips'][number];
type Part = { row: number; note: Note } | { row: number; clip: Clip };

// A project-local buffer never reads or writes the operating system clipboard.
const buffers = new WeakMap<object, Part[]>();
function selection(): Part[] {
  return state.selected.length
    ? targets().map(({ n, j }) => ({ row: j, note: structuredClone(n) }))
    : pickClips().map(({ c, j }) => ({ row: j, clip: structuredClone(c) }));
}

function selectAll() {
  state.range = null;
  state.edit = null;
  state.selected = state.writing ? trackNotes(curr()).map((n) => n.id) : [];
  state.sel = state.writing
    ? []
    : state.p.tracks.flatMap((r: Track) =>
        state.folded.has(groupName(r)) ? [] : r.clips.map((c) => c.id),
      );
  render();
}

// Merge notes into existing clips without extending a trimmed edge. In gaps,
// build one new clip per phrase, including chords with different tail lengths.
function insertNotes(row: Track, notes: Note[]) {
  const clips = [...row.clips].sort((a, b) => a.a - b.a);
  const occupied = new Set(trackNotes(row).map((n) => n.t + '_' + midi(n.k,n.i)));
  let index = 0;
  let gap: Clip | undefined;
  for (const n of notes.sort((a, b) => a.t - b.t)) {
    const key = n.t + '_' + midi(n.k,n.i);
    if (occupied.has(key)) return '目标位置已有同音高音符';
    occupied.add(key);
    while (clips[index]?.b <= n.t) {
      index++;
      gap = undefined;
    }
    const next = clips[index];
    const end = n.t + spanOf(n);
    if (next && next.a <= n.t) {
      if (end > next.b) return '音符时长超出片段边界';
      next.ns.push(n);
    } else {
      if (next && end > next.a) return '音符时长超出可用空间';
      if (!gap || n.t - gap.b > 9) {
        gap = clip(n.t, end);
        row.clips.push(gap);
      }
      gap.b = Math.max(gap.b, end);
      gap.ns.push(n);
    }
  }
}

function paste(parts: Part[], duplicate = false) {
  if (!parts?.length) return tip('请先在本工程复制音符或片段');
  const notes = 'note' in parts[0];
  if (!notes && state.writing) return tip('请切换到编排视图粘贴片段');
  const start = Math.min(...parts.map((p) => ('note' in p ? p.note.t : p.clip.a)));
  const end = Math.max(...parts.map((p) => ('note' in p ? p.note.t + spanOf(p.note) : p.clip.b)));
  const dt = (duplicate ? end : Math.round(state.cursor)) - start;
  if (end + dt > 360000) return tip('粘贴位置超出工程范围');
  const oneTrack = parts.every((p) => p.row === parts[0].row);
  const tracks: Track[] = structuredClone(state.p.tracks);
  const ids: string[] = [];
  const pending = new Map<Track, Note[]>();
  const changed = new Set<Track>();
  for (const part of parts) {
    const r = tracks[oneTrack && !duplicate ? state.focus : part.row];
    if (state.writing && r && !visibleTrack(tracks.indexOf(r))) return tip('请先显示目标音轨');
    if (state.writing && 'note' in part && !allowWrite(part.note.k)) return;
    if (!r || state.folded.has(groupName(r))) return tip('目标音轨不存在或已折叠');
    if ('clip' in part) {
      const c = structuredClone(part.clip);
      moveClip(c, dt);
      changed.add(r);
      c.id = uid();
      for (const n of c.ns) n.id = uid();
      r.clips.push(c);
      ids.push(c.id);
    } else {
      const n = structuredClone(part.note);
      n.id = uid();
      n.t += dt;
      if (!pending.has(r)) pending.set(r, []);
      pending.get(r).push(n);
      ids.push(n.id);
    }
  }
  for (const [row, notes] of pending) {
    const error = insertNotes(row, notes);
    if (error) return tip(error);
  }
  for (const row of changed) {
    const ordered = [...row.clips].sort((a, b) => a.a - b.a);
    if (ordered.some((c, i) => i && ordered[i - 1].b > c.a)) return tip('目标位置已有片段');
  }
  update(duplicate ? '向后复制音符' : notes ? '粘贴音符' : '粘贴片段', () => {
    state.p.tracks = tracks;
    state.selected = notes ? ids : [];
    state.sel = notes ? [] : ids;
    state.range = null;
    state.edit = null;
  });
}

function ripple() {
  const items = pickClips().sort((a, b) => a.c.a - b.c.a);
  if (
    state.writing ||
    state.selected.length ||
    !items.length ||
    items.some(({ r, c }, i) => r !== items[0].r || (i && items[i - 1].c.b !== c.a))
  )
    return tip('波纹删除需要在编排中选择同一轨上的连续完整片段');
  const r: Track = items[0].r;
  const a = items[0].c.a,
    b = items.at(-1).c.b;
  if (
    state.folded.has(groupName(r)) ||
    (state.range && (state.range[0] !== a || state.range[1] !== b))
  )
    return tip('请清除时间选区，再选择需要波纹删除的片段');
  const ids = new Set(state.sel);
  update('波纹删除片段', () => {
    r.clips = r.clips.filter((c) => !ids.has(c.id));
    for (const c of r.clips) if (c.a >= b) moveClip(c, a - b);
    state.sel = [];
    state.range = null;
    state.edit = null;
  });
}

export function editKey(e: KeyboardEvent, k: string, mod: boolean) {
  const rippleKey = !mod && e.shiftKey && k === 'delete';
  if (e.altKey && !rippleKey) return false;
  if (
    !rippleKey &&
    !(
      mod &&
      !e.shiftKey &&
      (['a', 'c', 'x', 'v'].includes(k) || (k === 'd' && state.selected.length))
    )
  )
    return false;
  e.preventDefault();
  if (e.repeat || state.drag || e.altKey) return true;
  if (state.trial) tip('请先采用或放弃当前试改');
  else if (rippleKey) ripple();
  else if (k === 'a') selectAll();
  else if (k === 'v') paste(buffers.get(state.p));
  else if (k === 'd') paste(selection(), true);
  else {
    const parts = selection();
    if (!parts.length) tip('请先选择音符或片段');
    else {
      buffers.set(state.p, parts);
      if (k === 'x') del();
      else tip('已复制 ' + parts.length + (state.selected.length ? ' 个音符' : ' 个片段'));
    }
  }
  return true;
}
