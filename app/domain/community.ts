import { uid, heard, triggers, vis } from './score.js';
import { validate } from './validate.js';
import { readLayoutRule } from './layout-rule.ts';
import { readSpatialLayout, type SpatialLayout } from './spatial-layout.ts';
import { readStage } from './stage.ts';
import type { CircuitLayout, CircuitRouting } from './circuit.ts';

export const licenses = ['CC BY 4.0', 'CC BY-SA 4.0', 'CC0 1.0'] as const;

type License = (typeof licenses)[number];
type Kind = 'score' | 'template';
export interface Credit {
  id: string;
  title: string;
  author: string;
  license: License;
}
export interface WorkInfo extends Credit {
  kind: Kind;
  description: string;
  parents: Credit[];
}
export interface ShareOptions {
  title: string;
  author: string;
  license: string;
  description?: string;
  kind?: Kind;
  lyrics?: boolean;
}
export interface CommentEntry {
  author: string;
  text: string;
}
export interface Note {
  id: string;
  t: number;
  k: number;
  i: number;
  a: number;
  tail?: { kind: 'fade' | 'hold' | 'repeat'; ticks: number; step?: number };
}
interface Track {
  name: string;
  i: number;
  group?: string;
  mute?: boolean;
  solo?: boolean;
  aux?: boolean;
  clips: { id: string; a: number; b: number; originalEnd?: number; ns: Note[] }[];
}
export interface Score {
  buildRange?: import('./sound-plan.ts').SoundRange;
  buildRouting?: CircuitRouting;
  buildSupport?: string;
  buildLayout?: CircuitLayout;
  buildWidth?: number;
  buildRule?: import('./layout-rule.ts').LayoutRule;
  buildSpatial?: SpatialLayout;
  id: string;
  revision?: string;
  name: string;
  gameVersion?: string;
  bpm: number;
  meter: number;
  origin: number;
  shift: number;
  lyrics: [number, string][];
  marks: { t: number; name: string }[];
  tracks: Track[];
  stage?: ReturnType<typeof readStage>;
  community?: WorkInfo;
  samples?: unknown[];
  ref?: unknown;
}
export interface Work extends WorkInfo {
  project: Score & { revision: string; ref: null; samples?: never; community?: never };
}
export interface WorkSummary extends Credit {
  kind: Kind;
  tracks: number;
  notes: number;
  ticks: number;
}
export interface WorkRow extends WorkSummary {
  date: number;
  count: number;
  favorite?: boolean;
}
export interface WorkList {
  items: WorkRow[];
  damaged?: number;
}
export interface WorkDetail {
  work: Work;
  comments: CommentEntry[];
  favorite?: boolean;
}
export interface CommunityAuth {
  server: string;
  token: string;
}
export const maxWork = 8 * 1024 * 1024;
export const maxEntries = 500;
export function check(ok: unknown, message = '作品数据无效'): asserts ok {
  if (!ok) throw Error(message);
}
export function workId(id: unknown): string {
  check(
    typeof id === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id),
    '作品编号无效',
  );
  return id;
}
function field(value: unknown, max: number, optional = false) {
  check(
    typeof value === 'string' &&
      value.length <= max &&
      (optional || value.trim()) &&
      !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(value),
    '文字为空、过长或含控制字符',
  );
  return value.trim();
}
export function comment({ author, text }: CommentEntry): CommentEntry {
  return { author: field(author, 48), text: field(text, 500) };
}
function credit({
  id,
  title,
  author,
  license,
}: Omit<Credit, 'license'> & { license: string }): Credit {
  const selected = licenses.find((l) => l === license);
  check(selected, '请选择授权');
  return { id: workId(id), title: field(title, 100), author: field(author, 48), license: selected };
}
export function metadata(value: Omit<WorkInfo, 'license'> & { license: string }): WorkInfo {
  const { kind, description, parents } = value;
  check(['score', 'template'].includes(kind));
  check(Array.isArray(parents) && parents.length <= 32, '改编来源应在 32 层以内');
  const chain = [...parents, value].map(credit);
  check(new Set(chain.map((c) => c.id)).size === chain.length, '改编来源重复');
  for (let i = 1; i < chain.length; i++) {
    const before = chain[i - 1].license;
    if (before === licenses[1]) check(chain[i].license === before, '改编须沿用 CC BY-SA 4.0');
    if (before === licenses[0]) check(chain[i].license !== licenses[2], '改编须保留署名授权');
  }
  return { ...chain.pop(), kind, description: field(description, 500, true), parents: chain };
}
export function ancestry(q: Score): Credit[] {
  if (q.community == null) return [];
  const m = metadata(q.community);
  return [...m.parents, credit(m)];
}
const documentOf = <T extends Score>(project: T) => ({
  format: 'RSNote-prototype-1',
  schema: 1,
  project,
});
const pick = <T, K extends keyof T>(obj: T, keys: K[]): Pick<T, K> =>
  Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]])) as Pick<
    T,
    K
  >;

