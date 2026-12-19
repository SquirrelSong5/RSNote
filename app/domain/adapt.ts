import {
  clamp,
  groupNotes,
  pitch,
  fmt,
  voice,
  midi,
  note,
  track,
  trackNotes,
  vis,
  clipSpans,
  triggers,
} from './score.js';

export type ImportedNote = {
  time: number;
  i: number;
  k: number;
  a: number;
  source?: Record<string, unknown>;
};
export interface ScoreNote {
  id: string;
  t: number;
  k: number;
  i: number;
  a: number;
  tail?: { kind: 'hold' | 'fade' | 'repeat'; ticks: number; step?: number };
  residual?: number;
  source?: { midi: number; time: number; confidence?: number; [key: string]: unknown };
}
export interface ScoreTrack {
  group?: string;
  aux?: boolean;
  name: string;
  i: number;
  mute: boolean;
  solo: boolean;
  clips: { id: string; a: number; b: number; originalEnd?: number; ns: ScoreNote[] }[];
}
export interface Score {
  cues?: import('./cues.ts').Cue[];
  stage?: { t: number; kind: string; level: number }[];
  tracks: ScoreTrack[];
  bpm: number;
  meter: number;
  origin: number;
  shift: number;
  lyrics: [number, string][];
  marks: { t: number; name: string }[];
  ref?: { name: string; data?: string; sample?: boolean; proxy?: boolean };
  revision?: string;
}
export interface View {
  cursor?: number;
  scroll?: number;
  loop?: number[];
  range?: number[];
  focus?: number;
  mode?: string;
  beat?: boolean;
}
export interface FitOptions {
  speed?: number;
  shift?: number;
  original?: boolean;
  gap?: number;
  phrases?: boolean|'preserve';
  exact?: boolean;
}
type OctaveChoice = { o: number; cost: number; parent?: OctaveChoice };
type Onset = {
  t: number;
  start?: boolean;
  items: { n: ScoreNote; key: number }[];
  costs: OctaveChoice[];
};

const drum = (i: number) => i >= 7 && i <= 9;
export function fold(k: number) {
  return k < 0 ? k + 12 * Math.ceil(-k / 12) : k > 24 ? k - 12 * Math.ceil((k - 24) / 12) : k;
}

// Keep the displacement from the grid separately so clip moves also move the precise onset.
export function precise(n: ScoreNote) {
  const residual = n.residual;
  const t = n.t + (Number.isFinite(residual) && Math.abs(residual) <= 2 ? residual : 0);
  return n.t >= 0 ? Math.max(0, t) : t;
}
export function importTrack(
  row: { name: string; ns: ImportedNote[] },
  forced = -1,
  phrases: boolean|'preserve' = 'preserve',
): ScoreTrack {
  const tr = track(row.name, forced < 0 ? row.ns[0].i : forced);
  const ns = row.ns.map(({ time, i, k, a, source }) => {
    if (!Number.isFinite(time) || time < 0 || time > 359995) throw Error('导入起音超出工程范围');
    const v = forced < 0 ? i : forced,
      key = midi(k, i);
    if(phrases==='preserve' && (key<0||key>127)) throw Error('导入音高超出 MIDI 0–127，需显式适配');
    const relative=key-midi(0,v);
    const n: ScoreNote = note(Math.round(time), v, phrases==='preserve'?relative:fold(relative), a);
    n.source = { ...source, time, i, k, a, midi: key };
    n.residual = time - n.t;
    return n;
  });
  tr.clips = groupNotes(ns);
  if (phrases===true) fitPhrases(ns, 0, true);
  return tr;
}

function keyOf(n: ScoreNote, original: boolean) {
  const key = n.source?.midi;
  return original && Number.isInteger(key) && key >= -128 && key <= 384 ? key - midi(0, n.i) : n.k;
}

