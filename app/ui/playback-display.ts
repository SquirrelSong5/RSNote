import { soundSchemes, type SoundEvent, type SoundRoute, type SoundScheme } from '../domain/sound-plan.ts';
import type { CircuitIssue } from '../domain/circuit.ts';
import { base, pitch } from '../domain/score.js';
import { voices } from '../domain/catalog.js';
import { btn, esc, ic } from './dom.js';
import { packNeed } from '../domain/pack-need.ts';
import { licenseNotices } from '../domain/sound-license.ts';
import { state } from './session.js';

// 游戏声音：主界面只有前两项，其余三项收在「进阶」。.rsn 和 CLI 仍用这五个值。
export const schemes: Record<SoundScheme, [string, string]> = {
  vanilla: ['只用游戏原声', '不用装资源包。每种乐器 25 个音高，超出的音会标出来。'],
  auto: ['允许资源包', '可以用录音和更宽的音域，导出时一起给资源包。'],
  'no-heads': ['音符盒上方要留空', '允许资源包，但不放头颅。音域不够时借用其他方块。'],
  heads: ['每个音都用头颅', '每个音符盒上方放一个头颅，单独指定声音。'],
  custom: ['按音轨或音符指定', '比如伴奏用游戏原声，主旋律用头颅。'],
};
export const legacyScheme = '旧版设置（保持不变）';
export const advancedSchemes = ['no-heads', 'heads', 'custom'] as const;
// 主界面的两项：只用游戏原声，或允许资源包（含三个进阶项）。
export const mainScheme = (scheme?: SoundScheme) => scheme && (scheme === 'vanilla' ? 'vanilla' : 'auto');
export const routeLabel: Record<SoundRoute, string> = {
  auto: '自动分配', vanilla: '游戏原声', base: '借用方块', head: '头颅',
};
export const sourceLabel = { note: '单独设置', track: '跟随音轨', project: '跟随全曲' };
export const option = (value: string, title: string) => `<option value="${value}">${title}</option>`;

// 新建工程和「游戏声音」共用的二选一。
export function soundChoice(name: string, current?: SoundScheme) {
  const main = mainScheme(current);
  return `<div class="sound-choice" role="radiogroup" aria-label="游戏声音" id="${name}">${
    (['vanilla', 'auto'] as const).map(s => `<label><input type="radio" name="${name}" value="${s}"${
      main === s ? ' checked' : ''}><span><b>${schemes[s][0]}</b><small>${schemes[s][1]}</small></span></label>`).join('')
  }</div>`;
}

// 顶栏只有这一个入口，直接写结果：原版可用、需要资源包，或几个音不响。
export function soundButton() {
  const { silent, needsPack, label, message } = packNeed(state.p);
  return btn({ 'data-a': 'playback-plan', 'aria-haspopup': 'dialog' },
    ic(silent.length ? 'alert' : needsPack ? 'pack' : 'check', 14) + label, message,
    'pack-badge' + (silent.length ? ' has-silent' : ''), !!state.trial, undefined, '游戏声音 · ' + message);
}

// 工程用了 GPL 音色时，在「需要资源包」后面加一个提醒。悬停或聚焦看许可和影响，点开用到的录音。
export function licenseBadge() {
  const [notice] = licenseNotices(state.p);
  if (!notice) return '';
  return btn({ 'data-a': 'samples', 'aria-haspopup': 'dialog', id: 'license-notice' },
    ic('alert', 14) + 'GPL 音色', notice.message + '。' + notice.fix, 'pack-badge', !!state.trial, undefined,
    notice.message);
}

// 轨头小图标，只标真的需要资源包的轨。有不响的音时轨头已有提醒，不再叠一个。
export function trackPackMark(r: number) {
  const track = packNeed(state.p).tracks[r];
  if (!track?.needsPack || track.silent.length) return '';
  return `<span class="pack-mark" role="img" data-tip="${esc(track.message)}" aria-label="${esc(track.message)}">${ic('pack', 13)}</span>`;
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
  const solution = '可在「游戏声音」里选「允许资源包」，或在乐谱里调整音高';
  if (!note || !voices[note.i]) return { headline: '这个音超出原版音域', detail: solution };
  const { i, k } = note;
  return {
    headline: `${pitch(k, i)} 超出${voices[i].name}的原版音域（${pitch(0, i)}–${pitch(24, i)}）`,
    detail: solution,
  };
}