// Only musical fields cross the share boundary, including inside notes and clips.
function clean(q: Score, meta: WorkInfo, lyrics: boolean, fresh: boolean): Work {
  const project: Work['project'] = {
    ...pick(q, [
      'gameVersion',
      'bpm',
      'meter',
      'origin',
      'shift',
      'buildRange',
      'buildRouting',
      'buildSupport',
      'buildLayout',
      'buildWidth',
    ]),
    ...(q.buildRule === undefined ? {} : { buildRule: readLayoutRule(q.buildRule) }),
    ...(q.buildSpatial === undefined ? {} : { buildSpatial: readSpatialLayout(q.buildSpatial) }),
    ...(q.stage === undefined ? {} : { stage: readStage(q.stage) }),
    id: meta.id,
    revision: meta.id,
    name: meta.title,
    ref: null,
    lyrics: lyrics ? q.lyrics.map(([time, line]) => [time, line]) : [],
    marks: q.marks.map((m) => pick(m, ['t', 'name'])),
    tracks: q.tracks.map((tr) => ({
      ...pick(tr, ['name', 'i', 'group', 'mute', 'solo', 'aux']),
      clips: tr.clips.map((c) => ({
        ...pick(c, ['a', 'b', 'originalEnd']),
        id: fresh ? uid() : c.id,
        ns: c.ns.map((n) => ({
          ...pick(n, ['t', 'k', 'i', 'a']),
          id: fresh ? uid() : n.id,
          ...(n.tail === undefined
            ? {}
            : {
                tail: pick(
                  n.tail,
                  n.tail?.kind === 'repeat' ? ['kind', 'ticks', 'step'] : ['kind', 'ticks'],
                ),
              }),
        })),
      })),
    })),
  };
  validate(documentOf(project));
  const work = { ...meta, project };
  check(new TextEncoder().encode(JSON.stringify(work)).length <= maxWork, '作品超过 8 MiB');
  return work;
}
export function createWork(q: Score, options: ShareOptions) {
  const meta = metadata({
    ...options,
    id: uid(),
    parents: ancestry(q),
    kind: options.kind ?? 'score',
    description: options.description ?? '',
  });
  return clean(q, meta, options.lyrics === true, true);
}
export function readWork(input: unknown): Work {
  check(input && typeof input === 'object' && 'project' in input && input.project);
  const value = input as WorkInfo & { project: Score };
  const q = value.project;
  check(q?.ref == null && q.samples === undefined, '作品不能包含原曲或自定义音色');
  check(
    q.id === value.id && q.revision === value.id && q.name === value.title,
    '作品与工程信息不一致',
  );
  validate(documentOf(q));
  return clean(q, metadata(value), true, false);
}
export function editable(work: Work) {
  const safe = readWork(work);
  return documentOf({ ...safe.project, id: uid(), revision: uid(), community: metadata(safe) });
}
export function summary(work: Work): WorkSummary {
  let notes = 0,
    ticks = 0;
  for (const tr of work.project.tracks)
    for (const c of tr.clips) {
      ticks = Math.max(ticks, c.b);
      for (const n of c.ns) if (vis(c, n)) notes++;
    }
  return { ...credit(work), kind: work.kind, tracks: work.project.tracks.length, notes, ticks };
}
export function readSummary(row: WorkRow): WorkRow {
  check(['score', 'template'].includes(row.kind));
  const stats = pick(row, ['tracks', 'notes', 'ticks', 'date', 'count']);
  check(
    Object.keys(stats).length === 5 &&
      Object.values(stats).every((n) => Number.isSafeInteger(n) && n >= 0),
  );
  check(
    stats.tracks >= 1 &&
      stats.tracks <= 256 &&
      stats.notes <= 60000 &&
      stats.ticks <= 360000 &&
      stats.count <= 100 &&
      stats.date <= 8640000000000000,
  );
  return { ...credit(row), kind: row.kind, ...stats };
}
// Start at the first audible note and cap polyphony for dense imported scores.
export function excerpt(q: Score) {
  const audible = q.tracks.map((_, r) => heard(r, q));
  let start = Infinity;
  for (const [r, tr] of q.tracks.entries())
    if (audible[r])
      for (const c of tr.clips)
        for (const n of c.ns) if (n.a > 0 && vis(c, n)) start = Math.min(start, n.t);
  check(Number.isFinite(start), '没有可试听的音符');
  const ns: Note[] = [],
    levels = new Uint8Array(300);
  for (const n of triggers(q)) {
    const t = n.t - start;
    if (!audible[n.r] || n.a <= 0 || t < 0 || t >= 300 || levels[t] >= 12) continue;
    levels[t]++;
    ns.push({ id: n.id, t, i: n.i, k: n.k, a: n.a });
  }
  return { ns, ticks: Math.max(...ns.map((n) => n.t)) + 1 };
}
