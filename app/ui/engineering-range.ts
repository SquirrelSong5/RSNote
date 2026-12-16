import { modeGuideButton } from './mode-guide.ts';
import { disclosure } from './disclosure.ts';
import { hasHeadSkin } from '../domain/head-skin.ts';
import { headSince, type SoundEvent } from '../domain/sound-plan.ts';
import { selectSample } from '../domain/multisample.ts';
import { recordingPitch } from './engineering-data.ts';
import type { CircuitPlan, CircuitProject } from '../domain/circuit.ts';
import { voices } from '../domain/catalog.js';
import { slotSample } from '../domain/voice-slots.ts';
import { synth } from '../domain/synth.js';
import releases from '../domain/releases.json' with { type: 'json' };
import { decodeBank, bank, ctx } from './audio.js';
import { esc, ic } from './dom.js';
import { baseId } from '../domain/circuit-check.ts';
import { label } from './engineering-data.ts';
import { articulationLabel, recordingTiming, sampleLabel } from './recording-note.ts';
import { sampleKey } from '../domain/multisample.ts';
import { circuitNeedsSoundPack } from '../domain/circuit-sound.ts';
import { schemeOptions } from './playback-display.ts';

export const releaseLabel = '按音符时长淡出';
const releaseTip = '仅对用头颅播放的实录生效。开启后，比音符长的录音会在音符结束时淡出，减少尾音重叠。关闭时，录音自然播完。假如原录音长 2 秒，谱上这个音只占 0.8 秒，开启后到 0.8 秒就收住，关闭时会响满 2 秒。短录音不会被拉长。';

function recordedSample(q: CircuitProject, e: SoundEvent) {
  const recording = e.recording;
  return recording && q.samples?.find(entry => sampleKey(entry) === recording.key && entry.sha256 === recording.sha256);
}

