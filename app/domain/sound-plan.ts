import { allocateRecordingSlots, cover, partitionBands, refine } from './sound-bands.ts';
import { voices } from './catalog.js';
import releases from './releases.json' with { type: 'json' };
import { all, heard, midi, triggers } from './score.js';
import { sampleKey, selectSample } from './multisample.ts';
import { recordingRequest, selectRecording, usesRecording, type RecordingLayer } from './recording-layers.ts';
import type { CircuitIssue, CircuitOptions, CircuitProject } from './circuit.ts';
import { baseSlots, rangeError, requestedSoundRoute, soundModes, soundRanges,
  type SoundMode, type SoundRange, type SoundRoute, type SoundScheme } from './sound-scheme.ts';
import { levelSuffix, loudness } from './loudness.ts';
export { soundSchemes, soundRoutes, setSoundScheme, setSoundRoute, requestedSoundRoute } from './sound-scheme.ts';
export type { SoundScheme, SoundRoute } from './sound-scheme.ts';

export { soundRanges, soundModes, headSince, rangeError } from './sound-scheme.ts';
export type { SoundRange, SoundMode } from './sound-scheme.ts';
export type SoundEvent = {
  route?: Exclude<SoundRoute, 'auto'>;
  requestedRoute?: SoundRoute;
  routeSource?: 'project' | 'track' | 'note';
  noteId: string;
  t: number;
  r: number;
  i: number;
  k: number;
  midi: number;
  slot: number;
  clicks: number;
  event: string;
  shift: number;
  sampleTarget?: number;
  unpitched?: boolean;
  head?: boolean;
  vanilla?: true;
  recording?: { key: string; sha256: string; layer: RecordingLayer };
  durationMs?: number;
  /** Exact release of a head recording, see note-timing.ts. */
  release?: { ms: number; fadeMs: number };
  /** Loudness below full, relative to the loudest packed note. See loudness.ts. */
  level?: number;
};
export type SoundPlan = {
  soundScheme?: SoundScheme;
  stats?: { vanilla: number; bases: number; heads: number; unassigned: number };
  range: SoundRange;
  soundMode?: SoundMode;
  events: SoundEvent[];
  issues: SoundIssue[];
  allocation?: {
    available: number[];
    used: number[];
    remaining: number[];
    recordings: number;
    heads: number;
  };
};
/** message is the one player-facing sentence; r, t, noteId, i and midi locate it. */
export type SoundIssue = CircuitIssue & { fix?: string; i?: number; midi?: number };

function recordingLength(recorded: number, written: number) {
  const seconds = (ms: number) => Number((ms / 1000).toFixed(2));
  return {
    reason: `谱面写了 ${seconds(written)} 秒，录音长 ${seconds(recorded)} 秒`,
    advice: recorded > written
      ? '录音会继续响到自然结束。如果想让尾音提前收住，可对独立头颅实录开启「按音符时长淡出」。'
      : '录音会先结束。想让声音持续到音符末尾，可以换一段更长的录音。',
  };
}
export type Trigger = CircuitProject['tracks'][number]['clips'][number]['ns'][number] & {
  r: number;
};
type SoundTrack = CircuitProject['tracks'][number];
type SoundNote = Omit<Trigger, 'r'>;

function explicitlyRecorded(n: SoundNote) {
  const { articulation } = recordingRequest(n);
  return articulation !== undefined && articulation !== 'legacy';
}

function playsRecording(q: CircuitProject, scheme: SoundScheme, tr: SoundTrack, n: SoundNote) {
  const { route } = requestedSoundRoute(scheme, tr.soundRoute, n.soundRoute);
  return route !== 'vanilla' && usesRecording(q.samples, n.i, recordingRequest(n).articulation);
}

function samplesByVoice(samples: CircuitProject['samples']) {
  const grouped = new Map<string, NonNullable<CircuitProject['samples']>>();
  for (const sample of samples ?? []) {
    if (!grouped.has(sample.id)) grouped.set(sample.id, []);
    grouped.get(sample.id).push(sample);
  }
  return grouped;
}

