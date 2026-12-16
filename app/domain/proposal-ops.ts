// Multi-track, time-scoped proposals built from edit operations.
// A proposal never touches the open document: every preview, partial
// acceptance and final apply runs edit() on a private copy and is checked
// against the original so unrelated tracks and unknown fields stay intact.
import { edit } from './edit.js';
import { checkProposal } from './proposal.js';
import { midi, spanOf, vis } from './score.js';
import { voices } from './catalog.js';

export const proposalFormat = 'RSNote-proposal-2';
export const proposalOps = ['note.set', 'note.add', 'note.copy', 'note.delete'];
const limit = 360000;

type Note = { id: string; t: number; k: number; i: number; a: number; tail?: unknown; articulation?: unknown };
type Clip = { id: string; a: number; b: number; ns: Note[] };
type Track = { clips: Clip[] } & Record<string, unknown>;
type Project = { revision: string; tracks: Track[] } & Record<string, unknown>;
type Doc = { format?: string; project: Project; view?: Record<string, unknown> } & Record<string, unknown>;
type Op = { op: string; track?: number; to?: number; ids?: string[]; start?: number; end?: number; t?: number } & Record<string, unknown>;
export type Region = { window: [number, number]; before: string; after: string };
export type Proposal = {
  format: string;
  region?: Region;
  merge?: boolean;
  revision: string;
  base?: string;
  range: [number, number];
  tracks: number[];
  ops: Op[];
  label?: string;
} & Record<string, unknown>;
export type Choice = { only?: number[]; start?: number; end?: number; tracks?: number[] };
export type Change = { kind: 'set' | 'add' | 'delete'; track: number; id: string; from?: number; to?: number };

const fail = (msg: string): never => {
  throw Error(msg);
};
const need = (ok: unknown, msg: string) => {
  if (!ok) fail(msg);
};
const tick = (n: unknown, min = 0, max = limit) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;

// FNV-1a over the scoped tracks. Revision guards saved files; the fingerprint
// also catches unsaved edits in the editor, where revision stays unchanged.
export function fingerprint(p: Project, tracks: number[]) {
  return hashText(JSON.stringify(tracks.map((r) => p.tracks[r - 1] ?? null)));
}
function hashText(text: string) {
  let h1 = 0x811c9dc5,
    h2 = 0x01000193 ^ text.length;
  for (let j = 0; j < text.length; j++) {
    const c = text.charCodeAt(j);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

// Key-sorted JSON so the same content always hashes the same.
const canon = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canon)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])]))
      : v;
const inside = (t: number, w: [number, number]) => t >= w[0] && t < w[1];
// The protected region of a merge: every clip boundary on the scoped tracks,
// every note (visible or hidden) starting inside the window, and the first
// visible note after it in each clip, since tails measure their room against
// it. Edits outside this region cannot change what the operations do.
function region(p: Project, tracks: number[], w: [number, number], ids: boolean) {
  const strip = (n: Note) => {
    if (ids) return canon(n);
    const { id, ...rest } = n;
    void id;
    return canon(rest);
  };
  const order = (a: unknown, b: unknown) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1);
  return hashText(
    JSON.stringify(
      tracks.map((r) =>
        [...(p.tracks[r - 1]?.clips ?? [])]
          .sort((a, b) => a.a - b.a || a.b - b.b)
          .map((c) => {
            const next = c.ns.filter((n) => n.t >= w[1] && vis(c, n)).sort((a, b) => a.t - b.t)[0];
            return {
              ...(ids ? { id: c.id } : {}),
              a: c.a,
              b: c.b,
              originalEnd: (c as { originalEnd?: number }).originalEnd ?? null,
              ns: c.ns.filter((n) => inside(n.t, w)).map(strip).sort(order),
              next: next ? strip(next) : null,
            };
          }),
      ),
    ),
  );
}
// Outside the window nothing on the scoped tracks may differ between the
// current document and the merged result.
function guardOutside(before: Project, after: Project, tracks: number[], w: [number, number]) {
  const msg = '合并会改动保护区间 ' + w[0] + '–' + w[1] + ' 刻以外的内容，已拒绝，请从当前工程重新生成建议';
  for (const r of tracks) {
    const outside = (p: Project) => {
      const m = new Map<string, string>();
      for (const c of p.tracks[r - 1].clips) {
        if (!(c.a < w[1] && c.b > w[0])) m.set('clip:' + c.id, JSON.stringify(canon(c)));
        for (const n of c.ns) if (!inside(n.t, w)) m.set(n.id, JSON.stringify(canon(n)));
      }
      return m;
    };
    const a = outside(before),
      b = outside(after);
    need(a.size === b.size && [...a].every(([k, v]) => b.get(k) === v), msg);
  }
  for (const c of diffNotes(before, after))
    for (const n of [c.n, c.m]) if (n) need(inside(n.t, w) && n.t + spanOf(n) <= w[1], msg);
}

