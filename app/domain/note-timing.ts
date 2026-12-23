import { voices } from './catalog.js';
import { pitchName } from './pitch.ts';
import { sampleKey } from './multisample.ts';
import { planSounds, type SoundEvent, type SoundPlan, type SoundRange } from './sound-plan.ts';
import type { CircuitIssue, CircuitProject } from './circuit.ts';

// One RSNote tick is 0.1 s, which is two game ticks. Recordings always play at
// original speed and gain. "natural" keeps every recording to its own end.
// "exact" ends a recording at the written length with a short linear release,
// but only where the note has its own sound event (a player head). Note-block
// base events are shared by every note of that base, so pure redstone cannot
// stop one of them without also stopping the others.
export const tickMs = 100;
export const gameTicksPerTick = 2;
export const releaseFadeMs = 25;
export const releaseModes = ['natural', 'exact'] as const;
export type ReleaseMode = (typeof releaseModes)[number];
export const timingFormat = 'RSNote-timing-1';
/** Common OpenAL builds give Minecraft about 247 static voices. Not measured in game. */
export const voiceBudget = 247;

export type TimingRelease = 'natural' | 'variant' | 'unreleasable';
export type TimingNote = {
  noteId: string;
  r: number;
  i: number;
  voice: string;
  midi: number;
  t: number;
  /** Written length in RSNote ticks; undefined means the note asks for the natural tail. */
  writtenTicks?: number;
  writtenMs?: number;
  recording?: { key: string; sha256: string; recordedMs?: number; window?: [number, number] };
  head: boolean;
  event: string;
  level?: number;
  release: TimingRelease;
  /** How long this note actually sounds, in ms. Undefined when the length is unknown. */
  soundingMs?: number;
  overflowMs: number;
  gapMs: number;
  /** Other notes on the same voice and pitch that sound at the same time. */
  sameKey: string[];
};
export type TimingIssue = {
  level: 'info' | 'warning' | 'error';
  code: string;
  noteId?: string;
  t?: number;
  r?: number;
  message: string;
};
export type TimingReport = {
  release: ReleaseMode;
  range: SoundRange;
  notes: TimingNote[];
  issues: TimingIssue[];
  summary: {
    notes: number;
    recordings: number;
    natural: number;
    variant: number;
    unreleasable: number;
    overflow: number;
    gap: number;
    sameKey: number;
    peakVoices: number;
    releaseEvents: number;
  };
};

export const validRelease = (value: unknown): value is ReleaseMode =>
  releaseModes.includes(value as ReleaseMode);

export function releaseEvent(event: string, ms: number) {
  return event + '.release.' + ms;
}

/** Gain at frame j for a recording that must end at `ms`. 1 before the release, 0 after. */
export function releaseGain(j: number, sampleRate: number, ms: number, fadeMs = releaseFadeMs) {
  const end = (ms * sampleRate) / 1000;
  const fade = Math.max(1, (Math.min(fadeMs, ms / 2) * sampleRate) / 1000);
  if (j >= end) return 0;
  return Math.min(1, (end - j) / fade);
}

/** Original-speed copy that ends at `ms` with a linear release. Never longer than the source. */
export function releaseVariant(data: Float32Array, sampleRate: number, ms: number) {
  const length = Math.min(data.length, Math.ceil((ms * sampleRate) / 1000));
  const out = new Float32Array(length);
  for (let j = 0; j < length; j++) out[j] = data[j] * releaseGain(j, sampleRate, ms);
  return out;
}

// Track and tick stay in the structured r and t fields, not in the sentence.
const name = (e: Pick<SoundEvent, 'i' | 'midi' | 't' | 'r'>) =>
  voices[e.i].name + ' ' + pitchName(e.midi) + '：';

function samplesByKey(q: CircuitProject) {
  return new Map((q.samples ?? []).filter((s) => s.layer).map((s) => [sampleKey(s), s]));
}

function writtenOf(q: CircuitProject) {
  const out = new Map<string, number | undefined>();
  for (const tr of q.tracks)
    for (const c of tr.clips)
      for (const n of c.ns)
        if (n.t >= c.a && n.t < c.b)
          out.set(n.id, n.tail === undefined ? undefined : Math.max(1, Math.min(n.tail.ticks, c.b - n.t)));
  return out;
}