export function eventsFor(
  q: CircuitProject,
  start: number,
  end: number,
  mode: CircuitOptions['mode'],
  soundMode = q.buildSoundMode ?? 'legacy',
) {
  const events: Trigger[] = [];
  const tracks = q.tracks.map((tr, r) => (heard(r, q) ? tr : { clips: [] }));
  const notes = mode === 'natural'
    ? all({ tracks })
    : triggers({ tracks, samples: q.samples }, {
      recordings: q.buildSoundScheme
        ? (n: SoundNote, tr: SoundTrack) => playsRecording(q, q.buildSoundScheme, tr, n)
        : soundMode !== 'legacy',
    });
  for (const n of notes) {
    if (n.a === 0 || n.t < start || n.t >= end) continue;
    if (
    !Number.isInteger(n.t) ||
      n.t > 360000 ||
      !Number.isInteger(n.i) ||
      !voices[n.i] ||
      !Number.isInteger(n.k) ||
      midi(n.k, n.i) < 0 ||
      midi(n.k, n.i) > 127
    )
      return '音符的时刻、音色或调音超出范围。';
    events.push(n);
    if (events.length > 100000) return '触发过多，请缩短范围或使用自然音。';
  }
  if (!events.length) return '所选范围内没有触发。';
  return events.sort((a, b) => a.t - b.t);
}

export function planSounds(
  q: CircuitProject,
  {
    range: selected = q.buildRange,
    start = 0,
    end = Infinity,
    mode = 'full',
    soundMode = (selected === 'vanilla' ? 'legacy' : q.buildSoundMode) ?? 'legacy',
    soundScheme = q.buildSoundScheme,
  }: CircuitOptions = {},
): SoundPlan {
  const range = soundScheme ? rangeForScheme(soundScheme) : selected ?? 'vanilla';
  const project = { ...q, buildRange: selected, buildSoundScheme: soundScheme ?? undefined };
  const hits = eventsFor(project, start, end, mode, soundMode);
  if (typeof hits === 'string')
    return {
      range,
      ...(soundScheme
        ? { soundScheme, stats: { vanilla: 0, bases: 0, heads: 0, unassigned: 0 } }
        : soundMode === 'legacy' ? {} : { soundMode }),
      events: [],
      issues: [{ level: 'error', code: 'input', message: hits }],
    };
  return mapSounds(project, range, hits, soundMode);
}

export function rangeForScheme(scheme: SoundScheme): SoundRange {
  return scheme === 'vanilla' || scheme === 'heads' ? scheme : 'extended';
}

function withLevel(e: SoundEvent, level: number | undefined) {
  if (level !== undefined) e.level = level;
  return e;
}

// Loudest first, so the original base keeps the level most listeners notice.
function byLevel(byVoice: SoundEvent[][]) {
  return byVoice.flatMap((notes, i) => {
    const levels = new Map<number | undefined, SoundEvent[]>();
    for (const e of notes) {
      if (!levels.has(e.level)) levels.set(e.level, []);
      levels.get(e.level).push(e);
    }
    return [...levels].sort(([a = 1], [b = 1]) => b - a).map(([level, notes]) => ({ i, level, notes }));
  });
}

function coverLevels(q: CircuitProject, byVoice: SoundEvent[][], slots: number, reserve: readonly number[]) {
  const free = [...reserve];
  const used = new Set<number>();
  const bands: (ReturnType<typeof cover>[number] & { level?: number })[] = [];
  for (const { i, level, notes } of byLevel(byVoice)) {
    const keys = [...new Set(notes.map((e) => e.midi))].sort((a, b) => a - b);
    const own = !used.has(i) && i < slots ? i : -1;
    used.add(i);
    bands.push(...cover(q, i, keys, own, free).map((b) => ({ ...b, level })));
  }
  refine(q, bands, free);
  return bands;
}

function emptySound({ id, t, r, i, k }: Trigger): SoundEvent {
  return { noteId: id, t, r, i, k, midi: midi(k, i), slot: -1, clicks: -1, event: '', shift: 0 };
}

