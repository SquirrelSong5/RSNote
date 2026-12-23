import { modeGuideButton } from './mode-guide.ts';
import { headSince, type SoundEvent } from '../domain/sound-plan.ts';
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
import { schemeOptions } from './playback-display.ts';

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

export function releaseAvailability(plan: CircuitPlan) {
  const { soundMode = 'legacy', events, issues } = plan.sounds;
  const eligible = events.some(e => e.event && e.head && e.recording);
  if (eligible && !issues.some(i => i.level === 'error')) {
    return {
      available: true,
      help: '仅对用头颅播放的实录生效。' +
        (events.some(e => e.event && e.recording && !e.head) ? '用底座播放的实录仍保留自然尾音。' : '') +
        (events.some(e => e.event && !e.recording) ? '其他音色沿用原有发声方式。' : ''),
    };
  }
  const reason = plan.pureVanilla ? '只用游戏原声时用原版音色。'
    : plan.sounds.soundScheme ? '当前范围没有可用的头颅实录。'
    : soundMode === 'legacy' && plan.range === 'heads' ? '采样头颅使用旧式采样或合成音。'
    : soundMode === 'legacy' ? '当前方案使用原版音色或旧式采样。'
    : plan.range === 'extended' && soundMode === 'recordings' ? '「录音 · 借用方块」共用声音事件，录音保留自然尾音。'
    : eligible ? '请先解决当前声音方案的错误。'
    : '当前范围没有可用的头颅实录。';
  return { available: false, help: releaseLabel + '仅对用头颅播放的实录生效。' + reason };
}

export function legacyAssets(q: CircuitProject & { cues?: unknown[]; stage?: unknown[] }) {
  return !!(q.samples?.some(sample => !sample.layer) || q.cues?.length || q.stage?.length);
}
export function rangeBar(q: CircuitProject & { cues?: unknown[]; stage?: unknown[] }) {
  const choice = (id: string, title: string, tip: string) =>
    `<label><input type="radio" name="eng-range" value="${id}" data-tip="${tip}">${title}</label>`;
  return `<div class="eng-sound">
    <div id="eng-range">
      <label>游戏声音<select id="eng-scheme" aria-label="游戏声音">${schemeOptions('旧版设置')}</select></label>
      ${modeGuideButton('eng-scheme')}
    <div class="segmented" role="radiogroup" aria-label="旧版设置的发声方式" id="eng-legacy-range">
      ${choice('vanilla', '只用游戏原声', '用游戏原版音符盒发声，无需资源包。每种音色只有 25 档调音，超出的音会阻止导出。输出不含工程录音、声音片段和舞台。')}
      ${legacyAssets(q) ? choice('legacy', '沿用旧采样', '沿用工程已有的旧采样和声音片段，有自定义声音时需要资源包。音符盒仍受原版调音和底座数量限制。') : ''}
      ${choice('extended', '借用方块', '用空闲底座扩展音域，适合音高超出原版调音范围时。需要资源包和 Java 1.16.5 或更新版本。底座不够时会报错，声音可能经过移调或合成。')}
      ${choice('heads', '用头颅', '每次触发用一个头颅发声，占音符盒上方一格。尽量选最近的旧采样，必要时移调，缺采样时用合成音。需要资源包和 Java ' + headSince + ' 或更新版本。')}
      ${choice('recordings', '录音 · 借用方块', '用空闲底座播放匹配的录音，适合不想加头颅时。使用录音时需资源包，录音保留自然尾音。能沿用的原版音照常发声，缺样或底座不足会报错。')}
      ${choice('hybrid', '录音 · 可加头颅', '匹配的录音优先用空闲底座，底座不够才用头颅。使用录音时需资源包。头颅占音符盒上方一格，要求 Java ' + headSince + ' 或更新版本。加头颅无法解决缺样。')}
      ${choice('recording-heads', '录音 · 全用头颅', '用头颅播放匹配的录音，保留音色对应的底座标识。每次触发占音符盒上方一格，需要资源包和 Java ' + headSince + ' 或更新版本。普通音仍可能移调或合成，缺少必需实录时会报错。')}
    </div></div>
    <label class="eng-release" hidden><input type="checkbox" role="switch" id="eng-release" aria-describedby="eng-release-help" data-tip="${releaseTip}"><span>${releaseLabel}</span></label>
    <label class="eng-hide-heads" hidden><input type="checkbox" role="switch" id="eng-hide-heads" data-tip="在预览和导出的资源包里隐藏头颅。声音不变，头颅仍占音符盒上方一格。导出的压缩包里另附可恢复外观的资源包。"><span>隐藏头颅</span></label>
    <button id="eng-closeup" hidden>${ic('zoom')}头颅特写</button>
    <div class="segmented" role="radiogroup" aria-label="试听来源" id="eng-listen">
      <label><input type="radio" name="eng-listen" value="source" data-tip="听当前范围的乐谱和声音片段，按乐谱自己的音色和延音播放。">乐谱</label>
      <label><input type="radio" name="eng-listen" value="output" checked data-tip="按当前建造设置听游戏里的效果，检查音色、补敲和音尾。不会还原游戏内的混音。">游戏里</label>
    </div>
    <p id="eng-release-help" aria-live="polite"></p>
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