// A phrase keeps one octave translation wherever possible. For wide passages, dynamic
// programming finds the least disruptive octave changes, preferring changes at rests.
export function fitPhrases(notes: ScoreNote[], shift = 0, original = false, gap = 8) {
  const groups: Onset[] = [];
  for (const n of notes.filter((n) => !drum(n.i)).sort((a, b) => precise(a) - precise(b))) {
    const t = precise(n),
      key = keyOf(n, original) + shift;
    if (groups.at(-1)?.t !== t) groups.push({ t, items: [], costs: [] });
    groups.at(-1).items.push({ n, key });
  }
  let phrases = 0,
    folded = 0,
    moved = 0,
    changes = 0;
  for (const [j, g] of groups.entries()) {
    const prev = groups[j - 1],
      rest = prev ? g.t - prev.t : Infinity;
    g.start = rest >= gap;
    if (g.start) phrases++;
    const choices = new Set<number>();
    for (const { key } of g.items) {
      for (let o = Math.ceil(-key / 12); o <= Math.floor((24 - key) / 12); o++) choices.add(o);
    }
    for (const o of choices) {
      const misses = g.items.reduce(
        (c, { key }) => c + Number(key + 12 * o < 0 || key + 12 * o > 24),
        0,
      );
      let best = Infinity,
        parent: OctaveChoice;
      if (!g.start)
        for (const p of prev.costs) {
          const cost = p.cost + (Math.abs(o - p.o) * 40) / (1 + rest / gap);
          if (cost < best) {
            best = cost;
            parent = p;
          }
        }
      g.costs.push({ o, parent, cost: (parent ? best : 0) + 1000 * misses + Math.abs(o) * 0.0001 });
    }
  }
  let path: OctaveChoice;
  for (const g of groups.reverse()) {
    path ??= g.costs.reduce((a, b) => (a.cost <= b.cost ? a : b));
    if (path.parent && path.o !== path.parent.o) changes++;
    for (const { n, key } of g.items) {
      const k = key + 12 * path.o;
      if (k < 0 || k > 24) folded++;
      if (n.k !== fold(k)) moved++;
      n.k = fold(k);
    }
    path = path.parent;
  }
  return { phrases, folded, moved, changes };
}

function timing(times: number[], speed: number) {
  let sum = 0,
    max = 0,
    merged = 0,
    prev = -1,
    last = -1;
  for (const time of times) {
    const t = time / speed,
      tick = Math.round(t),
      delta = Math.abs(t - tick) * 100;
    sum += delta;
    max = Math.max(max, delta);
    if (tick === prev && time - last > 0.15) merged++;
    prev = tick;
    last = time;
  }
  return { speed, meanMs: sum / (times.length || 1), maxMs: max, merged };
}
export function suggest(p: Score) {
  const times = p.tracks.flatMap((tr) => trackNotes(tr).map(precise)).sort((a, b) => a - b);
  const candidates = new Set([1]);
  for (let j = 850; j <= 1150; j++) candidates.add(j / 1000);
  // Recover exact ratios even when the grid BPM came from an unrelated project.
  const intervals = new Map();
  for (let j = 1; j < times.length; j++) {
    const d = Math.round((times[j] - times[j - 1]) * 1e6) / 1e6;
    if (d >= 0.85 && d <= 36) intervals.set(d, (intervals.get(d) || 0) + 1);
  }
  for (const [d] of [...intervals].sort((a, b) => b[1] - a[1]).slice(0, 8))
    for (let ticks = Math.ceil(d / 1.15); ticks <= Math.floor(d / 0.85); ticks++)
      candidates.add(d / ticks);
  for (let ticks = 2; ticks <= 36; ticks++) {
    const speed = 600 / (p.bpm * ticks);
    if (speed >= 0.85 && speed <= 1.15) candidates.add(speed);
  }
  const costs = [];
  for (const speed of candidates) {
    if (p.bpm * speed < 20 || p.bpm * speed > 350) continue;
    const stats = timing(times, speed);
    costs.push({
      ...stats,
      bpm: p.bpm * speed,
      cost: stats.meanMs + (stats.merged * 120) / (times.length || 1) + Math.abs(1 - speed) * 35,
    });
  }
  const current = costs[0],
    best = costs.sort((a, b) => a.cost - b.cost)[0];
  return { current, best };
}

