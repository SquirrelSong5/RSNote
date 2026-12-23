import type { SoundEvent } from '../domain/sound-plan.ts';
import { selectSample } from '../domain/multisample.ts';
import { recordingPitch } from './engineering-data.ts';
import type { CircuitPlan, CircuitProject } from '../domain/circuit.ts';
import { slotSample } from '../domain/voice-slots.ts';
import { synth } from '../domain/synth.js';
import { decodeBank, bank, ctx } from './audio.js';
import { ic } from './dom.js';
import { articulationLabel } from '../domain/recording-layers.ts';
import { sampleKey } from '../domain/multisample.ts';
import { circuitNeedsSoundPack } from '../domain/circuit-sound.ts';

export const releaseLabel = '按音符时长淡出';
const releaseTip = '仅对用头颅播放的实录生效。开启后，比音符长的录音会在音符结束时淡出，减少尾音重叠。关闭时，录音自然播完。假如原录音长 2 秒，谱上这个音只占 0.8 秒，开启后到 0.8 秒就收住，关闭时会响满 2 秒。短录音不会被拉长。';

function recordingTiming(request?: number, actual?: number) {
  return [
    request === undefined ? '谱面自然尾音' : `谱面 ${request} 毫秒`,
    actual === undefined ? '录音时长未知' : `录音 ${Math.round(actual)} 毫秒`,
  ].join(' · ');
}

function recordedSample(q: CircuitProject, e: SoundEvent) {
  const recording = e.recording;
  return recording && q.samples?.find(entry => sampleKey(entry) === recording.key && entry.sha256 === recording.sha256);
}

export function recordingLabel(q: CircuitProject, e: SoundEvent) {
  if (e.recording) {
    const sample = recordedSample(q, e);
    return '原样 · ' + articulationLabel(e.recording.layer.articulation) + ' · ' +
      (e.release ? '淡出至 ' + e.release.ms + ' ms，原录音 ' + Math.round(sample?.recordedDurationMs) + ' ms'
        : recordingTiming(e.durationMs, sample?.recordedDurationMs));
  }
  if (e.vanilla) return '原版音色';
  const { center, target, tuning } = recordingPitch(e);
  const { sample, root, shift } = selectSample(q.samples, e.i, target, center);
  if (sample?.unpitched) return '无固定音高录音 · ' + (tuning ? '调音 ' + tuning + ' 半音' : '原速');
  const origin = sample ? (shift ? '近似 · 工程录音' : '原样 · 原音录音') : '合成单音';
  return [origin, '根音 MIDI ' + root, shift ? `移调 ${shift} 半音` : '无移调', tuning ? `底座调音 ${tuning} 半音` : ''].filter(Boolean).join(' · ');
}

// 「按音符时长淡出」只对头颅播放的实录有用。
export function releaseAvailable(plan: CircuitPlan) {
  const { events, issues } = plan.sounds;
  return events.some(e => e.event && e.head && e.recording) && !issues.some(i => i.level === 'error');
}