function notesOf(p: Project) {
  const out = new Map<string, { n: Note; r: number; c: Clip }>();
  p.tracks.forEach((tr, j) => {
    for (const c of tr.clips) for (const n of c.ns) if (vis(c, n)) out.set(n.id, { n, r: j + 1, c });
  });
  return out;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const noteKeys = (n: Note) => {
  const { id, t, ...rest } = n;
  return rest;
};

// Per-note difference between two documents, keyed by stable note IDs.
export function diffNotes(before: Project, after: Project) {
  const a = notesOf(before),
    b = notesOf(after),
    changes: (Change & { n?: Note; m?: Note })[] = [];
  for (const [id, x] of a) {
    const y = b.get(id);
    if (!y) changes.push({ kind: 'delete', track: x.r, id, from: x.n.t, n: x.n });
    else if (y.r !== x.r || y.n.t !== x.n.t || !same(noteKeys(x.n), noteKeys(y.n)))
      changes.push({ kind: 'set', track: x.r, id, from: x.n.t, to: y.n.t, n: x.n, m: y.n });
  }
  for (const [id, y] of b)
    if (!a.has(id)) changes.push({ kind: 'add', track: y.r, id, to: y.n.t, m: y.n });
  return changes;
}

// Before and after are auditioned over one shared window so both sides start
// at the same tick and run for the same length.
export function auditionWindow(before: Project, after: Project, range?: [number, number]) {
  let lo = Infinity,
    hi = -Infinity;
  for (const c of diffNotes(before, after)) {
    for (const n of [c.n, c.m]) {
      if (!n) continue;
      lo = Math.min(lo, n.t);
      hi = Math.max(hi, n.t + spanOf(n));
    }
  }
  if (range && range[1] < limit) {
    lo = Math.min(lo, range[0]);
    hi = Math.max(hi, range[1]);
  }
  if (!Number.isFinite(lo)) return range ? [range[0], Math.min(range[1], limit)] : [0, 1];
  return [Math.max(0, lo), Math.min(limit, Math.max(hi, lo + 1))] as [number, number];
}

function checkOp(o: Op, j: number, p: Project, scope: Set<number>, range: [number, number], at: Map<string, { n: Note; r: number }>) {
  const where = '操作 ' + (j + 1) + ' · ';
  need(o && typeof o === 'object' && !Array.isArray(o), where + '应为对象');
  need(proposalOps.includes(o.op), where + '试改仅支持 ' + proposalOps.join('、'));
  need(Number.isInteger(o.track) && scope.has(o.track as number), where + '轨道不在试改范围内');
  if (o.to !== undefined) need(Number.isInteger(o.to) && scope.has(o.to), where + '目标轨道不在试改范围内');
  if (o.start !== undefined || o.end !== undefined)
    need(
      tick(o.start) && tick(o.end) && (o.start as number) >= range[0] && (o.end as number) <= range[1],
      where + '起止超出试改时间段',
    );
  if (o.op === 'note.add') need(tick(o.t) && (o.t as number) >= range[0] && (o.t as number) < range[1], where + '新音符不在试改时间段');
  if (o.ids !== undefined) {
    need(Array.isArray(o.ids) && o.ids.length > 0 && o.ids.length <= 60000, where + 'ids 无效');
    for (const id of o.ids) {
      const x = at.get(id);
      need(x && x.r === o.track && x.n.t >= range[0] && x.n.t < range[1], where + '音符不在指定轨道或时间段');
    }
  }
  void p;
}

// Accepts version 1 (single track shift or voice) and version 2 files and
// returns one normalized shape. Unknown top-level fields are ignored.
export function readProposal(a: unknown, p: Project): Proposal {
  const x = a as Record<string, unknown>;
  need(x && typeof x === 'object', '建议数据无效');
  if (x.format === 'RSNote-proposal-1') {
    const { ns } = checkProposal(x, p);
    const ts = ns.map((n: Note) => n.t);
    return {
      format: proposalFormat,
      revision: x.revision as string,
      range: [Math.min(...ts), Math.max(...ts) + 1],
      tracks: [(x.track as number) + 1],
      ops: [
        {
          op: 'note.set',
          track: (x.track as number) + 1,
          ids: x.ids as string[],
          ...(x.shift ? { shift: x.shift } : {}),
          ...(x.voice != null ? { voice: x.voice } : {}),
        },
      ],
      legacy: true,
    };
  }
  need(x.format === proposalFormat, '不是 RSNote 修改建议');
  need(typeof x.revision === 'string', '建议缺少 revision');
  const range = x.range as [number, number];
  need(Array.isArray(range) && range.length === 2 && tick(range[0]) && tick(range[1], range[0] + 1), '试改时间段无效');
  const tracks = x.tracks as number[];
  need(
    Array.isArray(tracks) &&
      tracks.length > 0 &&
      new Set(tracks).size === tracks.length &&
      tracks.every((r) => Number.isInteger(r) && r >= 1 && r <= p.tracks.length),
    '试改轨道无效',
  );
  need(Array.isArray(x.ops) && x.ops.length > 0 && x.ops.length <= 60000, '操作列表应有 1 到 60000 项');
  // With a fingerprint, the scoped tracks decide: edits elsewhere, saves and
  // an undo back to the same content keep the proposal valid. Without one,
  // the saved revision must match exactly.
  // If the scoped tracks changed elsewhere, a region fingerprint lets the
  // proposal merge: the window must be untouched and applyProposal then
  // proves the result. Anything less is refused.
  let merge = false;
  if (x.base !== undefined) {
    need(typeof x.base === 'string', '建议指纹无效');
    if (x.base !== fingerprint(p, tracks)) {
      const g = x.region as Region | undefined;
      const w = g?.window;
      need(
        g && Array.isArray(w) && w.length === 2 && tick(w[0]) && tick(w[1], w[0] + 1) && w[0] <= range[0] && w[1] >= range[1],
        '目标轨道已变化，这份建议没有可合并的保护区间，请从当前工程重新生成建议',
      );
      need(
        region(p, tracks, (g as Region).window, true) === (g as Region).before,
        '目标轨道在保护区间 ' + w![0] + '–' + w![1] + ' 刻内已变化（含该区间内的音、任何片段边界及区间后的第一个音），请从当前工程重新生成建议',
      );
      merge = true;
    }
  } else need(x.revision === p.revision, '工程版本不一致，请从当前工程重新生成建议');
  if (x.label !== undefined) need(typeof x.label === 'string' && x.label.length <= 200, '说明过长');
  const scope = new Set(tracks),
    at = notesOf(p);
  (x.ops as Op[]).forEach((o, j) => checkOp(o, j, p, scope, range, at));
  return { ...(x as Proposal), merge };
}

function guard(before: Doc, after: Doc, a: Proposal) {
  const scope = new Set(a.tracks);
  const { tracks: t0, revision: r0, ...rest0 } = before.project;
  const { tracks: t1, revision: r1, ...rest1 } = after.project;
  void r0;
  void r1;
  need(t0.length === t1.length && same(rest0, rest1), '试改改动了工程设置，已拒绝');
  t0.forEach((tr, j) => need(scope.has(j + 1) || same(tr, t1[j]), '试改改动了范围外的轨道 ' + (j + 1) + '，已拒绝'));
  for (const c of diffNotes(before.project, after.project)) {
    need(scope.has(c.track), '试改改动了范围外的轨道，已拒绝');
    if (c.kind !== 'add') need((c.from as number) >= a.range[0] && (c.from as number) < a.range[1], '试改改动了时间段外的音符，已拒绝');
  }
}

const docOf = (d: Doc) => ({ format: d.format ?? 'RSNote-prototype-1', project: d.project, view: d.view ?? {} });

// Rewrite a note-level difference as edit operations: deletes, grouped moves,
// then additions. Grouping by identical move keeps chords moving together.
function changesToOps(changes: (Change & { n?: Note; m?: Note })[]) {
  const ops: Op[] = [],
    moves = new Map<string, Op>(),
    detail: Op[] = [];
  const del = new Map<number, string[]>();
  for (const c of changes) {
    if (c.kind === 'delete') del.set(c.track, [...(del.get(c.track) ?? []), c.id]);
    if (c.kind === 'set') {
      const n = c.n as Note,
        m = c.m as Note,
        shift = m.t - n.t,
        transpose = midi(m.k, m.i) - midi(n.k, n.i),
        voice = m.i !== n.i ? voices[m.i].id : undefined;
      const key = [c.track, shift, transpose, voice ?? ''].join('|');
      if (shift || transpose || voice !== undefined) {
        const o = moves.get(key) ?? { op: 'note.set', track: c.track, ids: [] as string[], ...(shift ? { shift } : {}), ...(transpose ? { transpose } : {}), ...(voice ? { voice } : {}) };
        (o.ids as string[]).push(c.id);
        moves.set(key, o);
      }
      const extra: Op = { op: 'note.set', track: c.track, ids: [c.id] };
      if (m.a !== n.a) extra.a = m.a;
      if (!same(m.tail, n.tail)) extra.tail = m.tail ?? null;
      if (!same(m.articulation, n.articulation)) extra.articulation = m.articulation ?? null;
      if (Object.keys(extra).length > 3) detail.push(extra);
    }
  }
  for (const [track, ids] of del) ops.push({ op: 'note.delete', track, ids });
  ops.push(...moves.values(), ...detail);
  for (const c of changes)
    if (c.kind === 'add') {
      const m = c.m as Note;
      ops.push({
        op: 'note.add',
        track: c.track,
        t: m.t,
        midi: midi(m.k, m.i),
        voice: voices[m.i].id,
        a: m.a,
        ...(m.tail ? { tail: m.tail } : {}),
        ...(m.articulation !== undefined ? { articulation: m.articulation } : {}),
      });
    }
  return ops;
}

// Applies the proposal, or the chosen part of it, to a private copy.
// Choice.only picks operations by 1-based index. Choice.start/end/tracks keep
// changes whose original note (or new note) lies in that stable range.
export function applyProposal(doc: Doc, raw: unknown, choice: Choice = {}) {
  const a = readProposal(raw, doc.project);
  let ops = a.ops;
  if (choice.only !== undefined) {
    need(
      Array.isArray(choice.only) &&
        choice.only.length > 0 &&
        new Set(choice.only).size === choice.only.length &&
        choice.only.every((j) => Number.isInteger(j) && j >= 1 && j <= ops.length),
      '操作序号无效，应在 1 到 ' + ops.length + ' 之间且不重复',
    );
    const pick = new Set(choice.only);
    ops = ops.filter((_, j) => pick.has(j + 1));
  }
  const source = docOf(doc);
  let full: Doc;
  try {
    full = edit(source, ops) as unknown as Doc;
  } catch (e) {
    throw Error('试改无法应用 · ' + (e as Error).message);
  }
  guard(source, full, a);
  const w = a.region?.window as [number, number];
  if (a.merge) {
    guardOutside(source.project, full.project, a.tracks, w);
    if (choice.only === undefined)
      need(region(full.project, a.tracks, w, false) === a.region?.after, '合并结果与提案生成时不一致，已拒绝，请从当前工程重新生成建议');
  }
  const partial = choice.start !== undefined || choice.end !== undefined || choice.tracks !== undefined;
  let result = full;
  let all = diffNotes(source.project, full.project);
  if (partial) {
    const s = choice.start ?? 0,
      e = choice.end ?? limit;
    need(tick(s) && tick(e, s + 1), '采纳范围无效');
    const keep = choice.tracks ?? a.tracks;
    need(Array.isArray(keep) && keep.length > 0 && keep.every((r) => a.tracks.includes(r)), '采纳轨道不在试改范围内');
    const picked = all.filter((c) => {
      const t = c.kind === 'add' ? (c.to as number) : (c.from as number);
      return keep.includes(c.track) && t >= s && t < e;
    });
    need(picked.length, '采纳范围内没有修改');
    try {
      result = picked.length === all.length ? full : (edit(source, changesToOps(picked)) as unknown as Doc);
    } catch (err) {
      throw Error('所选范围单独采纳会冲突，请扩大范围或改用 --only · ' + (err as Error).message);
    }
    guard(source, result, a);
    if (a.merge) guardOutside(source.project, result.project, a.tracks, w);
    all = diffNotes(source.project, result.project);
  }
  const window = auditionWindow(source.project, result.project, a.range);
  const count = (k: string) => all.filter((c) => c.kind === k).length;
  return {
    doc: result,
    proposal: a,
    window,
    changes: all.map(({ kind, track, id, from, to }) => ({ kind, track, id, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) })),
    summary: { set: count('set'), add: count('add'), delete: count('delete'), ops: ops.length, of: a.ops.length },
    merged: !!a.merge,
  };
}