export function scaleView(view: View, speed: number) {
  const next: View = {};
  for (const key of ['range', 'loop'])
    if (view[key]) {
      const [a, b] = view[key].map((t) => clamp(Math.round(t / speed), 0, 360000));
      next[key] = b > a ? [a, b] : null;
    }
  if (view.cursor != null) next.cursor = clamp(view.cursor / speed, 0, 360000);
  if (view.scroll != null) next.scroll = clamp(view.scroll / speed, 0, 23040000);
  return next;
}
export function adaptScore(
  p: Score,
  {
    speed = 1,
    shift = 0,
    original = false,
    gap = 8,
    phrases = 'preserve',
    exact = true,
  }: FitOptions = {},
) {
  if (!(
    Number.isFinite(speed) &&
    speed >= 0.5 &&
    speed <= 2 &&
    Number.isInteger(shift) &&
    Math.abs(shift) <= 24 &&
    Number.isFinite(gap) &&
    gap >= 1 &&
    gap <= 100
  ))
    throw Error('速度、移调或分句参数无效');
  const scale = (t) => Math.round(t / speed);
  const q: Score = {
    ...p,
    tracks: structuredClone(p.tracks),
    bpm: p.bpm * speed,
    origin: scale(p.origin),
    shift: scale(p.shift),
    lyrics: p.lyrics.map(([t, s]) => [t / speed, s]),
    marks: p.marks.map((m) => ({ ...m, t: scale(m.t) })),
  };
  if (p.cues) q.cues = p.cues.map((c) => ({ ...c, t: scale(c.t) }));
  if (p.stage) q.stage = p.stage.map((e) => ({ ...e, t: scale(e.t) }));
  if (q.bpm < 20 || q.bpm > 350) throw Error('变速后 BPM 须在 20–350 之间');
  const stats = {
    phrases: 0,
    folded: 0,
    moved: 0,
    changes: 0,
    retimed: 0,
    collisions: 0,
    meanMs: 0,
    maxMs: 0,
    count: 0,
  };
  for (const tr of q.tracks) {
    const ns = trackNotes(tr);
    if (phrases===true) {
      const result = fitPhrases(ns, shift, original, gap);
      for (const key in result) stats[key] += result[key];
    } else
      for (const n of ns)
        if (!drum(n.i)) {
          const k = keyOf(n, original) + shift;
          if(phrases==='preserve'){
            if(midi(k,n.i)<0||midi(k,n.i)>127) throw Error('第 '+n.t+' 刻移调超出 MIDI 0–127');
            if(n.k!==k) stats.moved++;
            n.k=k;
            continue;
          }
          if (k !== fold(k)) stats.folded++;
          if (n.k !== fold(k)) stats.moved++;
          n.k = fold(k);
        }
    const slots = new Set();
    const clips = [...tr.clips].sort((a, b) => a.a - b.a);
    for (const [j, c] of clips.entries()) {
      let a = scale(c.a),
        b = scale(c.b);
      if (b <= a || b > 360000) throw Error('变速会压掉片段或超过工程长度，请调整速度');
      // An imported clip starts at its first rounded onset. Let the edge follow
      // that note into free space instead of delaying it by a second rounding.
      if (exact) {
        const left = clips[j - 1]?.b ?? 0,
          right = clips[j + 1] ? scale(clips[j + 1].a) : 360000;
        for (const n of c.ns)
          if (vis(c, n)) {
            const target = scale(precise(n));
            a = Math.max(left, Math.min(a, target));
            b = Math.min(right, Math.max(b, target + 1));
          }
      }
      for (const n of c.ns) {
        const visible = vis(c, n),
          target = (exact ? precise(n) : n.t) / speed;
        const before = n.t;
        n.t = visible
          ? clamp(Math.round(target), a, b - 1)
          : before < c.a
            ? Math.min(a - 1, scale(before))
            : Math.max(b, scale(before));
        if (visible) {
          const delta = Math.abs(n.t - target) * 100;
          stats.count++;
          stats.meanMs += delta;
          stats.maxMs = Math.max(stats.maxMs, delta);
          if (n.t !== before) stats.retimed++;
          const slot = n.t * 128 + midi(n.k,n.i);
          if (slots.has(slot)) stats.collisions++;
          slots.add(slot);
        }
        if (target !== n.t) n.residual = target - n.t;
        else delete n.residual;
        if (n.tail) {
          const ticks = Math.max(2, scale(n.tail.ticks));
          if (ticks > 6000) throw Error('变速后长音超过 6000 刻');
          n.tail.ticks = ticks;
          if (n.tail.kind === 'repeat') n.tail.step = clamp(scale(n.tail.step), 1, ticks - 1);
        }
      }
      c.a = a;
      c.b = b;
      if (c.originalEnd != null) c.originalEnd = clamp(scale(c.originalEnd), a + 1, b);
    }
  }
  stats.meanMs /= stats.count || 1;
  return { project: q, stats };
}

// One code per kind of finding. The player-facing sentence is built once in
// healthMessage and shared by the desktop dialog and the CLI.
const levels = {
  overlap: 'fact',
  tail: 'fact',
  silent: 'fact',
  timing: 'listen',
  leap: 'listen',
  density: 'listen',
} as const;
export type HealthCode = keyof typeof levels;