export function mapSounds(
  q: CircuitProject,
  range: SoundRange,
  hits: Trigger[],
  soundMode = q.buildSoundMode ?? 'legacy',
): SoundPlan {
  if (q.buildSoundScheme) return mapScheme(q, q.buildSoundScheme, hits);
  const level = loudness(q, range, soundMode).level;
  const events = hits.map((n) => withLevel(emptySound(n), level(n)));
  const issues: SoundIssue[] = [];
  const plan: SoundPlan = { range, ...(soundMode !== 'legacy' ? { soundMode } : {}), events, issues };
  const report = (
    e: SoundEvent,
    code: string,
    text: string,
    level: CircuitIssue['level'] = 'error',
  ) => {
    const { t, r, noteId } = e;
    let path = '$.tracks[' + r + '].clips';
    if (code === 'target' || code === 'recording-target') path = '$.gameVersion';
    if (code === 'recording-mode') path = '$.buildSoundMode';
    issues.push({ level, code, t, r, noteId, i: e.i, midi: e.midi, path, message: text });
  };
  if (!events.length) return plan;
  if (!soundRanges.includes(range)) {
    report(events[0], 'range', '不认识的音域设置');
    return plan;
  }
  const problem = rangeError(range, q.gameVersion);
  if (problem && (range !== 'vanilla' || q.buildRange === 'vanilla' || q.gameVersion !== undefined))
    report(events[0], 'target', problem);
  const slots = baseSlots(q.gameVersion);
  if (
    !soundModes.includes(soundMode) ||
    (soundMode !== 'legacy' && range === 'vanilla') ||
    (soundMode === 'hybrid' && range !== 'extended')
  ) {
    report(events[0], 'recording-mode', '真实录音要用底座方块或头颅，混合只支持底座方块');
    return plan;
  }
  if (soundMode !== 'legacy') {
    if (!problem) mapRecordings(q, hits, plan, slots, report);
    return plan;
  }
  // Old projects and explicitly legacy export continue to use unlayered samples.
  const allSamples = q.samples;
  if (allSamples?.some((s) => s.layer)) q = { ...q, samples: allSamples.filter((s) => !s.layer) };
  const reserved = new Set<number>();
  for (const tr of q.tracks) for (const c of tr.clips) for (const n of c.ns) reserved.add(n.i);
  for (const sample of q.samples ?? []) reserved.add(voices.findIndex((v) => v.id === sample.id));
  const free = Array.from({ length: slots }, (_, i) => i).filter((i) => !reserved.has(i));
  type Placed = { slot: number; shift: number; target: number; unpitched?: boolean };
  const bands = new Map<string, Placed>();
  const bandKey = (e: { i: number; midi: number; level?: number }) => [e.i, e.midi, e.level].join();
  const byVoice = voices.map((): SoundEvent[] => []);
  for (const e of events) byVoice[e.i].push(e);
  let usesRecording = false;
  for (const [i, own] of byVoice.entries()) {
    if (!own.length) continue;
    const recordings = q.samples?.filter((s) => s.id === voices[i].id);
    if (q.buildRange === 'vanilla' && allSamples?.some((s) => s.id === voices[i].id))
      report(own[0], 'override', '只用游戏原声时不用自己的录音，游戏里的声音会不同', 'warning');
    else if (recordings?.length) {
      usesRecording = true;
      if (recordings.some((s) => !s.ogg)) report(own[0], 'sample', '自定义录音缺少 OGG 文件');
    }
    if (range === 'heads') {
      if (i >= slots)
        report(own[0], 'base', '这个版本没有铜号方块，用泥土代替，头颅照样放铜号', 'warning');
      continue;
    }
    if (range === 'vanilla') {
      if (i >= slots && q.gameVersion)
        report(
          own[0],
          'target',
          '铜号音色需要 Java 26.1 或更新版本。',
          q.buildRule || q.buildRange === 'vanilla' ? 'error' : 'warning',
        );
      for (const e of own)
        if (e.k >= 0 && e.k <= 24)
          bands.set(bandKey(e), { slot: i, shift: 0, target: midi(12, i) });
    }
  }
  if (range === 'extended') {
    // One base plays one loudness. Without heads to fall back on, running out
    // of bases must not silence a note, so the whole song returns to full level.
    let split = coverLevels(q, byVoice, slots, free);
    if (split.some((b) => b.slot < 0) && events.some((e) => e.level)) {
      for (const e of events) delete e.level;
      split = coverLevels(q, byVoice, slots, free);
    }
    for (const b of split) for (const midi of b.keys) bands.set(bandKey({ i: b.i, midi, level: b.level }), b);
  }
  for (const e of events) {
    if (range === 'heads') {
      Object.assign(e, {
        slot: e.i < slots ? e.i : 0,
        clicks: 0,
        event: 'note.' + voices[e.i].id + '.' + e.midi + levelSuffix(e.level),
        sampleTarget: e.midi,
        shift: e.k - 12,
      });
      continue;
    }
    const band = bands.get(bandKey(e));
    if (!band || band.slot < 0) {
      if (range === 'vanilla')
        report(e, 'pitch', '超出原版音域（25 个音），换成底座方块或头颅模式');
      else report(e, 'slots', '没有空闲的底座方块了，改用头颅模式');
      continue;
    }
    e.slot = band.slot;
    e.shift = band.shift;
    e.sampleTarget = band.target;
    if (band.unpitched) e.unpitched = true;
    e.clicks = band.unpitched ? 12 : e.k - band.shift;
    e.event = 'block.note_block.' + voices[e.slot].id;
  }
  if (range !== 'vanilla' || usesRecording)
    report(
      events[0],
      'pack',
      '要配套资源包才能听到这些声音，只放结构还原不了音色',
      'warning',
    );
  return plan;
}