// The written length only counts inside the clip. A clip edge acts as the
// written release, matching how the editor trims tails on a cut.
export function timingFor(
  q: CircuitProject,
  events: SoundEvent[],
  range: SoundRange,
  release: ReleaseMode = 'natural',
): TimingReport {
  const recordings = samplesByKey(q);
  const written = writtenOf(q);
  const notes: TimingNote[] = [];
  const issues: TimingIssue[] = [];
  const issue = (e: SoundEvent, level: TimingIssue['level'], code: string, text: string) =>
    issues.push({ level, code, noteId: e.noteId, t: e.t, r: e.r, message: name(e) + text });
  for (const e of events) {
    if (!e.event) continue;
    const writtenTicks = written.get(e.noteId);
    const writtenMs = writtenTicks === undefined ? undefined : writtenTicks * tickMs;
    const head = !!(e.head ?? range === 'heads');
    const sample = e.recording && recordings.get(e.recording.key);
    const recordedMs = sample?.recordedDurationMs === undefined ? undefined : Math.round(sample.recordedDurationMs);
    const note: TimingNote = {
      noteId: e.noteId,
      r: e.r,
      i: e.i,
      voice: voices[e.i].id,
      midi: e.midi,
      t: e.t,
      writtenTicks,
      writtenMs,
      ...(e.recording
        ? {
            recording: {
              key: e.recording.key,
              sha256: e.recording.sha256,
              recordedMs,
              ...(e.recording.layer.durationMs ? { window: [...e.recording.layer.durationMs] as [number, number] } : {}),
            },
          }
        : {}),
      head,
      event: e.event,
      ...(e.level === undefined ? {} : { level: e.level }),
      release: 'natural',
      soundingMs: recordedMs,
      overflowMs: 0,
      gapMs: 0,
      sameKey: [],
    };
    notes.push(note);
    if (!e.recording) {
      if (writtenMs !== undefined && release === 'exact')
        issue(e, 'info', 'timing-legacy', '非实录音色由原版或移调采样发声，按刻收音不适用，保留原有延音方式。');
      continue;
    }
    if (recordedMs === undefined) {
      issue(e, 'warning', 'timing-unknown', '录音缺少实测时长，无法核对音尾。');
      continue;
    }
    if (writtenMs === undefined) continue;
    if (recordedMs < writtenMs) {
      note.gapMs = writtenMs - recordedMs;
      issue(e, 'warning', 'timing-short',
        `录音 ${recordedMs} ms 早于谱面 ${writtenMs} ms 结束，保留自然衰减，不拉伸、不循环、不补触发。`);
      continue;
    }
    if (recordedMs === writtenMs) continue;
    note.overflowMs = recordedMs - writtenMs;
    if (release === 'natural') {
      issue(e, 'info', 'timing-overflow', `录音 ${recordedMs} ms，超出谱面 ${note.overflowMs} ms，保留自然原音。`);
      continue;
    }
    if (!head) {
      note.release = 'unreleasable';
      issue(e, 'warning', 'timing-base',
        `底座事件 ${e.event} 由同一底座的所有音共用，纯红石无法单独收音，保留自然原音 ${recordedMs} ms。改用头颅方案可按刻收音。`);
      continue;
    }
    note.release = 'variant';
    note.soundingMs = writtenMs;
  }
  // Same voice and pitch, sounding at the same time. Each playback is its own
  // instance in game, so a prerendered release never cuts a neighbour.
  const byKey = new Map<string, TimingNote[]>();
  for (const n of notes) {
    const key = n.voice + '/' + n.midi;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(n);
  }
  let sameKey = 0;
  for (const group of byKey.values()) {
    group.sort((a, b) => a.t - b.t);
    for (let a = 0; a < group.length; a++)
      for (let b = a + 1; b < group.length; b++) {
        const x = group[a], y = group[b];
        if (x.soundingMs === undefined || y.t * tickMs >= x.t * tickMs + x.soundingMs) continue;
        x.sameKey.push(y.noteId);
        y.sameKey.push(x.noteId);
        sameKey++;
        if (x.t === y.t && x.writtenMs !== y.writtenMs && release === 'exact' && (x.release !== 'variant' || y.release !== 'variant'))
          issues.push({
            level: 'warning',
            code: 'timing-same-key',
            noteId: y.noteId,
            t: y.t,
            r: y.r,
            message: name({ ...y, midi: y.midi }) + '同刻同音不同时值，共用事件无法分别收音，均保留自然原音。',
          });
      }
  }
  const edges: [number, number][] = [];
  for (const n of notes) {
    if (n.soundingMs === undefined) continue;
    edges.push([n.t * tickMs, 1], [n.t * tickMs + n.soundingMs, -1]);
  }
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let live = 0, peakVoices = 0;
  for (const [, d] of edges) peakVoices = Math.max(peakVoices, (live += d));
  if (peakVoices > voiceBudget)
    issues.push({
      level: 'warning',
      code: 'timing-voices',
      message: `同时发声最多 ${peakVoices} 个，超过常见客户端约 ${voiceBudget} 个的估计上限，较早的声音可能被丢弃。此值未经游戏实测。`,
    });
  const releaseEvents = new Set(
    notes.filter((n) => n.release === 'variant').map((n) => releaseEvent(n.event, n.writtenMs)),
  ).size;
  return {
    release,
    range,
    notes,
    issues,
    summary: {
      notes: notes.length,
      recordings: notes.filter((n) => n.recording).length,
      natural: notes.filter((n) => n.release === 'natural').length,
      variant: notes.filter((n) => n.release === 'variant').length,
      unreleasable: notes.filter((n) => n.release === 'unreleasable').length,
      overflow: notes.filter((n) => n.overflowMs > 0).length,
      gap: notes.filter((n) => n.gapMs > 0).length,
      sameKey,
      peakVoices,
      releaseEvents,
    },
  };
}