type HealthNote = Pick<ScoreNote, 'id' | 't' | 'k' | 'i'>;
type HealthDetail =
  | { kind: 'overlap'; note: HealthNote; other: HealthNote }
  | { kind: 'tail'; note: HealthNote; requestedTicks: number; actualTicks: number; cause: 'clip' | 'sameKey' }
  | { kind: 'silent'; note: HealthNote }
  | { kind: 'timing'; note: HealthNote; offsetMs: number }
  | { kind: 'leap'; from: HealthNote; to: HealthNote; semitones: number }
  | { kind: 'density'; count: number; triggers: (HealthNote & { track: number })[] };

const healthNote = ({ id, t, k, i }: HealthNote): HealthNote => ({ id, t, k, i });

function healthMessage(d: HealthDetail, noteId: string) {
  const tuned = (n: HealthNote) => drum(n.i) && n.k >= 0 && n.k <= 24;
  const label = (n: HealthNote) => tuned(n) ? `${voice[n.i]}（调音 ${n.k}）` : pitch(n.k, n.i);
  const seconds = (ticks: number) => (ticks / 10).toFixed(1);
  switch (d.kind) {
    case 'overlap':
      return `${tuned(d.note) ? '' : voice[d.note.i] + ' '}${label(d.note)} 同时写了两遍`;
    case 'silent':
      return `${label(d.note)} 力度为 0，不会响`;
    case 'tail':
      return `${label(d.note)} 的长音会被截短到 ${seconds(d.actualTicks)} 秒（原本 ${seconds(d.requestedTicks)} 秒），${d.cause === 'clip' ? '片段在这里结束' : '后面又弹了同一个音'}`;
    case 'timing':
      return `${label(d.note)} 比节拍${d.offsetMs < 0 ? '早' : '晚'} ${Math.abs(d.offsetMs)} 毫秒，听听是否在意`;
    case 'leap':
      return `${seconds(d.to.t - d.from.t)} 秒内从 ${label(d.from)} 跳到 ${label(d.to)}，${d.semitones > 0 ? '升' : '降'} ${Math.abs(d.semitones)} 个半音，听听是否突兀`;
    case 'density': {
      const anchor = d.triggers.find(hit => hit.id === noteId);
      const pitches = [...new Set([label(anchor), ...d.triggers.filter(hit => hit.track === anchor.track).map(label)])];
      return `同一瞬间敲了 ${d.count} 下（含补敲），游戏里可能发闷。本轨有 ${pitches.slice(0, 3).join('、')}${pitches.length > 3 ? ' 等' : ''}`;
    }
  }
}