type SlotGroup = {
  i: number;
  key: string;
  notes: SoundEvent[];
  band?: ReturnType<typeof partitionBands>[number];
};

// Bases are shared by loudness. When bases run out and heads cannot help, keep
// every note audible and give up the difference in loudness instead. The count
// covers the whole audible song, so exporting a selection decides the same way.
function mapScheme(q: CircuitProject, scheme: SoundScheme, hits: Trigger[]): SoundPlan {
  const { level, max } = loudness(q, rangeForScheme(scheme));
  const { plan, unplaced } = assignScheme(q, scheme, hits, level);
  if (!max || !unplaced) return plan;
  const flat = assignScheme(q, scheme, hits, () => undefined);
  return flat.unplaced < unplaced ? flat.plan : plan;
}

function assignScheme(
  q: CircuitProject, scheme: SoundScheme, hits: Trigger[], levelOf: (n: Trigger) => number | undefined,
): { plan: SoundPlan; unplaced: number } {
  const issues: SoundIssue[] = [];
  const selected = new Set(hits.map((n) => n.id));
  const slots = baseSlots(q.gameVersion);
  const baseProblem = rangeError('extended', q.gameVersion);
  const headProblem = rangeError('heads', q.gameVersion);
  const reserved = new Set<number>();
  const paths = new Map<string, string>();
  const mapped = new Map<string, SoundEvent>();
  const recordings = new Map<string, SlotGroup>();
  const recordingPitches = new Map<string, Set<number>>();
  const pendingHeads: SoundEvent[] = [];
  const byVoice = voices.map((): SoundEvent[] => []);
  const samples = samplesByVoice(q.samples);
  const allowHeads = scheme !== 'vanilla' && scheme !== 'no-heads';

  function report(e: SoundEvent, code: string, reason: string, fix: string, level: SoundIssue['level'] = 'error') {
    if (!selected.has(e.noteId)) return;
    const { r, t, noteId } = e;
    issues.push({
      level, code, r, t, noteId, i: e.i, midi: e.midi, path: paths.get(noteId) ?? '$.tracks[' + r + '].clips',
      message: reason, fix,
    });
  }

  function markHead(e: SoundEvent) {
    if (!allowHeads) {
      report(e, 'heads-disabled', '当前模式不用头颅', '换成允许头颅的模式，或改用别的声音来源');
    } else if (headProblem) {
      report(e, 'head-target', headProblem, '升级游戏版本，或改用底座方块');
    } else {
      const voice = voices[e.i].id;
      const event = (e.recording ? 'note.' + voice + '.recording.' + e.recording.sha256
        : 'note.' + voice + '.' + e.midi) + levelSuffix(e.level);
      const sample = !e.recording && selectSample(samples.get(voice), e.i, e.midi).sample;
      Object.assign(e, {
        route: 'head', head: true, slot: e.i < slots ? e.i : 0, clicks: 0, event,
        sampleTarget: e.midi, shift: e.recording ? 0 : e.k - 12,
        ...(sample && sample.unpitched ? { unpitched: true } : {}),
      });
    }
  }

  function inspect(n: Trigger, writtenTicks?: number) {
    const e = withLevel(emptySound(n), levelOf(n));
    mapped.set(n.id, e);
    const voice = voices[e.i]?.id;
    if (!voice || e.midi < 0 || e.midi > 127 || !Number.isInteger(e.midi)) return;
    const { route, source } = requestedSoundRoute(scheme, q.tracks[n.r]?.soundRoute, n.soundRoute);
    e.requestedRoute = route;
    e.routeSource = source;
    if (n.tail?.kind === 'recording' && n.articulation === 'legacy') {
      report(e, 'recording-route', '这个音既要真实录音，又指定了旧奏法',
        '去掉旧奏法，或改用普通长音');
      return;
    }
    const native = !baseProblem && e.i < slots && e.k >= 0 && e.k <= 24;
    function keepVanilla() {
      reserved.add(e.i);
      Object.assign(e, {
        route: 'vanilla', head: false, vanilla: true, slot: e.i, clicks: e.k,
        event: 'block.note_block.' + voice,
      });
    }
    if (route === 'vanilla') {
      if (explicitlyRecorded(n))
        report(e, 'recording-route', '游戏原声放不了真实录音', '允许底座方块或头颅，或在乐谱里取消录音');
      else if (!native)
        report(e, baseProblem || e.i >= slots ? 'target' : 'pitch',
          baseProblem || (e.i >= slots ? '这个游戏版本没有这种乐器的方块' : '超出原版音域（25 个音）'),
          '换一个能扩展音域的模式，或改游戏版本');
      else keepVanilla();
      return;
    }
    const request = recordingRequest(n);
    const candidates = samples.get(voice);
    const chosen = selectRecording(candidates, e.i, request);
    if (chosen.kind === 'legacy') {
      const { sample } = selectSample(candidates, e.i, e.midi);
      // A recording the player picked for this voice is never swapped for the original sound.
      // Unpitched recordings play at their own speed for every key, as in the score preview.
      // The game sound is as loud as it gets, so only softer notes have to leave it.
      if (route === 'auto' && native && !sample && e.level === undefined) {
        keepVanilla();
        return;
      }
      if (sample && !sample.ogg) {
        report(e, 'sample', '自定义录音缺少 OGG 文件', '重新导入这段录音，或改用游戏原声');
      } else if (route === 'head') pendingHeads.push(e);
      else byVoice[e.i].push(e);
      return;
    }
    const sample = chosen.sample;
    if (chosen.kind !== 'recording' || !sample?.layer || !sample.original ||
        !sample.ogg || !/^[0-9a-f]{64}$/.test(sample.sha256 ?? '')) {
      report(e, 'recording-missing', chosen.diagnostic ?? '没有可用的原始录音',
        '补一段匹配的录音');
      return;
    }
    const hash = sample.sha256;
    e.recording = { key: sampleKey(sample), sha256: hash, layer: sample.layer };
    // Natural takes ring out: the written length was not part of the match.
    e.durationMs = sample.layer.durationMs && request.durationMs;
    e.sampleTarget = e.midi;
    if (e.durationMs !== undefined && sample.recordedDurationMs !== undefined &&
        (q.buildRelease !== 'exact' || sample.recordedDurationMs < e.durationMs) &&
        Math.round(sample.recordedDurationMs) !== e.durationMs) {
      const { reason, advice } = recordingLength(sample.recordedDurationMs, e.durationMs);
      report(e, 'recording-tail', reason, advice, 'warning');
    }
    const pitches = recordingPitches.get(hash) ?? new Set<number>();
    pitches.add(e.midi);
    recordingPitches.set(hash, pitches);
    const canFade = route !== 'base' && allowHeads && !headProblem;
    // The optional fade needs a head. A natural take without one simply rings out.
    const exactHead = q.buildRelease === 'exact' && writtenTicks !== undefined &&
      Math.round(sample.recordedDurationMs) > writtenTicks * 100 && (canFade || !!sample.layer.durationMs);
    if (exactHead && (route === 'base' || !allowHeads)) {
      report(e, 'recording-release', '这段录音收不住尾音',
        '允许头颅后可以按时淡出，或让它自然结束');
    } else if (route === 'head' || exactHead) pendingHeads.push(e);
    else {
      const key = hash + levelSuffix(e.level);
      const group = recordings.get(key) ?? { i: e.i, key, notes: [] };
      group.i = Math.min(group.i, e.i);
      group.notes.push(e);
      recordings.set(key, group);
    }
  }

  // Allocate by written onsets across the audible score. Selecting a range or
  // expanding a tail changes the triggers returned, never the slot allocation.
  for (const [r, tr] of q.tracks.entries()) {
    if (!heard(r, q)) continue;
    for (const [c, clip] of tr.clips.entries())
      for (const [j, n] of clip.ns.entries())
        if (n.a !== 0 && n.t >= clip.a && n.t < clip.b) {
          if (selected.has(n.id)) paths.set(n.id, `$.tracks[${r}].clips[${c}].ns[${j}]`);
          inspect({ ...n, r }, n.tail && Math.max(1, Math.min(n.tail.ticks, clip.b - n.t)));
        }
  }
  for (const n of hits) if (!mapped.has(n.id)) inspect(n, n.tail?.ticks);

  const validRecordingSource = (e: SoundEvent) => {
    if (!e.recording || recordingPitches.get(e.recording.sha256).size === 1) return true;
    report(e, 'recording-source', '同一段录音被标成了不同音高', '核对这段录音的音高');
    return false;
  };
  const groups = [...recordings.values()].filter((g) => g.notes.filter(validRecordingSource).length);
  for (const { i, notes, level } of byLevel(byVoice)) {
    const bandsFor = (notes: SoundEvent[]) =>
      partitionBands(q, i, [...new Set(notes.map((e) => e.midi))].sort((a, b) => a - b));
    const mandatory = notes.filter((e) => e.requestedRoute === 'base');
    const optional = notes.filter((e) => e.requestedRoute !== 'base');
    const bands = bandsFor(mandatory);
    const own = bands.map((band): SlotGroup => ({ i, key: band.keys[0] + levelSuffix(level), notes: [], band }));
    const uncovered = new Map<number, SoundEvent[]>();
    for (const e of [...mandatory, ...optional]) {
      const group = own.find(({ band }) => band.keys.includes(e.midi) ||
        (!band.unpitched && e.k - band.shift >= 0 && e.k - band.shift <= 24 &&
          !selectSample(samples.get(voices[i].id), i, e.midi).sample?.unpitched));
      if (group) group.notes.push(e);
      else {
        if (!uncovered.has(e.midi)) uncovered.set(e.midi, []);
        uncovered.get(e.midi).push(e);
      }
    }
    for (const band of bandsFor([...uncovered.values()].map(([first]) => first)))
      own.push({ i, key: band.keys[0] + levelSuffix(level), band, notes: band.keys.flatMap((k) => uncovered.get(k)) });
    groups.push(...own.filter((g) => g.notes.length));
  }
  const required = (g: SlotGroup) => g.notes.some((e) => e.requestedRoute === 'base');
  groups.sort((a, b) =>
    Number(required(b)) - Number(required(a)) || b.notes.length - a.notes.length ||
    a.i - b.i || a.key.localeCompare(b.key, 'en'));
  const { available, assigned, remaining } = allocateRecordingSlots(groups, baseProblem ? 0 : slots, reserved);
  for (const [j, group] of groups.entries()) {
    const slot = assigned[j];
    for (const e of group.notes) {
      if (slot < 0) {
        if (e.requestedRoute !== 'base' && allowHeads) pendingHeads.push(e);
        else report(e, baseProblem ? 'base-target' : 'slots',
          baseProblem || '没有空闲的底座方块了',
          '腾出底座方块，或允许头颅');
      } else {
        const band = group.band;
        const shift = band?.shift ?? 0;
        Object.assign(e, {
          route: 'base', head: false, slot, clicks: !band || band.unpitched ? 12 : e.k - shift,
          shift, sampleTarget: band?.target ?? e.midi, event: 'block.note_block.' + voices[slot].id,
          ...(band?.unpitched ? { unpitched: true } : {}),
        });
      }
    }
  }
  for (const e of pendingHeads) if (validRecordingSource(e)) markHead(e);
  const events = hits.map((n) => ({ ...mapped.get(n.id), t: n.t }));
  const stats = { vanilla: 0, bases: 0, heads: 0, unassigned: 0 };
  for (const e of events) {
    if (e.route === 'vanilla') stats.vanilla++;
    else if (e.route === 'base') stats.bases++;
    else if (e.route === 'head') stats.heads++;
    else stats.unassigned++;
  }
  const firstPacked = events.find((e) => e.event && !e.vanilla);
  if (firstPacked)
    report(firstPacked, 'pack', '要配套资源包才能听到这些声音', '进游戏时一起启用资源包', 'warning');
  const plan: SoundPlan = {
    range: rangeForScheme(scheme), soundScheme: scheme, events, issues, stats,
    allocation: {
      available, remaining,
      used: assigned.filter((slot) => slot >= 0).sort((a, b) => a - b),
      recordings: new Set(events.flatMap((e) => e.recording && e.event ? [e.recording.sha256] : [])).size,
      heads: new Set(events.filter((e) => e.head).map((e) => e.event)).size,
    },
  };
  return { plan, unplaced: [...mapped.values()].filter((e) => !e.event).length };
}

