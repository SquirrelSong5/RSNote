// 「原版可用 / 需要资源包」：放好结构就能听到正确的声音，还是要同时启用配套资源包。
// 界面（工程标题、轨头、放进游戏）和 CLI（inspect、build bundle 等）都用这一个判定，
// 规则跟交付包一致：音符走借用方块或头颅、换了声音的乐器被实际用到，
// 或者有人声音效、舞台演出，就需要资源包。只用游戏原声时这些都不进游戏。
// 有音在游戏里不响时先说这件事，不再写「原版可用」。
import { silentSounds, trackSounds, type SoundEvent } from './sound-plan.ts';
import type { CircuitProject } from './circuit.ts';
import { readStage } from './stage.ts';
import { voices } from './catalog.js';
import { licenseNotices } from './sound-license.ts';

export const vanillaLabel = '原版可用';
export const packLabel = '需要资源包';
export const silentLabel = (n: number) => `${n} 个音不响`;

export type PackReasonCode = 'base' | 'head' | 'sample' | 'cue' | 'stage';
export type PackReason = { code: PackReasonCode; count: number; message: string };
export type PackStatus = {
  needsPack: boolean;
  label: string;
  /** 游戏里不响的音，按时间排。 */
  silent: ReturnType<typeof silentSounds>;
  reasons: PackReason[];
  /** 一句话：标签加原因，悬停和 CLI 的 message 都用它。 */
  message: string;
};
export type TrackPackStatus = PackStatus & { track: number };

const reasonText: Record<PackReasonCode, (n: number) => string> = {
  base: (n) => `借用方块 ${n} 个音`,
  head: (n) => `头颅 ${n} 个音`,
  sample: (n) => `换了声音的乐器 ${n} 个音`,
  cue: (n) => `人声和音效 ${n} 段`,
  stage: (n) => `舞台演出 ${n} 处`,
};
const order: PackReasonCode[] = ['base', 'head', 'sample', 'cue', 'stage'];

type Project = CircuitProject & {
  revision?: string;
  cues?: unknown[];
  stage?: unknown;
};

function status(counts: Map<PackReasonCode, number>, subject: '' | '本轨', silent: PackStatus['silent']): PackStatus {
  const reasons = order
    .filter((code) => counts.get(code))
    .map((code) => ({ code, count: counts.get(code)!, message: reasonText[code](counts.get(code)!) }));
  const needsPack = reasons.length > 0;
  const pack = needsPack ? packLabel + '：' + reasons.map((r) => r.message).join(' · ') : '';
  if (silent.length) {
    const label = silentLabel(silent.length);
    const causes = [...new Set(silent.map((s) => s.message))];
    const why = causes[0] + (causes.length > 1 ? '等' : '');
    return { needsPack, label, reasons, silent, message: (subject && subject + ' ') + label + '：' + why + (pack && '。其余' + pack) };
  }
  return { needsPack, label: needsPack ? packLabel : vanillaLabel, reasons, silent,
    message: subject + (pack || vanillaLabel + '：只放结构就能听到这些声音') };
}

/** 一个音为什么要资源包。undefined 表示游戏原声就能放出来。 */
function eventReason(q: Project, e: SoundEvent, custom: Set<string>): PackReasonCode | undefined {
  if (!e.event) return undefined;
  if (q.buildSoundScheme) {
    if (e.vanilla) return undefined;
    if (e.head) return 'head';
    return e.slot === e.i ? 'sample' : 'base';
  }
  // 旧版设置：音域方案决定借用方块和头颅，工程音色替换的乐器整首都要资源包。
  if (e.head ?? q.buildRange === 'heads') return 'head';
  if (q.buildRange === 'extended' && (e.slot !== e.i || e.k < 0 || e.k > 24)) return 'base';
  if (custom.has(voices[e.slot]?.id) || custom.has(voices[e.i]?.id)) return 'sample';
  return undefined;
}

export function packNeed(q: Project): PackStatus & { tracks: (TrackPackStatus | undefined)[] } {
  const vanilla = (q.buildSoundScheme ?? q.buildRange) === 'vanilla';
  const map = trackSounds(q);
  const silent = silentSounds(map);
  // 旧版设置只把单音替换算进去；实录层只在新设置下按音符分配。
  const custom = new Set((q.samples ?? []).filter((s) => !s.layer && s.id).map((s) => s.id!));
  const whole = new Map<PackReasonCode, number>();
  const perTrack = q.tracks.map(() => new Map<PackReasonCode, number>());
  const heard = q.tracks.map(() => false);
  if (!vanilla)
    for (const e of map.byId.values()) {
      heard[e.r] = true;
      const code = eventReason(q, e, custom);
      if (!code) continue;
      whole.set(code, (whole.get(code) ?? 0) + 1);
      perTrack[e.r]?.set(code, (perTrack[e.r].get(code) ?? 0) + 1);
    }
  else for (const e of map.byId.values()) heard[e.r] = true;
  if (!vanilla) {
    const cues = Array.isArray(q.cues) ? q.cues.length : 0;
    if (cues) whole.set('cue', cues);
    let stage = 0;
    try {
      stage = readStage(q.stage).length;
    } catch {
      stage = 0;
    }
    if (stage) whole.set('stage', stage);
  }
  return {
    ...status(whole, '', silent),
    tracks: perTrack.map((counts, track) => (heard[track] ? { track, ...status(counts, '本轨', silent.filter((s) => s.r === track)) } : undefined)),
  };
}

/** CLI 的 JSON：和界面同一套标签、原因和句子。轨号从 1 起。 */
export function packReport(q: Parameters<typeof packNeed>[0] & { samples?: { name?: string; source?: string; license?: string; file?: string; id?: string }[] }) {
  const { tracks, needsPack, label, reasons, message, silent } = packNeed(q);
  // 有不响的音才多一个 silent：几个音，第一个在哪。
  const quiet = ([first, ...rest]: typeof silent) => first && {
    silent: { count: rest.length + 1, track: first.r + 1, t: first.t, noteId: first.noteId, message: first.message },
  };
  return {
    pack: {
      status: label,
      needsPack,
      message,
      reasons,
      ...quiet(silent),
      tracks: tracks.flatMap((t) => (t ? [{ track: t.track + 1, status: t.label, needsPack: t.needsPack, message: t.message, reasons: t.reasons, ...quiet(t.silent) }] : [])),
    },
    licenseNotices: licenseNotices(q),
  };
}