export function inspectTiming(
  q: CircuitProject & { buildRelease?: ReleaseMode },
  { range = q.buildRange, release = q.buildRelease ?? 'natural', start = 0, end = Infinity }:
    { range?: SoundRange; release?: ReleaseMode; start?: number; end?: number } = {},
) {
  const plan = planSounds(q, { range, start, end, mode: 'natural' });
  const report = timingFor(q, plan.events, plan.range, release);
  return { plan, report };
}

/**
 * Rename exact-release head events in place. Blocks share these event objects,
 * so the structure and the pack both see the release event. Returns the report.
 */
export function applyRelease(
  q: CircuitProject & { buildRelease?: ReleaseMode },
  sounds: SoundPlan,
  issues: CircuitIssue[] = sounds.issues,
) {
  const release = q.buildRelease ?? 'natural';
  const report = timingFor(q, sounds.events, sounds.range, release);
  if (release !== 'exact') return report;
  const byId = new Map(report.notes.map((n) => [n.noteId + '@' + n.t, n]));
  const handled = new Set<string>();
  for (const e of sounds.events) {
    const n = byId.get(e.noteId + '@' + e.t);
    if (n?.release !== 'variant') continue;
    e.release = { ms: n.writtenMs, fadeMs: releaseFadeMs };
    e.event = releaseEvent(e.event, n.writtenMs);
    handled.add(e.noteId + '@' + e.t);
  }
  const keep = (x: CircuitIssue) => !(x.code === 'recording-tail' && handled.has(x.noteId + '@' + x.t));
  for (const list of new Set([sounds.issues, issues])) {
    const kept = list.filter(keep);
    list.length = 0;
    list.push(...kept);
  }
  for (const x of report.issues)
    if (x.level !== 'info' && x.code !== 'timing-short')
      issues.push({ level: 'warning', code: x.code, t: x.t, r: x.r, noteId: x.noteId, path: '$.buildRelease', message: x.message });
  return report;
}

/**
 * Independent timing data for an external tool. Onsets and releases are in game
 * ticks from the score origin. A stop command is only marked safe when no other
 * instance of the same sound event is still sounding at that moment.
 */
export function timingHandoff(report: TimingReport, q: { name: string; gameVersion?: string }) {
  const notes = report.notes.filter((n) => n.recording);
  const namespace = (n: TimingNote) => (n.head ? 'rsnote:' : 'minecraft:');
  return {
    format: timingFormat,
    name: q.name,
    gameVersion: q.gameVersion,
    range: report.range,
    release: report.release,
    tickMs,
    gameTicksPerTick,
    fadeMs: releaseFadeMs,
    notes: notes.map((n) => {
      const event = n.release === 'variant' ? releaseEvent(n.event, n.writtenMs) : n.event;
      const end = n.writtenMs === undefined ? undefined : n.t * tickMs + n.writtenMs;
      const shared = n.writtenMs === undefined ? [] : notes.filter((m) =>
        m !== n && m.event === n.event && m.release !== 'variant' && m.soundingMs !== undefined &&
        m.t * tickMs <= end && m.t * tickMs + m.soundingMs > end);
      const needsStop = n.release !== 'variant' && n.overflowMs > 0;
      return {
        noteId: n.noteId,
        track: n.r + 1,
        voice: n.voice,
        midi: n.midi,
        onsetTick: n.t,
        onsetGameTick: n.t * gameTicksPerTick,
        writtenMs: n.writtenMs ?? null,
        recordedMs: n.recording?.recordedMs ?? null,
        releaseGameTick: end === undefined ? null : Math.round(end / 50),
        event: namespace(n) + event,
        release: n.release,
        stop: needsStop
          ? {
              command: 'stopsound @a record ' + namespace(n) + n.event,
              safe: !shared.length,
              ...(shared.length ? { wouldAlsoStop: shared.map((m) => m.noteId) } : {}),
            }
          : null,
      };
    }),
  };
}
