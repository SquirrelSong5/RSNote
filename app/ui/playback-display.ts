import { soundSchemes, type SoundEvent, type SoundRoute, type SoundScheme } from '../domain/sound-plan.ts';
import type { CircuitIssue } from '../domain/circuit.ts';
import { base, midi, pitch } from '../domain/score.js';
import { voices } from '../domain/catalog.js';
import { btn, ic } from './dom.js';
import { state } from './session.js';

export const schemes: Record<SoundScheme, [string, string]> = {
  vanilla: ['纯原版', '只用游戏原声。超出音色的 25 档调音或需要实录的音符会提示冲突。'],
  auto: ['自动混合', '先保留能用的原版声音，再借空闲底座，最后按需补头颅。'],
  'no-heads': ['禁用头颅', '保留可用原声，其余借空闲底座。需要时使用资源包。'],
  heads: ['全部头颅', '各次触发都由头颅发声，使用独立声音事件和资源包。'],
  custom: ['自定义', '音符指定优先，其次是轨道指定，最后按自动混合分配。'],
};
export const routeLabel: Record<SoundRoute, string> = {
  auto: '自动分配', vanilla: '游戏原声', base: '资源包底座', head: '头颅发声',
};
export const sourceLabel = { note: '音符指定', track: '音轨指定', project: '工程方案' };
export const option = (value: string, title: string) => `<option value="${value}">${title}</option>`;

export function schemeOptions(legacy = '沿用旧方案') {
  return option('', legacy) + soundSchemes.map(s => option(s, schemes[s][0])).join('');
}

export function playbackButton() {
  const scheme: SoundScheme | undefined = state.p.buildSoundScheme;
  return btn({ 'data-a': 'playback-plan', 'aria-haspopup': 'dialog' }, ic('wave', 15) + '播放方案',
    (scheme ? schemes[scheme][0] : '沿用旧方案') + ' · 选择工程输出与试听',
    '', !!state.trial, undefined, '播放方案');
}

export function allocationDisplay(event: SoundEvent) {
  const actual = !event.event ? '未分配' : event.head ? routeLabel.head :
    event.vanilla ? routeLabel.vanilla : routeLabel.base;
  const source = event.routeSource && sourceLabel[event.routeSource];
  const slot = event.slot >= 0 ? (event.head ? '标识底座 ' : '底座 ') + base[event.slot] : '';
  const automatic = event.requestedRoute === 'auto';
  const reason = automatic && event.event
    ? event.vanilla ? '保留原版事件' : event.release ? '按谱面时长淡出' :
      event.head ? '无可用发声底座' : '使用空闲槽'
    : '';
  const detail = [
    automatic && event.routeSource === 'note' ? '自动分配，跳过音轨指定' : '',
    slot, reason, event.recording ? '匹配实录' : '', event.head ? '上方占 1 格' : '',
  ].filter(Boolean).join(' · ');
  return { actual, source, detail };
}

export function pitchIssue(issue: CircuitIssue, note?: { i: number; k: number }) {
  if (issue?.code !== 'pitch') return;
  const solution = '可改用「自动混合」，或在乐谱中调整音高。';
  if (!note || !voices[note.i]) return { headline: '音符超出原版音域。' + solution, detail: '' };
  const { i, k } = note;
  return {
    headline: `${pitch(k, i)} 超出${voices[i].name}的原版音域。${solution}`,
    detail: `${issue.t} 刻 · MIDI ${midi(k, i)} · 原版范围 ${pitch(0, i)}–${pitch(24, i)}（调音 0–24）`,
  };
}