function mapRecordings(
  q: CircuitProject,
  hits: Trigger[],
  plan: SoundPlan,
  slots: number,
  report: (e: SoundEvent, code: string, text: string, level?: CircuitIssue['level']) => void,
) {
  const allHeads = plan.range === 'heads';
  const reserved = new Set<number>();
  const groups = new Map<string, { i: number; hash: string; level?: number; notes: SoundEvent[] }>();
  const declaredPitch = new Map<string, number>();
  const inconsistent = new Set<string>();
  const approximation = new Set<number>();
  const unavailable = new Set<number>();
  const samples = samplesByVoice(q.samples);
  for (const [j, e] of plan.events.entries()) {
    const request = recordingRequest(hits[j]);
    const voice = voices[e.i].id;
    const candidates = samples.get(voice);
    const selected = selectRecording(candidates, e.i, request);
    const visibleSlot = e.i < slots ? e.i : 0;
    if (selected.kind === 'legacy') {
      if (allHeads) {
        Object.assign(e, {
          head: true,
          slot: visibleSlot,
          clicks: 0,
          event: 'note.' + voice + '.' + e.midi + levelSuffix(e.level),
          sampleTarget: e.midi,
          shift: e.k - 12,
        });
        if (!approximation.has(e.i)) {
          approximation.add(e.i);
          report(e, 'recording-legacy', '这种乐器沿用旧的头颅声音，可能是移调或合成的', 'warning');
        }
      } else if (e.i >= slots || e.k < 0 || e.k > 24) {
        report(e, 'recording-missing', '没有匹配的录音，也超出了游戏原声的范围');
      } else {
        reserved.add(e.i);
        Object.assign(e, {
          head: false,
          vanilla: true,
          slot: e.i,
          clicks: e.k,
          event: 'block.note_block.' + voice,
        });
        if (candidates?.length && !approximation.has(e.i)) {
          approximation.add(e.i);
          report(e, 'recording-legacy', '这种乐器沿用游戏原声，旧录音不会用上', 'warning');
        }
      }
      continue;
    }
    const sample = selected.sample;
    if (
      selected.kind !== 'recording' ||
      !sample?.layer ||
      !sample.original ||
      !sample.ogg ||
      !/^[0-9a-f]{64}$/.test(sample.sha256 ?? '')
    ) {
      report(e, 'recording-missing', selected.diagnostic ?? '没有可用的原始录音');
      continue;
    }
    e.recording = { key: sampleKey(sample), sha256: sample.sha256, layer: sample.layer };
    // Natural takes ring out: the written length was not part of the match.
    e.durationMs = sample.layer.durationMs && request.durationMs;
    e.sampleTarget = e.midi;
    if (declaredPitch.has(sample.sha256) && declaredPitch.get(sample.sha256) !== e.midi)
      inconsistent.add(sample.sha256);
    declaredPitch.set(sample.sha256, e.midi);
    if (e.durationMs !== undefined && sample.recordedDurationMs !== undefined && Math.round(sample.recordedDurationMs) !== e.durationMs) {
      const { reason, advice } = recordingLength(sample.recordedDurationMs, e.durationMs);
      report(e, 'recording-tail', `${reason}。${advice}`, 'warning');
    }
  }
  const headProblem = plan.soundMode === 'hybrid' ? rangeError('heads', q.gameVersion) : '';
  const group = () => {
    groups.clear();
    for (const e of plan.events) {
      if (!e.recording) continue;
      const key = e.recording.sha256 + levelSuffix(e.level);
      const own = groups.get(key) ?? { i: e.i, hash: e.recording.sha256, level: e.level, notes: [] };
      own.i = Math.min(own.i, e.i);
      own.notes.push(e);
      groups.set(key, own);
    }
  };
  group();
  const headsLeft = allHeads || (plan.soundMode === 'hybrid' && !headProblem);
  if (!headsLeft && groups.size > slots - reserved.size) {
    for (const e of plan.events) delete e.level;
    group();
  }

  const ordered = [...groups.values()].sort(
    (a, b) => b.notes.length - a.notes.length || a.i - b.i || a.hash.localeCompare(b.hash) ||
      (b.level ?? 1) - (a.level ?? 1),
  ).filter(({ hash, notes }) => {
    if (!inconsistent.has(hash)) return true;
    for (const e of notes)
      report(e, 'recording-source', '同一段录音被标成了不同音高，核对这段录音的音高');
    return false;
  });
  const { available, assigned, remaining } = allocateRecordingSlots(
    allHeads ? [] : ordered,
    allHeads ? 0 : slots,
    reserved,
  );
  for (const [j, { hash, level, notes }] of ordered.entries()) {
    const base = assigned[j] ?? -1;
    const head = allHeads || (base < 0 && plan.soundMode === 'hybrid' && !headProblem);
    for (const e of notes) {
      const slot = head ? (e.i < slots ? e.i : 0) : base;
      if (slot < 0) {
        report(e, headProblem ? 'recording-target' : 'recording-slots', headProblem || '没有空闲的底座方块放这段录音，腾出底座或允许头颅');
        continue;
      }
      const event = head
        ? 'note.' + voices[e.i].id + '.recording.' + hash + levelSuffix(level)
        : 'block.note_block.' + voices[slot].id;
      Object.assign(e, { slot, head, clicks: head ? 0 : 12, event });
      if (head && e.i >= slots && !unavailable.has(e.i)) {
        unavailable.add(e.i);
        report(e, 'base', '这个版本没有这种乐器的方块，用泥土代替', 'warning');
      }
    }
  }
  plan.allocation = {
    available,
    remaining,
    used: assigned.filter((slot) => slot >= 0).sort((a, b) => a - b),
    recordings: ordered.length,
    heads: new Set(plan.events.filter((e) => e.head).map((e) => e.event)).size,
  };
  if (plan.events.some((e) => e.event && !e.vanilla))
    report(plan.events[0], 'pack', '要配套资源包才能听到这些声音，资源包会替换整个存档里这些方块的声音', 'warning');
}

