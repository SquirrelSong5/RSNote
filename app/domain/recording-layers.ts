import { voices } from './catalog.js';
import { selectSample } from './multisample.ts';
import { midi, pitchName } from './pitch.ts';

const articulations = new Map([
  ['natural', '自然奏法'], ['legacy', '旧模式'],
  ['pizz', '拨弦'], ['pizzicato', '拨弦'], ['staccato', '断奏'],
  ['sustain', '持续音'], ['legato', '连奏'], ['tremolo', '震音'],
]);

export function articulationLabel(value: string) {
  return articulations.get(value.toLowerCase()) ?? value;
}
const seconds = (ms: number) => +(ms / 1000).toFixed(2) + ' 秒';

type Range = [number, number];
export type RecordingLayer = {
  articulation: string;
  velocity: Range;
  durationMs?: Range;
  source: string;
};
export type RecordingRequest = {
  pitch: number;
  velocity: number;
  articulation?: string;
  durationMs?: number;
};
type Entry = { id?: string; root?: number; unpitched?: boolean; layer?: RecordingLayer };
type Note = {
  i: number;
  k: number;
  a: number;
  articulation?: string;
  tail?: { kind?: string; ticks: number };
};

type Score = {
  samples?: Entry[];
  tracks: { clips: { a: number; b: number; ns: (Note & { t: number })[] }[] }[];
};

// Match the monitor's visible, positive-velocity notes. Do not expand legacy tails.
export function recordingWarnings(p: Score, start = 0, end = Infinity, track?: number) {
  const tracks: { track: number; missing: number; firstTick: number; message: string }[] = [];
  for (const [index, tr] of p.tracks.entries()) {
    if (track && index + 1 !== track) continue;
    let missing = 0, firstTick = Infinity, message = '';
    for (const { n, diagnostic } of missingRecordingNotes(p, index, start, end)) {
      missing++;
      if (n.t < firstTick) {
        firstTick = n.t;
        message = diagnostic;
      }
    }
    if (missing) tracks.push({ track: index + 1, missing, firstTick, message });
  }
  return tracks.length ? { missingRecordings: tracks } : {};
}

/** Visible notes of one track whose requested recording layer does not exist. */
export function missingRecordingNotes<N extends Note & { t: number }>(
  p: { samples?: Entry[]; tracks: { clips: { a: number; b: number; ns: N[] }[] }[] },
  index: number, start = 0, end = Infinity) {
  const layers = new Map<string, Entry[]>();
  for (const sample of p.samples ?? []) {
    if (!sample.layer) continue;
    if (!layers.has(sample.id)) layers.set(sample.id, []);
    layers.get(sample.id).push(sample);
  }
  const out: { n: N; diagnostic: string }[] = [];
  for (const c of p.tracks[index].clips) for (const n of c.ns) {
    if (n.a === 0 || n.t < c.a || n.t >= c.b || n.t < start || n.t >= end) continue;
    const bank = layers.get(voices[n.i]?.id);
    if (!bank && !n.articulation && n.tail?.kind !== 'recording') continue;
    const request = recordingRequest(n);
    if (!usesRecording(bank, n.i, request.articulation)) continue;
    const match = selectRecording(bank, n.i, request);
    if (match.kind === 'missing') out.push({ n, diagnostic: match.diagnostic });
  }
  return out;
}

export function validArticulation(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,47}$/u.test(value) &&
    value === value.trim()
  );
}

function validRange(value: unknown, min: number, max: number): value is Range {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((n) => Number.isFinite(n) && n >= min && n <= max) &&
    value[0] <= value[1]
  );
}

export function validRecordingLayer(value: unknown): value is RecordingLayer {
  if (!value || typeof value !== 'object') return false;
  const { articulation, velocity, durationMs, source } = value as RecordingLayer;
  return (
    validArticulation(articulation) &&
    articulation !== 'legacy' &&
    validRange(velocity, 0, 1) &&
    (durationMs === undefined || validRange(durationMs, 1, 600000)) &&
    typeof source === 'string' &&
    !!source.trim() &&
    source.length <= 512 &&
    !/[\x00-\x1f]/.test(source)
  );
}