// Builds a version 2 proposal from operations, checking it applies cleanly.
export function makeProposal(doc: Doc, spec: { range: [number, number]; tracks: number[]; ops: Op[]; label?: string }, preview?: (before: Project, after: Project) => void) {
  const p = doc.project;
  const a: Proposal = {
    format: proposalFormat,
    revision: p.revision,
    base: fingerprint(p, spec.tracks ?? []),
    range: spec.range,
    tracks: spec.tracks,
    ops: spec.ops,
    ...(spec.label !== undefined ? { label: spec.label } : {}),
  };
  const r = applyProposal(doc, a);
  need(r.changes.length, '建议不会产生任何修改');
  const w: [number, number] = [Math.min(spec.range[0], r.window[0]), Math.min(limit, Math.max(spec.range[1], r.window[1]))];
  a.region = {
    window: w,
    before: region(p, a.tracks, w, true),
    after: region(r.doc.project, a.tracks, w, false),
  };
  preview?.(p, r.doc.project);
  return { proposal: a, window: r.window, summary: r.summary, changes: r.changes };
}

// Shortcut ops shared by the command line: one note.set per scoped track.
export function shiftOps(tracks: number[], range: [number, number], o: { shift?: number; transpose?: number; voice?: string }) {
  return tracks.map((track) => ({
    op: 'note.set',
    track,
    start: range[0],
    end: range[1],
    ...(o.shift ? { shift: o.shift } : {}),
    ...(o.transpose ? { transpose: o.transpose } : {}),
    ...(o.voice ? { voice: o.voice } : {}),
  }));
}
