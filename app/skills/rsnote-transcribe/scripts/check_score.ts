// Optional read-only diagnostics. Node 24+, no npm packages.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

type Hit = { t: number; r: number; i: number; k: number; a: number };
type Note = Hit & {
  source?: {
    format: string;
    midi: number;
    time: number;
    ch?: number;
    key?: number;
    duration?: number;
  };
};
type Track = { index: number; name: string; aux?: boolean };
const low: Record<string, number> = {
  bass: 30,
  didgeridoo: 30,
  guitar: 42,
  harp: 54,
  pling: 54,
  banjo: 54,
  bit: 54,
  iron_xylophone: 54,
  trumpet: 54,
  trumpet_exposed: 54,
  trumpet_weathered: 54,
  trumpet_oxidized: 54,
  flute: 66,
  cow_bell: 66,
  bell: 78,
  chime: 78,
  xylophone: 78,
};
function count<K>(keys: K[]) {
  const totals = new Map<K, number>();
  for (const key of keys) totals.set(key, (totals.get(key) ?? 0) + 1);
  return totals;
}
function intervals(ticks: number[]) {
  const times = [...new Set(ticks)].sort((a, b) => a - b);
  return times.slice(1).map((b, i) => [times[i], b, b - times[i]]);
}
function range(numbers: number[]) {
  if (!numbers.length) return null;
  return [numbers.reduce((a, b) => Math.min(a, b)), numbers.reduce((a, b) => Math.max(a, b))];
}
function inspectSource(notes: Note[], voices: string[]) {
  const mapped = notes.flatMap(({ t, i, k, source: s }) => {
    if (!s || !Number.isFinite(s.time) || !Number.isFinite(s.midi)) return [];
    const voice = voices[i],
      base = low[voice];
    const pitched = Number.isFinite(base) && s.ch !== 9;
    return [
      {
        t,
        voice,
        source: s.format,
        rawKey: s.key,
        duration: s.duration,
        sourceTick: s.time,
        deltaMs: Math.round((t - s.time) * 1000) / 10,
        original: pitched ? s.midi : null,
        current: pitched ? base + k : null,
        outside: pitched && (s.midi < base || s.midi > base + 24),
      },
    ];
  });
  const pitched = mapped.filter((n) => n.original !== null);
  const outside = pitched.filter((n) => n.outside);
  return {
    visibleNotes: notes.length,
    withSource: mapped.length,
    pitchedSources: pitched.length,
    sourceMidi: range(pitched.map((n) => n.original)),
    currentMidi: range(pitched.map((n) => n.current)),
    outsideCurrentVoice: outside.length,
    outsideExamples: outside.slice(0, 6),
    changedPitch: pitched.filter((n) => n.original !== n.current).length,
    largestOnsetDeltas: mapped
      .sort((a, b) => Math.abs(b.deltaMs) - Math.abs(a.deltaMs))
      .slice(0, 6),
  };
}
function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      start: { type: 'string', default: '0' },
      end: { type: 'string' },
      lead: { type: 'string' },
      build: { type: 'boolean' },
    },
  });
  if (positionals.length !== 1)
    throw Error('需要一个工程路径 [--start N --end N --lead N --build]');
  const file = resolve(positionals[0]);
  const start = Number(values.start),
    end = Number(values.end ?? 360000);
  if (
    !/^\d+$/.test(values.start) ||
    !/^\d+$/.test(values.end ?? '360000') ||
    start >= end ||
    end > 360000
  )
    throw Error('需要整数刻 0 ≤ start < end ≤ 360000');
  function read(...args: string[]) {
    const r = spawnSync('rsnote', [...args, '--json'], {
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 128 * 1024 * 1024,
    });
    if (r.error) throw r.error;
    if (r.status !== 0) throw Error(r.stderr.trim() || 'rsnote failed');
    return JSON.parse(r.stdout);
  }
  const { revision, bpm, tracks }: { revision: string; bpm: number; tracks: Track[] } = read(
    'inspect',
    file,
  );
  const lead = Number(values.lead);
  if (values.lead !== undefined && (!/^\d+$/.test(values.lead) || lead < 1 || lead > tracks.length))
    throw Error('主奏轨号从 1 开始，须在工程内');
  const bounds = ['--start', String(start), ...(values.end ? ['--end', values.end] : [])];
  const locked = [file, '--revision', revision, ...bounds];
  const raw: Hit[] = read('triggers', ...locked, '--audible');
  const hits = raw.filter((h) => h.a > 0);
  const byTrack = count(hits.map((h) => h.r + 1));
  const byTick = count(hits.map((h) => h.t));
  const peak = [...byTick.values()].reduce((a, b) => Math.max(a, b), 0);
  const groups = [...count(hits.map((h) => [h.t, h.i, h.k].join('/')))].filter(([, n]) => n > 1);
  const aux = tracks.reduce((n, t) => n + (t.aux ? (byTrack.get(t.index) ?? 0) : 0), 0);
  const melody = hits.filter((h) => h.r + 1 === lead).map((h) => h.t);
  const steps = intervals(melody);
  const detail = lead
    ? {
        track: lead,
        hits: melody.length,
        polyphonicTicks: [...count(melody)].filter(([, n]) => n > 1).slice(0, 6),
        oneTickPairs: steps.filter((p) => p[2] === 1).slice(0, 6),
        commonIntervals: [...count(steps.map((p) => p[2]))].sort((a, b) => b[1] - a[1]).slice(0, 6),
        ...inspectSource(
          read('inspect', ...locked, '--track', String(lead)).notes,
          read('voices').map((v: { id: string }) => v.id),
        ),
      }
    : undefined;
  const build = values.build
    ? read('build', 'materials', file, ...bounds, '--mode', 'full')
    : undefined;
  if ((build && build.revision !== revision) || read('inspect', file).revision !== revision)
    throw Error('工程版本已变化，请重读');
  console.log(
    JSON.stringify(
      {
        revision,
        bpm,
        range: [start, values.end ? end : null],
        audibleHits: hits.length,
        zeroVelocity: raw.length - hits.length,
        tracks: tracks.map((t) => ({
          track: t.index,
          name: t.name,
          hits: byTrack.get(t.index) ?? 0,
        })),
        auxHits: aux,
        auxPercent: hits.length ? (100 * aux) / hits.length : null,
        peak,
        peakTicks: [...byTick]
          .filter(([, n]) => n === peak)
          .slice(0, 6)
          .map(([t]) => t),
        gaps: intervals([...byTick.keys()])
          .sort((a, b) => b[2] - a[2])
          .slice(0, 6),
        sameVoiceKeyGroups: groups.length,
        sameVoiceKeyExamples: groups.slice(0, 6),
        lead: detail,
        build: build && {
          valid: build.valid,
          issues: build.issues,
          hits: build.hits,
          matches: build.hits === hits.length,
          materials: build.materials,
          blockCount: build.blockCount,
          size: build.size,
          routing: build.routing,
          layout: build.layout,
          width: build.width,
          support: build.support,
        },
      },
      null,
      2,
    ),
  );
}
try {
  main();
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
}