export type TrackBand = {
  i: number;
  slot: number;
  min: number;
  max: number;
  heads: boolean;
  count: number;
};
type Silent = { r: number; t: number; noteId: string; code: string; message: string };
/** Notes the exported song will not play, in time order, each with its one player sentence. */
export function silentSounds(map: { byId: Map<string, SoundEvent>; issues: SoundIssue[] }): Silent[] {
  const errors = new Map<string, SoundIssue>();
  let general: SoundIssue | undefined;
  for (const issue of map.issues) {
    if (issue.level !== 'error') continue;
    if (issue.noteId && !errors.has(issue.noteId)) errors.set(issue.noteId, issue);
    // Version or scheme problems are reported once but silence every unmapped note.
    if (!issue.path?.startsWith('$.tracks')) general ??= issue;
  }
  const out: Silent[] = [];
  for (const e of map.byId.values()) {
    if (e.event) continue;
    const issue = errors.get(e.noteId) ?? general;
    out.push({ r: e.r, t: e.t, noteId: e.noteId, code: issue?.code ?? 'unassigned',
      message: issue?.message ?? '这个音还没有地方发声' });
  }
  return out.sort((a, b) => a.t - b.t || a.r - b.r);
}
type TrackMap = Pick<SoundPlan, 'soundMode' | 'allocation' | 'soundScheme' | 'stats'> & {
  range: SoundRange;
  byId: Map<string, SoundEvent>;
  tracks: TrackBand[][];
  issues: SoundIssue[];
};
const cache = new WeakMap<CircuitProject, { keys: unknown[]; result: TrackMap }>();

