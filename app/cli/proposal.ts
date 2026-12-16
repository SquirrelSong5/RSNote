// Command line side of proposals: build version 2 files, pick what to accept
// and line up before/after auditions on one shared window.
import { applyProposal, makeProposal, shiftOps, type Choice } from '../domain/proposal-ops.ts';
import { vis } from '../domain/score.js';
import { activityChanges } from './activity.ts';

type Values = Record<string, string | boolean | undefined>;
type Doc = Parameters<typeof applyProposal>[0];

const fail = (msg: string): never => {
  throw Error(msg);
};
function int(raw: unknown, name: string) {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !/^-?\d+$/.test(raw) || !Number.isSafeInteger(+raw)) fail('--' + name + ' 需要整数');
  return +(raw as string);
}
export function list(raw: unknown, name: string) {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !/^\d+(,\d+)*$/.test(raw)) fail('--' + name + ' 需要逗号分隔的序号，例如 1,3');
  const out = (raw as string).split(',').map(Number);
  if (new Set(out).size !== out.length) fail('--' + name + ' 序号重复');
  return out;
}

// Selection flags shared by apply, play, export and triggers.
export function choiceOf(v: Values): Choice {
  const choice: Choice = {};
  const only = list(v.only, 'only'),
    tracks = list(v.tracks, 'tracks'),
    start = int(v['accept-start'], 'accept-start'),
    end = int(v['accept-end'], 'accept-end');
  if (only) choice.only = only;
  if (tracks) choice.tracks = tracks;
  if (start !== undefined) choice.start = start;
  if (end !== undefined) choice.end = end;
  return choice;
}
export const usesV2 = (v: Values) =>
  ['tracks', 'ops', 'transpose'].some((k) => v[k] !== undefined);

// Version 2 propose. Ops come from --ops, or one note.set per track from
// --shift / --transpose / --voice. Tracks without notes in range are skipped.
export function propose(doc: Doc, v: Values, opsText: string | null, r: number | undefined, start: number, end: number | undefined) {
  const p = doc.project;
  if (v.tracks !== undefined && r !== undefined) fail('--track 与 --tracks 只能二选一');
  let tracks = list(v.tracks, 'tracks') ?? (r !== undefined ? [r] : undefined);
  const range: [number, number] = [start, end ?? 360000];
  for (const t of tracks ?? []) if (!(t >= 1 && t <= p.tracks.length)) fail('音轨 ' + t + ' 不存在');
  let ops;
  if (opsText !== null) {
    if (v.shift !== undefined || v.transpose !== undefined || v.voice !== undefined)
      fail('--ops 不能与 --shift、--transpose、--voice 同时使用');
    try {
      ops = JSON.parse(opsText.replace(/^﻿/, ''));
    } catch {
      fail('操作列表不是有效 JSON');
    }
    if (!Array.isArray(ops)) fail('操作列表应为数组');
    tracks ??= [...new Set<number>(ops.flatMap((o: { track?: number; to?: number }) => [o?.track, o?.to].filter((x): x is number => Number.isInteger(x))))].sort((a, b) => a - b);
  } else {
    const shift = int(v.shift, 'shift') ?? 0,
      transpose = int(v.transpose, 'transpose') ?? 0,
      voice = v.voice as string | undefined;
    if (!shift && !transpose && !voice) fail('需要 --ops，或 --shift、--transpose、--voice 至少一项');
    if (!tracks?.length) fail('需要 --tracks 或 --track');
    const has = (t: number) =>
      p.tracks[t - 1].clips.some((c: { ns: { t: number }[] }) => c.ns.some((n) => vis(c, n) && n.t >= range[0] && n.t < range[1]));
    const busy = (tracks as number[]).filter(has);
    if (!busy.length) fail('范围内没有音符');
    ops = shiftOps(busy, range, { shift, transpose, voice });
  }
  if (!tracks?.length) fail('无法确定试改轨道，请用 --tracks 指定');
  return makeProposal(doc, { range, tracks: tracks as number[], ops }, activityChanges);
}

// Resolve --proposal for audition commands. Both sides use the same window
// unless --start/--end are given explicitly.
export function audition(doc: Doc, proposal: unknown, v: Values) {
  const side = v.side ?? 'after';
  if (side !== 'before' && side !== 'after') fail('--side 应为 before 或 after');
  const res = applyProposal(doc, proposal, choiceOf(v));
  const start = int(v.start, 'start') ?? res.window[0],
    end = int(v.end, 'end') ?? res.window[1];
  if (end <= start) fail('无效起止范围');
  return {
    project: side === 'after' ? res.doc.project : doc.project,
    before: doc.project,
    after: res.doc.project,
    start,
    end,
    side: side as 'before' | 'after',
    window: res.window,
    summary: res.summary,
  };
}

// Before and after WAVs share one gain reference. Each side's float mix is
// cut or padded to the window, then both are encoded against
// max(1, peak before, peak after): real velocity differences survive, nothing
// clips, silence stays silent, and unchanged passages come out sample-equal.
type Raw = { data: Float32Array; rate: number };
const peakOf = (d: Float32Array) => {
  let m = 0;
  for (const x of d) m = Math.max(m, Math.abs(x));
  return m;
};
export async function pairedWav(
  renderSide: (side: 'before' | 'after') => Promise<Raw>,
  side: 'before' | 'after',
  ticks: number,
  encode: (data: Float32Array, rate: number, peak: number) => Buffer,
) {
  const frames = (ticks + 20) * 3200;
  const fit = ({ data, rate }: Raw) => {
    const out = new Float32Array(frames);
    out.set(data.subarray(0, frames));
    return { data: out, rate };
  };
  const before = fit(await renderSide('before')),
    after = fit(await renderSide('after'));
  const peaks = { before: peakOf(before.data), after: peakOf(after.data) },
    reference = Math.max(1, peaks.before, peaks.after);
  const chosen = side === 'before' ? before : after;
  const round = (x: number) => Math.round(x * 1e6) / 1e6;
  return {
    data: encode(chosen.data, chosen.rate, reference),
    gain: {
      reference: round(reference),
      scale: round(1 / reference),
      peakBefore: round(peaks.before),
      peakAfter: round(peaks.after),
      frames,
    },
  };
}
