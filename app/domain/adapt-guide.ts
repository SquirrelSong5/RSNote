import { track, groupNotes, note, midi, trackNotes } from './score.js';
import { fitPhrases, fold } from './adapt.ts';

import type { Score, ScoreNote, ScoreTrack } from './adapt.ts';
export interface Candidates {
  notes?: { t: number; midi: number; a?: number; confidence?: number }[];
  chords?: { t: number; keys: number[]; a?: number; confidence?: number }[];
}
export function guideTrack(input: unknown, voice = 0, mode = 'melody', threshold = 0): ScoreTrack {
  if (!Number.isInteger(voice) || voice < 0 || voice > 19) throw Error('音色无效');
  if (
    !['melody', 'chords'].includes(mode) ||
    !Number.isFinite(threshold) ||
    threshold < 0 ||
    threshold > 1
  )
    throw Error('参考类型或置信度无效');
  const data = input as Candidates;
  const rows: { t: number; midi?: number; keys?: number[]; a?: number; confidence?: number }[] =
    mode === 'melody' ? data?.notes : data?.chords;
  if (!Array.isArray(rows) || rows.length > 60000)
    throw Error('需要 notes 或 chords 数组，最多 60000 项');
  const ns: ScoreNote[] = [];
  for (const row of rows) {
    const { t, a = 0.55, confidence = 1 } = row ?? {};
    const keys = mode === 'melody' ? [row?.midi] : row?.keys;
    if (
      !Number.isInteger(t) ||
      t < 0 ||
      t > 359995 ||
      !Number.isFinite(a) ||
      a < 0 ||
      a > 1 ||
      !Number.isFinite(confidence) ||
      confidence < 0 ||
      confidence > 1 ||
      !Array.isArray(keys) ||
      keys.length < 1 ||
      keys.length > 6 ||
      keys.some((k) => !Number.isInteger(k) || k < 0 || k > 127)
    )
      throw Error('参考音需要整数刻 t、MIDI 音高 0–127 和有效力度');
    if (confidence < threshold) continue;
    for (const key of keys) {
      const n: ScoreNote = note(t, voice, fold(key - midi(0, voice)), a);
      n.source = { format: 'guide', midi: key, time: t, confidence };
      ns.push(n);
      if (ns.length > 60000) throw Error('参考音超过 60000 个');
    }
  }
  if (!ns.length) throw Error('没有符合条件的参考音，请换片段或降低阈值');
  fitPhrases(ns, 0, true);
  const tr = track(mode === 'melody' ? '参考旋律' : '参考和弦', voice);
  const slots = new Map<number, ScoreNote>();
  for (const n of ns) {
    const slot = n.t * 25 + n.k;
    if (!slots.has(slot) || slots.get(slot).source.confidence < n.source.confidence)
      slots.set(slot, n);
  }
  tr.clips = groupNotes([...slots.values()]);
  return tr;
}

export function promptFor(p: Score, start: number, end: number, analysis: Candidates = {}) {
  const notes = [];
  for (const [r, tr] of p.tracks.entries()) {
    for (const n of trackNotes(tr))
      if (n.t >= start && n.t < end)
        notes.push({ track: r + 1, t: n.t, midi: midi(n.k, n.i), i: n.i, a: +n.a.toFixed(2) });
  }
  notes.sort((a, b) => a.t - b.t);
  const candidates = (analysis.notes ?? [])
    .filter((n) => n.t >= start && n.t < end)
    .slice(0, 400)
    .map(({ t, midi, confidence }) => ({ t, midi, confidence }));
  const chords = (analysis.chords ?? [])
    .filter((n) => n.t >= start && n.t < end)
    .slice(0, 120)
    .map(({ t, keys }) => ({ t, keys }));
  return (
    '请根据下列谱面和听写候选，给出一条适合音符盒的参考旋律。优先保留重拍与音程走向，避免同刻重复。每刻 0.1 秒，使用工程绝对整数刻，范围含起点不含终点。只返回 JSON，格式 {"notes":[{"t":0,"midi":60,"a":0.6}]}，midi 为 0–127 的整数，力度 a 为 0–1。缺乏依据时返回空数组。\n' +
    JSON.stringify({
      start,
      end,
      bpm: p.bpm,
      meter: p.meter,
      origin: p.origin,
      notes: notes.slice(0, 400),
      total: notes.length,
      candidates,
      chords,
    })
  );
}