// A complete-song allocation needs each audible onset once. Automatic pulses
// repeat exactly that voice and key, so no tail expansion, wiring or blocks here.
export function trackSounds(q: CircuitProject & { revision?: string }): TrackMap {
  const keys = [q.revision, q.tracks, q.samples, q.gameVersion, q.buildRange, q.buildSoundMode,
    q.buildSoundScheme, q.buildRelease];
  const saved = cache.get(q);
  if (q.revision && saved && keys.every((key, j) => key === saved.keys[j])) return saved.result;
  const hits: Trigger[] = [];
  for (const [r, tr] of q.tracks.entries())
    if (heard(r, q))
      for (const c of tr.clips)
        for (const n of c.ns) if (n.a !== 0 && n.t >= c.a && n.t < c.b) hits.push({ ...n, r });
  const { events, issues, range, soundMode, allocation, soundScheme, stats } = mapSounds(q, q.buildRange ?? 'vanilla', hits,
    q.buildRange === 'vanilla' ? 'legacy' : q.buildSoundMode);
  const byId = new Map<string, SoundEvent>();
  const groups = q.tracks.map(() => new Map<string, TrackBand>());
  for (const e of events) {
    byId.set(e.noteId, e);
    const { i, slot, midi, r } = e;
    const heads = e.head ?? (!soundScheme && range === 'heads');
    const key = i + '/' + slot + '/' + heads;
    const band = groups[r].get(key) ?? {
      i,
      slot,
      min: midi,
      max: midi,
      heads,
      count: 0,
    };
    band.count++;
    band.min = Math.min(band.min, midi);
    band.max = Math.max(band.max, midi);
    groups[r].set(key, band);
  }
  const tracks = groups.map((g) => [...g.values()].sort((a, b) => a.min - b.min));
  const result = { range, soundMode, allocation, tracks, byId, issues, soundScheme, stats };
  if (q.revision) cache.set(q, { keys, result });
  return result;
}
