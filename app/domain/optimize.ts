import { supportError } from './support.ts';
import { buildCircuit, recommendedWidth, supportBlocks } from './circuit.ts';
import type { CircuitOptions, CircuitProject } from './circuit.ts';
import { heard, triggers, vis } from './score.js';

type Settings = Pick<CircuitOptions, 'routing' | 'layout' | 'width' | 'support'>;
export type Budget = Settings & { blocks: number; protect: number };
type Project = CircuitProject & {
  revision?: string;
  buildRouting?: Settings['routing'];
  buildLayout?: Settings['layout'];
  buildWidth?: number;
  buildSupport?: string;
};

export function budgetSettings(p: Project, options: CircuitOptions = {}) {
  const {
    routing = p.buildRouting ?? 'track',
    layout = p.buildLayout ?? 'snake',
    support = p.buildSupport ?? 'stone',
  } = options;
  if (!['track', 'compact', 'instrument', 'group'].includes(routing))
    throw Error('无效的分线方式 --routing');
  if (layout !== 'snake' && layout !== 'straight') throw Error('无效的布局 --layout');
  const { width = p.buildWidth ?? recommendedWidth(p, { ...options, routing, layout }) } = options;
  if (!Number.isSafeInteger(width) || width < 1 || width > 360000)
    throw Error('宽度须为 1 到 360000 的整数');
  if (!supportBlocks.includes(support)) throw Error('无效的支撑方块 --support');
  return { routing, layout, width, support };
}

type Note = Project['tracks'][number]['clips'][number]['ns'][number];
const modes = [
  ['full', '完整', '保留原谱，只保存结构设置'],
  ['balanced', '均衡', '伴奏改自然音，同刻同音色同调音去重，优先保留不同起音'],
  ['simple', '简化', '每刻最多一个伴奏音，再按时间分段选取约一半起音'],
  ['minimal', '极简', '只留保护轨，无有效保护音时分段保留约四分之一起音'],
] as const;

// A zero-velocity onset can still cut off an earlier repeated note. Expand those
// clips before filtering, so playback and construction keep the same cutoff.
export function audibleScore<T extends Project>(p: T) {
  return {
    ...p,
    tracks: p.tracks.map((tr, r) => ({
      ...tr,
      clips: !heard(r, p)
        ? []
        : tr.clips.map((c) => {
            if (!c.ns.some((n) => n.a === 0)) return c;
            const ns: Note[] = [];
            for (const hit of triggers({ tracks: [{ clips: [c] }] })) {
              if (hit.a > 0) {
                const { tail, r, ...note } = hit;
                ns.push(note);
              }
            }
            return { ...c, ns };
          }),
    })),
  };
}

// Give each time slice a chance before adding chord tones. Keep original note IDs
// and clip order so imported metadata and trimmed material survive the edit.
function choose(groups: Note[][], limit: number) {
  const ids = new Set<string>();
  if (!limit) return ids;
  const count = Math.min(limit, groups.length);
  for (let j = 0; j < count; j++) {
    const start = Math.floor((j * groups.length) / count),
      end = Math.floor(((j + 1) * groups.length) / count);
    let best = groups[start][0];
    for (let i = start + 1; i < end; i++) if (groups[i][0].a > best.a) best = groups[i][0];
    ids.add(best.id);
  }
  if (ids.size >= limit) return ids;
  // Take remaining voices together to avoid quadratic work on dense chords.
  const rest = groups.flatMap((g) => g.slice(1)).sort((a, b) => b.a - a.a);
  for (const n of rest.slice(0, limit - ids.size)) ids.add(n.id);
  return ids;
}