export function recordingRequest(n: Note): RecordingRequest {
  return {
    pitch: midi(n.k, n.i),
    velocity: n.a,
    articulation: n.articulation ?? (n.tail?.kind === 'recording' ? 'natural' : undefined),
    durationMs: n.tail === undefined ? undefined : n.tail.ticks * 100,
  };
}

// Only a take recorded for a written length can miss it. Natural takes are meant to ring out.
export function recordingTail({ pitch, durationMs }: RecordingRequest, actualMs: number, layer: RecordingLayer) {
  if (!layer.durationMs || durationMs === undefined || !Number.isFinite(actualMs) || Math.round(actualMs) === durationMs)
    return undefined;
  return `${pitchName(pitch)} 的录音长 ${seconds(actualMs)}，谱面写了 ${seconds(durationMs)}，按录音原样收尾`;
}

const contains = ([min, max]: Range, value: number) => min <= value && value <= max;
const width = ([min, max]: Range) => max - min;
const middle = ([min, max]: Range) => (min + max) / 2;

export function usesRecording(
  samples: readonly Entry[] | undefined,
  i: number,
  articulation?: string,
) {
  return (
    articulation !== 'legacy' &&
    (articulation !== undefined || !!samples?.some((s) => s.id === voices[i].id && s.layer))
  );
}

export function selectRecording<T extends Entry>(
  samples: readonly T[] | undefined,
  i: number,
  { pitch, velocity, articulation, durationMs }: RecordingRequest,
) {
  const entries = samples ?? [];
  if (!usesRecording(entries, i, articulation)) {
    const result = selectSample(entries, i, pitch);
    return { ...result, legacyKind: result.kind, kind: 'legacy' as const, diagnostic: undefined };
  }
  const technique = articulation ?? 'natural';
  const pitched = entries.filter(
    (s) => s.id === voices[i].id && s.layer && s.root === pitch && !s.unpitched,
  );
  const performed = pitched.filter((s) => s.layer.articulation === technique);
  const played = performed.filter((s) => contains(s.layer.velocity, velocity));
  // A take made for this length wins. Otherwise the natural take rings out once, unchanged.
  const fitted = durationMs === undefined ? []
    : played.filter(({ layer }) => layer.durationMs && contains(layer.durationMs, durationMs));
  const matched = fitted.length ? fitted : played.filter(({ layer }) => !layer.durationMs);
  matched.sort(
    ({ layer: a }, { layer: b }) =>
      width(a.velocity) - width(b.velocity) ||
      Math.abs(middle(a.velocity) - velocity) - Math.abs(middle(b.velocity) - velocity) ||
      (a.durationMs && b.durationMs
        ? width(a.durationMs) - width(b.durationMs) ||
          Math.abs(middle(a.durationMs) - durationMs) - Math.abs(middle(b.durationMs) - durationMs)
        : 0) ||
      a.velocity[0] - b.velocity[0] ||
      (a.durationMs?.[0] ?? 0) - (b.durationMs?.[0] ?? 0),
  );
  if (matched[0])
    return {
      kind: 'recording' as const,
      sample: matched[0],
      root: pitch,
      shift: 0,
      diagnostic: undefined,
    };
  // One player sentence. Structured callers already hold the voice, pitch and request.
  const name = voices[i].name + ' ' + pitchName(pitch);
  const style = '「' + articulationLabel(technique) + '」';
  const diagnostic = !pitched.length
    ? `${name} 没有这个音高的录音`
    : !performed.length
      ? `${name} 没有${style}的录音`
      : !played.length
        ? `${name} ${style}的录音不含力度 ${Math.round(velocity * 100)}%`
        : durationMs === undefined
          ? `${name} ${style}缺一段自然收尾的录音`
          : `${name} ${style}没有长约 ${seconds(durationMs)}的录音`;
  return {
    kind: 'missing' as const,
    sample: undefined,
    root: pitch,
    shift: 0,
    diagnostic,
  };
}