export function health(p: Score) {
  type Finding = {
    type: HealthCode;
    t: number;
    track: number;
    noteId: string;
    level: 'fact' | 'listen';
    trackName: string;
    muted: boolean;
    time: string;
    tracks?: number[];
    detail: HealthDetail;
  };
  const facts: Finding[] = [], suggestions: Finding[] = [],
    counts: Record<string, number> = {},
    density = new Map<number, number>();
  function issue(
    type: keyof typeof levels, t: number, track: number, noteId: string, detail: () => HealthDetail,
  ) {
    counts[type] = (counts[type] || 0) + 1;
    const level = levels[type];
    const list = level === 'fact' ? facts : suggestions;
    if (level === 'fact') factCount++;
    else listenCount++;
    if (list.length >= 100 && counts[type] > 1) return;
    list.push({ type, t, track, noteId, level,
      trackName: p.tracks[track - 1].name, muted: p.tracks[track - 1].mute, time: fmt(t), detail: detail() });
  }
  let factCount = 0, listenCount = 0;
  let imported = 0,
    notes = 0,
    peak = 0,
    peakAt = 0,
    hits = 0;
  for (const [r, tr] of p.tracks.entries()) {
    const seen = new Map<string, ScoreNote>();
    const pitched: { n: ScoreNote; end: number }[] = [];
    for (const c of [...tr.clips].sort((a, b) => a.a - b.a)) {
      const spans = clipSpans(c);
      for (const n of c.ns.filter((n) => vis(c, n)).sort((a, b) => a.t - b.t)) {
        notes++;
        if (n.source) imported++;
        if (!n.a) {
          issue('silent', n.t, r + 1, n.id, () => ({ kind: 'silent', note: healthNote(n) }));
          continue;
        }
        const slot = `${n.t}:${n.i}:${midi(n.k, n.i)}`;
        const other = seen.get(slot);
        if (other) {
          issue('overlap', n.t, r + 1, n.id, () => ({
            kind: 'overlap', note: healthNote(n), other: healthNote(other),
          }));
        } else seen.set(slot, n);
        const actualTicks = spans.get(n.id) ?? 1;
        if (!drum(n.i)) pitched.push({ n, end: n.t + actualTicks });
        if (n.tail && actualTicks < n.tail.ticks)
          issue('tail', n.t, r + 1, n.id, () => ({
            kind: 'tail', note: healthNote(n), requestedTicks: n.tail.ticks, actualTicks,
            cause: n.t + actualTicks === c.b ? 'clip' : 'sameKey',
          }));
        // Avoid floating point noise at the 35 ms boundary.
        const offsetMs = +((precise(n) - n.t) * 100).toFixed(4);
        if (Math.abs(offsetMs) > 35)
          issue('timing', n.t, r + 1, n.id, () => ({
            kind: 'timing', note: healthNote(n), offsetMs,
          }));
      }
    }
    // Only compare isolated onsets. Chord order is arbitrary and sustained voices can cross.
    let prev: ScoreNote | undefined, heldUntil = -Infinity;
    const leaps = new Map<string, { from: ScoreNote; to: ScoreNote; semitones: number } | null>();
    function finishPhrase() {
      for (const leap of leaps.values())
        if (leap) issue('leap', leap.to.t, r + 1, leap.to.id, () => ({
          kind: 'leap', from: healthNote(leap.from), to: healthNote(leap.to), semitones: leap.semitones,
        }));
      leaps.clear();
    }
    pitched.sort((a, b) => a.n.t - b.n.t);
    for (let j = 0; j < pitched.length; j++) {
      const { n, end } = pitched[j];
      const polyphonic = n.t < heldUntil || pitched[j + 1]?.n.t === n.t;
      heldUntil = Math.max(heldUntil, end);
      if (polyphonic || !prev || n.t - prev.t > 3 || prev.i !== n.i) finishPhrase();
      else {
        const from = midi(prev.k, prev.i), to = midi(n.k, n.i);
        if (Math.abs(to - from) > 12) {
          // Repeated bass returns and broken chords often reuse the same pair of pitches.
          // Keep an isolated out-and-back jump visible by preserving direction.
          const pair = `${from}:${to}`;
          leaps.set(pair, leaps.has(pair) ? null : { from: prev, to: n, semitones: to - from });
        }
      }
      prev = polyphonic ? undefined : n;
    }
    finishPhrase();
  }
  for (const { t, r, id, a } of triggers(p)) {
    if (!a) continue;
    hits++;
    const count = (density.get(t) || 0) + 1;
    density.set(t, count);
    if (count > peak) {
      peak = count;
      peakAt = t;
    }
    if (count === 9)
      issue('density', t, r + 1, id, () => ({ kind: 'density', count: 0, triggers: [] }));
  }
  // Preserve the first example of every cause even on very repetitive scores.
  const all = facts.concat(suggestions);
  const first = new Map<string, Finding>();
  for (const item of all) if (!first.has(item.type)) first.set(item.type, item);
  let spare = 100 - first.size;
  const issues = all.filter(item => first.get(item.type) === item || spare-- > 0);
  const crowded = new Map<
    number, { tracks: Set<number>; detail: Extract<HealthDetail, { kind: 'density' }> }
  >();
  for (const item of issues) {
    if (item.detail.kind !== 'density') continue;
    item.detail.count = density.get(item.t);
    crowded.set(item.t, { tracks: new Set(), detail: item.detail });
  }
  // Retain all contributing tracks and the first nine triggers, including the location anchor.
  if (crowded.size) {
    for (const hit of triggers(p)) {
      if (!hit.a) continue;
      const entry = crowded.get(hit.t);
      if (!entry) continue;
      entry.tracks.add(hit.r + 1);
      if (entry.detail.triggers.length < 9)
        entry.detail.triggers.push({ ...healthNote(hit), track: hit.r + 1 });
    }
    for (const item of issues)
      if (item.detail.kind === 'density') item.tracks = [...crowded.get(item.t).tracks];
  }
  return { notes, imported, hits, peak, peakAt, counts, factCount, listenCount,
    issues: issues.map(item => ({ ...item, message: healthMessage(item.detail, item.noteId) })) };
}