export function recordingDetails(q: CircuitProject, e: SoundEvent) {
  const sample = recordedSample(q, e);
  return sample ? sampleLabel(sample) : e.recording?.layer.source;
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

function releaseText(plan: CircuitPlan) {
  const released = plan.sounds.events.filter(e => e.release);
  if (!released.length) return '';
  return `${releaseLabel} ${released.length} 音，生成 ${new Set(released.map(e => e.event)).size} 个独立声音事件。`;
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
  const reason = plan.pureVanilla ? '纯原版方案使用原版音色。'
    : plan.sounds.soundScheme ? '当前范围没有可用的头颅实录。'
    : soundMode === 'legacy' && plan.range === 'heads' ? '采样头颅使用旧式采样或合成音。'
    : soundMode === 'legacy' ? '当前方案使用原版音色或旧式采样。'
    : plan.range === 'extended' && soundMode === 'recordings' ? '仅底座方案共用声音事件，实录保留自然尾音。'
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
      <label>播放方案<select id="eng-scheme" aria-label="结构播放方案">${schemeOptions('旧工程音域方案')}</select></label>
      ${modeGuideButton('eng-scheme')}
    <div class="segmented" role="radiogroup" aria-label="旧工程音域方案" id="eng-legacy-range">
      ${choice('vanilla', '纯原版', '用游戏原版音符盒发声，无需资源包。每种音色只有 25 档调音，超出的音会阻止导出。输出不含工程录音、声音片段和舞台。')}
      ${legacyAssets(q) ? choice('legacy', '工程音色', '沿用工程已有的旧采样和声音片段，有自定义声音时需要资源包。音符盒仍受原版调音和底座数量限制。') : ''}
      ${choice('extended', '资源包扩展音域', '用空闲底座扩展音域，适合音高超出原版调音范围时。需要资源包和 Java 1.16.5 或更新版本。底座不够时会报错，声音可能经过移调或合成。')}
      ${choice('heads', '头颅独立发声', '每次触发用一个头颅发声，占音符盒上方一格。尽量选最近的旧采样，必要时移调，缺采样时用合成音。需要资源包和 Java ' + headSince + ' 或更新版本。')}
      ${choice('recordings', '实录 · 仅底座', '用空闲底座播放匹配的录音，适合不想加头颅时。使用录音时需资源包，录音保留自然尾音。能沿用的原版音照常发声，缺样或底座不足会报错。')}
      ${choice('hybrid', '实录 · 允许补充头颅', '匹配的录音优先用空闲底座，底座不够才用头颅。使用录音时需资源包。头颅占音符盒上方一格，要求 Java ' + headSince + ' 或更新版本。加头颅无法解决缺样。')}
      ${choice('recording-heads', '实录 · 同底座全头颅', '用头颅播放匹配的录音，保留音色对应的底座标识。每次触发占音符盒上方一格，需要资源包和 Java ' + headSince + ' 或更新版本。沿用旧方案的音仍可能移调或合成，缺少必需实录时会报错。')}
    </div></div>
    <label class="eng-release" hidden><input type="checkbox" role="switch" id="eng-release" aria-describedby="eng-release-help" data-tip="${releaseTip}"><span>${releaseLabel}</span></label>
    ${disclosure('eng-detail','声音明细',`
      <label>工程版本<select id="eng-target" aria-label="切换工程游戏版本">
        <option value="" disabled>未设置</option>
        ${releases.map(v=>'<option>'+esc(v)+'</option>').join('')}
      </select></label>
      <button type="button" id="eng-changed" hidden>${ic('zoom')}定位受影响音符</button>
      <span id="eng-explain"></span>
      <p id="eng-recording-details" hidden></p>`)}
    <label class="eng-hide-heads" hidden><input type="checkbox" role="switch" id="eng-hide-heads" data-tip="在预览和导出的资源包里隐藏头颅。声音不变，头颅仍占音符盒上方一格。交付包内另附可恢复外观的资源包。"><span>隐藏头颅</span></label>
    <button id="eng-closeup" hidden>${ic('zoom')}头颅特写</button>
    <div class="segmented" role="radiogroup" aria-label="试听来源" id="eng-listen">
      <label><input type="radio" name="eng-listen" value="source" data-tip="听当前范围的原始乐谱和声音片段。按乐谱自己的音色和延音播放，适合和建造后的声音对照。">原谱</label>
      <label><input type="radio" name="eng-listen" value="output" checked data-tip="按当前建造设置试听，检查音色、补触发和音尾。若建造方案有错误，先看建造提示。试听不会还原游戏内的混音。">输出试听</label>
    </div>
    <p id="eng-release-help" aria-live="polite"></p>
  </div>`;
}

export function rangeSummary(plan: CircuitPlan, q: CircuitProject & { cues?: { t: number }[] }, end = Infinity) {
  const events = plan.sounds.events;
  const allocation = plan.sounds.allocation;
  if (plan.sounds.soundScheme) {
    const stats = plan.sounds.stats;
    const affected = new Set(events.filter(e => !e.vanilla).map(e => e.noteId));
    const slots = new Set(events.filter(e => e.event && !e.head && e.slot >= 0).map(e => e.slot));
    const pack = circuitNeedsSoundPack(plan) ||
      (!plan.pureVanilla && !!q.cues?.some(c => c.t >= plan.origin && c.t < end));
    const summary = [
      stats.vanilla && `原声 ${stats.vanilla}`,
      stats.bases && `借底座 ${stats.bases}`,
      stats.heads && `头颅 ${stats.heads}`,
      stats.unassigned && `未分配 ${stats.unassigned}`,
      pack ? '需资源包' : '无需音色包',
    ].filter(Boolean).join(' · ');
    const explain = [
      `已用发声槽 ${slots.size} 个` + (allocation ? `，剩余可借 ${allocation.remaining.length} 个。` : '。'),
      stats.heads ? `需 ${stats.heads} 个头颅，每个占音符盒上方一格。` : '',
      releaseText(plan),
      '以上统计按本次建造范围和延音设置计算。选择「保存到工程」可在乐谱中继续使用此方案。',
    ].filter(Boolean).join('\n');
    return { summary, explain, pack, affected };
  }
  if (allocation) {
    const issues = plan.sounds.issues;
    const missing = new Set(issues.filter(issue => issue.code === 'recording-missing').map(issue => issue.noteId));
    const conflicts = issues.filter(issue => issue.code === 'recording-slots' || issue.code === 'recording-target');
    const blocked = new Set(conflicts.map(issue => issue.noteId));
    const deficit = new Set(events.flatMap(e => e.recording && !e.event && blocked.has(e.noteId)
      ? [e.recording.sha256] : [])).size;
    const pack = events.some(e => e.event && !e.vanilla) || !!q.cues?.some(c => c.t >= plan.origin && c.t < end);
    const headCount = plan.materials.player_head ?? 0;
    const physicalSlots = new Set(events.filter(e => e.event && e.slot >= 0).map(e => e.slot));
    const assigned = new Set(events.filter(e => e.event && !e.head && e.slot >= 0).map(e => e.slot)).size;
    const summary = [
      `发声底座 ${assigned}/${assigned + deficit} · 缺额 ${deficit} · 可借 ${allocation.remaining.length}`,
      `头颅 ${headCount} 个` + (headCount ? '（各占上方 1 格）' : ''),
      missing.size ? `缺样 ${missing.size} 音` : '',
      pack ? '需资源包' : issues.some(i => i.level === 'error') ? '' : '无需音色包',
    ].filter(Boolean).join(' · ');
    const slotNames = (slots: number[]) => slots.map(slot => label(baseId(slot))).join('、') || '无';
    const affected = new Set(events.filter(e => e.head || e.recording || !e.event).map(e => e.noteId));
    const explain = [
      `底座已分配 ${assigned}，总需求 ${assigned + deficit}，缺额 ${deficit}，剩余可借 ${allocation.remaining.length}。`,
      `${allocation.recordings} 段独立实录，${missing.size} 音缺样，${conflicts.length} 次触发有底座冲突。`,
      '已落位的实体底座 ' + slotNames([...physicalSlots]) + '。',
      '实录音色占用槽 ' + slotNames(allocation.used) + '。',
      '可借用底座 ' + slotNames(allocation.available) + '。',
      '剩余底座 ' + slotNames(allocation.remaining) + '。',
      events.some(e => e.head) ? '需 ' + events.filter(e => e.head).length + ' 个玩家头颅，每个占音符盒上方一格。' : '',
      headCount && hasHeadSkin(q.gameVersion)
        ? '「隐藏头颅」会改变预览和导出贴图。要切换外观，将交付包中附带的外观包放在主包上方。头颅仍占位。'
        : headCount ? '此版本使用默认头颅外观。' : '',
      '输出试听按当前方案发声。实录使用匹配的录音，保留的尾音可能重叠。',
      releaseText(plan),
      pack ? '需资源包。' : '无需音色包。',
    ].filter(Boolean).join('\n');
    return { summary, explain, pack, affected };
  }
  const total = new Set<string>(), affected = new Set<string>(), blocked = new Set<string>();
  const slots = new Set<number>();
  const fixed = new Set<string>();
  const heads = plan.range === 'heads', extended = plan.range === 'extended';
  const target = releases.indexOf(q.gameVersion);
  const capacity = target >= 0 && target <= releases.indexOf('26.1') ? voices.length : 16;
  let custom = false;
  for (const e of events) {
    total.add(e.noteId);
    if (e.slot >= 0) slots.add(e.slot);
    const sample = !plan.pureVanilla && q.samples?.length
      ? selectSample(q.samples, e.i, e.sampleTarget ?? e.midi).sample
      : slotSample(q.samples,e.i);
    if (!plan.pureVanilla && sample?.unpitched && (heads || e.unpitched)) {
      fixed.add(e.noteId);
      affected.add(e.noteId);
    }
    custom ||= !!sample;
    if (heads || e.slot !== e.i || e.shift || (sample && plan.pureVanilla)) affected.add(e.noteId);
    if (e.slot < 0 || e.clicks < 0 || (!heads && e.slot >= capacity && target >= 0)) blocked.add(e.noteId);
  }
  const unavailable = plan.sounds.issues.some(i=>i.level==='error' && !['pitch','slots'].includes(i.code));
  const kept = !total.size ? '无可分析音符' : unavailable ? '无法完整输出' :
    `保留 ${total.size-blocked.size}/${total.size} ` + (fixed.size ? `音符 · ${fixed.size} 音原速` : '音高');
  const usage = heads ? `${events.length} 个头颅 · 上方占 1 格` : `${slots.size}/${capacity} 槽`;
  const audio = q.cues?.some(c => c.t >= plan.origin && c.t < end);
  const pack = extended || heads || (!plan.pureVanilla && (custom || !!audio));
  const hint = heads
    ? (hasHeadSkin(q.gameVersion) ? '音箱贴图示意' : '默认头颅轮廓')
    : custom && plan.pureVanilla ? '改听原版音色' : '';
  const summary = [kept, unavailable ? total.size+' 音受影响' : affected.size+' 音受影响', usage, pack?'需资源包':'无需音色包', hint].filter(Boolean).join(' · ');
  const explain = [
    heads ? `普通世界从 Java ${headSince} 起，每次触发在音符盒正上方放一个玩家头颅，宽高深各半格。底座用于辨识，逐音选取最近的录音，必要时移调。没有录音时使用合成音。` + (hasHeadSkin(q.gameVersion)
      ? '可用「隐藏头颅」切换预览和导出贴图，不改变声音或占位。'
      : '本版本只预览头颅轮廓，游戏中可见默认头颅。')
      : extended ? 'Java 1.16.5 起，借用空闲底座播放移调采样。已有音色占用的槽位不会被覆盖。'
      : '每种音色有 25 档调音（0–24），超出时保留原谱并暂停导出。',
    custom && plan.pureVanilla ? '仅输出改用原版音色，工程采样仍保留。' : '',
    pack ? '请导出交付包并在游戏中启用 resources.zip。' : '',
    extended || heads ? '输出试听用工程采样或合成音模拟，不含游戏混音与编码损耗。' : '本地缺少原版采样时用合成音试听。',
    '版本和音域方案点「保存到工程」后生效，可回乐谱撤销。',
  ].join('');
  return {summary,explain,pack,affected};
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