export function legacyAssets(q: CircuitProject & { cues?: unknown[]; stage?: unknown[] }) {
  return !!(q.samples?.some(sample => !sample.layer) || q.cues?.length || q.stage?.length);
}
export function rangeBar(q: CircuitProject & { cues?: unknown[]; stage?: unknown[] }) {
  // 只有旧工程还在用这个设置，新工程在「游戏声音」里选。
  const legacy = !q.buildSoundScheme ? `<label>发声方式 <select id="eng-legacy-range">${[
    ['vanilla', '只用游戏原声'],
    ...(legacyAssets(q) ? [['legacy', '沿用旧采样']] : []),
    ['extended', '借用方块'], ['heads', '用头颅'],
    ['recordings', '录音 · 借用方块'], ['hybrid', '录音 · 可加头颅'], ['recording-heads', '录音 · 全用头颅'],
  ].map(([id, title]) => `<option value="${id}">${title}</option>`).join('')}</select></label>` : '';
  return `<div class="eng-sound">
    ${legacy}
    <label class="eng-release" hidden><input type="checkbox" role="switch" id="eng-release" data-tip="${releaseTip}"><span>${releaseLabel}</span></label>
    <label class="eng-hide-heads" hidden><input type="checkbox" role="switch" id="eng-hide-heads" data-tip="在预览和导出的资源包里隐藏头颅。声音不变，头颅仍占音符盒上方一格。导出的压缩包里另附可恢复外观的资源包。"><span>隐藏头颅</span></label>
    <button id="eng-closeup" hidden>${ic('zoom')}头颅特写</button>
    <div class="segmented" role="radiogroup" aria-label="试听来源" id="eng-listen">
      <label><input type="radio" name="eng-listen" value="source" data-tip="听当前范围的乐谱和声音片段，按乐谱自己的音色和延音播放。">乐谱</label>
      <label><input type="radio" name="eng-listen" value="output" checked data-tip="按当前建造设置听游戏里的效果，检查音色、补敲和音尾。不会还原游戏内的混音。">游戏里</label>
    </div>
  </div>`;
}

export function rangeOutput(plan: CircuitPlan, q: CircuitProject & { cues?: { t: number }[] }, end = Infinity) {
  const { events, soundScheme, allocation } = plan.sounds;
  const audio = !!q.cues?.some(c => c.t >= plan.origin && c.t < end);
  const affected = new Set<string>();
  if (soundScheme || allocation) {
    for (const e of events)
      if (soundScheme ? !e.vanilla : e.head || e.recording || !e.event) affected.add(e.noteId);
    const pack = soundScheme ? circuitNeedsSoundPack(plan) || (!plan.pureVanilla && audio)
      : events.some(e => e.event && !e.vanilla) || audio;
    return { pack, affected };
  }
  let custom = false;
  for (const e of events) {
    const sample = !plan.pureVanilla && q.samples?.length
      ? selectSample(q.samples, e.i, e.sampleTarget ?? e.midi).sample
      : slotSample(q.samples, e.i);
    custom ||= !!sample;
    if (plan.range === 'heads' || e.slot !== e.i || e.shift ||
        (sample && (plan.pureVanilla || (sample.unpitched && e.unpitched)))) affected.add(e.noteId);
  }
  return { pack: plan.range === 'extended' || plan.range === 'heads' || (!plan.pureVanilla && (custom || audio)), affected };
}

// Cache only for one immutable preview plan. A version change invalidates the bank.
export function outputBank(q:CircuitProject,plan:Pick<CircuitPlan,'gameVersion'|'sounds'|'range'|'pureVanilla'>,vanilla = false) {
  let cached: Promise<AudioBuffer[]>;
  return () => {
    if (vanilla) return cached ??= window.desktop.media(plan.gameVersion).then(media => decodeBank([], media));
    if (plan.sounds.soundScheme)
      return cached ??= decodeBank(q.samples?.filter(sample => !sample.layer), {});
    if (plan.sounds.soundMode && plan.sounds.soundMode !== 'legacy' && plan.range !== 'heads')
      return cached ??= window.desktop.media(plan.gameVersion).then(media=>decodeBank([],media));
    if (plan.range === 'vanilla' && q.gameVersion !== plan.gameVersion)
      return cached ??= window.desktop.media(plan.gameVersion).then(media=>decodeBank(plan.pureVanilla ? [] : q.samples,media));
    if (plan.pureVanilla) return q.samples?.length ? cached ??= decodeBank([]) : bank;
    if (plan.range === 'vanilla') return bank;
    return cached ??= bank.then(source=>{
      const output = source.slice();
      for (const i of new Set(plan.sounds.events.map(e=>e.i))) {
        if (slotSample(q.samples,i)) continue;
        const data = synth(i,44100);
        output[i] = ctx.createBuffer(1,data.length,44100);
        output[i].copyToChannel(data,0);
      }
      return output;
    });
  };
}