export function optimize<T extends Project>(p: T, budget: Budget) {
  const { blocks, protect } = budget;
  const settings = budgetSettings(p, budget);
  const problem = supportError(settings.support, p.gameVersion);
  if (problem) throw Error(problem);
  const { routing, layout, width, support } = settings;
  if (!Number.isSafeInteger(blocks) || blocks < 0) throw Error('音符盒上限须为非负整数');
  if (!Number.isSafeInteger(protect) || protect < 0 || protect > p.tracks.length)
    throw Error('保护轨序号无效');
  const locked = protect - 1;
  const audible = p.tracks.map((_, r) => Boolean(heard(r, p)));
  const excludedTracks = audible.flatMap((on, r) => (on ? [] : [r + 1]));
  let zeroNotes = 0;
  let protectedHits = 0;
  const occupied = new Set<string>();
  const key = (n: Note) => [n.t, n.i, n.k].join('/');
  if (protect && audible[locked])
    for (const n of triggers({ tracks: [p.tracks[locked]] })) {
      if (n.a <= 0) continue;
      protectedHits++;
      occupied.add(key(n));
    }
  const unique = new Map<string, Note>();
  let notes = 0,
    lockedNotes = 0;
  for (const [r, tr] of p.tracks.entries()) {
    if (!audible[r]) continue;
    for (const c of tr.clips)
      for (const n of c.ns) {
        if (!vis(c, n)) continue;
        if (n.a <= 0) {
          zeroNotes++;
          continue;
        }
        notes++;
        if (r === locked) {
          lockedNotes++;
          continue;
        }
        const k = key(n);
        if (!occupied.has(k) && (!unique.has(k) || unique.get(k).a < n.a)) unique.set(k, n);
      }
  }
  const byTime = new Map<number, Note[]>();
  for (const n of [...unique.values()].sort((a, b) => a.t - b.t || b.a - a.a)) {
    if (!byTime.has(n.t)) byTime.set(n.t, []);
    byTime.get(n.t).push(n);
  }
  const groups = [...byTime.values()];
  const room = Math.max(lockedNotes ? 0 : 1, blocks - protectedHits);
  const configured = {
    ...p,
    buildRouting: routing,
    buildLayout: layout,
    buildWidth: width,
    buildSupport: support,
  };
  const projects = new Map<string, typeof configured>();
  let original: number | null = null;
  const candidates = modes.map(([id, label, method]) => {
    const keep = choose(
      groups,
      id === 'full'
        ? 0
        : id === 'balanced'
          ? room
          : id === 'simple'
            ? Math.min(room, Math.ceil(groups.length / 2))
            : lockedNotes
              ? 0
              : Math.min(room, Math.ceil(groups.length / 4)),
    );
    let removed = 0,
      naturalized = 0;
    const project =
      id === 'full'
        ? configured
        : {
            ...configured,
            tracks: p.tracks.map((tr, r) =>
              r === locked || !audible[r]
                ? tr
                : {
                    ...tr,
                    clips: tr.clips.map((c) => ({
                      ...c,
                      ns: c.ns.flatMap((n) => {
                        if (!vis(c, n) || n.a <= 0) return [n];
                        if (!keep.has(n.id)) {
                          removed++;
                          return [];
                        }
                        if (!n.tail) return [n];
                        naturalized++;
                        const { tail, ...natural } = n;
                        return [natural];
                      }),
                    })),
                  },
            ),
          };
    projects.set(id, project);
    const plan = buildCircuit(project, { ...settings, mode: 'full' });
    const reasons = plan.issues.filter((x) => x.level === 'error').map((x) => x.message);
    const stats = plan.blocks.length
      ? {
          noteBlocks: plan.materials.note_block ?? 0,
          hits: plan.hits,
          size: plan.size,
          area: plan.size.x * plan.size.z,
          totalBlocks: plan.blocks.length,
          materials: plan.materials,
          routing: plan.routing,
          layout: plan.layout,
          support: plan.support,
          lanes: plan.lanes,
          ticks: plan.ticks,
          latency: plan.latency,
          reset: plan.reset,
        }
      : null;
    if (stats) {
      if (stats.noteBlocks > blocks)
        reasons.push('音符盒超出 ' + (stats.noteBlocks - blocks) + ' 个');
      if (stats.size.x > width) reasons.push('宽度超出 ' + (stats.size.x - width) + ' 格');
    } else if (!reasons.length) reasons.push('未生成电路');
    if (id === 'full') original = stats?.noteBlocks ?? null;
    return {
      id,
      label,
      method,
      notes: notes - removed,
      removed,
      naturalized,
      stats,
      saved: original !== null && stats ? original - stats.noteBlocks : null,
      feasible: !reasons.length,
      reasons,
      issues: plan.issues,
    };
  });
  const recommended = candidates.find((c) => c.feasible)?.id ?? null;
  const message = recommended
    ? '推荐' + candidates.find((c) => c.id === recommended).label
    : protectedHits > blocks
      ? '无法满足预算，保护轨至少需要 ' + protectedHits + ' 个音符盒'
      : '四种方案均无法满足约束，请检查电路问题或放宽预算';
  const report = {
    format: 'RSNote-optimize-1',
    revision: p.revision,
    budget: { blocks, protect, ...settings },
    excludedTracks,
    zeroNotes,
    protectedHits,
    feasible: recommended !== null,
    recommended,
    message,
    candidates,
  };
  function select(id: string) {
    const candidate = candidates.find((c) => c.id === id);
    if (!candidate) throw Error('未知方案 ' + id);
    if (!candidate.feasible) throw Error('无法应用 · ' + candidate.reasons.join(' / '));
    return projects.get(id)!;
  }
  return { report, select, preview: (id: string) => projects.get(id) };
}
