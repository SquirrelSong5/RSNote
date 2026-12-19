import { soundSchemes, type SoundEvent, type SoundRoute, type SoundScheme } from '../domain/sound-plan.ts';
import type { CircuitIssue } from '../domain/circuit.ts';
import { base, pitch } from '../domain/score.js';
import { voices } from '../domain/catalog.js';
import { btn, ic } from './dom.js';
import { state } from './session.js';

export const schemes: Record<SoundScheme, [string, string]> = {
  vanilla: ['纯原版', '只用游戏自带的声音，无需资源包。每种乐器能播放 25 个音高。'],
  auto: ['自动混合', '优先用原声，超出音域时借用其他底座，仍不够再用头颅。'],
  'no-heads': ['禁用头颅', '保留原声，音域不够时只借底座，音符盒上方留空。'],
  heads: ['全部头颅', '每个音符盒上放一个头颅，使用资源包播放指定声音。'],
  custom: ['自定义', '一条音轨可以写主旋律，另一条写伴奏。你可以让它们用不同的方式发声。'],
};
export const routeLabel: Record<SoundRoute, string> = {
  auto: '自动分配', vanilla: '游戏原声', base: '借用方块', head: '头颅',
};
export const sourceLabel = { note: '单独设置', track: '跟随音轨', project: '跟随全曲' };
export const option = (value: string, title: string) => `<option value="${value}">${title}</option>`;

export function schemeOptions(legacy = '沿用旧方案') {
  return option('', legacy) + soundSchemes.map(s => option(s, schemes[s][0])).join('');
}

export function creationModeOptions() {
  return soundSchemes.map(s => option(s, schemes[s][0])).join('');
}

export function playbackButton() {
  const scheme: SoundScheme | undefined = state.p.buildSoundScheme;
  const name = scheme ? schemes[scheme][0] : '旧工程方案';
  return btn({ 'data-a': 'playback-plan', 'aria-haspopup': 'dialog' },
    '<span class="mode-label">创作模式</span>' + name + ic('down', 14),
    '切换创作模式，对比原谱和游戏效果', '', !!state.trial, undefined, '创作模式 · ' + name);
}

export function allocationDisplay(event: SoundEvent) {
  const actual = !event.event ? '还没有地方发声' : event.head ? '头颅'
    : event.vanilla ? '游戏原声' : '借用' + base[event.slot] + '方块';
  const source = event.routeSource && sourceLabel[event.routeSource];
  const automatic = event.requestedRoute === 'auto';
  // One short sentence about what the player has to build, not how it was allocated.
  const detail = !event.event ? '' : [
    automatic && event.routeSource === 'note' ? '这个音单独设成了自动' : '',
    event.head ? '音符盒上方要空一格放头颅' + (event.slot >= 0 ? '，下面垫' + base[event.slot] : '')
      : !event.vanilla && automatic ? '这个方块原本没用到，资源包会换成本乐器的声音' : '',
    event.recording ? '用真实录音' : '',
    event.release ? '按谱面时长淡出' : '',
  ].filter(Boolean).join('，');
  return { actual, source, detail };
}

export function pitchIssue(issue: CircuitIssue, note?: { i: number; k: number }) {
  if (issue?.code !== 'pitch') return;
  const solution = '可改用「自动混合」，或在乐谱里调整音高';
  if (!note || !voices[note.i]) return { headline: '这个音超出原版音域', detail: solution };
  const { i, k } = note;
  return {
    headline: `${pitch(k, i)} 超出${voices[i].name}的原版音域（${pitch(0, i)}–${pitch(24, i)}）`,
    detail: solution,
  };
}
