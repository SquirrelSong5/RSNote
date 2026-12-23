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

export function schemeOptions(legacy = legacyScheme) {
  return option('', legacy) + soundSchemes.map(s => option(s, schemes[s][0])).join('');
}

// 新建工程和「游戏声音」共用的二选一。
export function soundChoice(name: string, current?: SoundScheme) {
  const main = mainScheme(current);
  return `<div class="sound-choice" role="radiogroup" aria-label="游戏声音" id="${name}">${
    (['vanilla', 'auto'] as const).map(s => `<label><input type="radio" name="${name}" value="${s}"${
      main === s ? ' checked' : ''}><span><b>${schemes[s][0]}</b><small>${schemes[s][1]}</small></span></label>`).join('')
  }</div>`;
}

export function playbackButton() {
  const scheme: SoundScheme | undefined = state.p.buildSoundScheme;
  const name = scheme ? schemes[mainScheme(scheme)][0] : legacyScheme;
  const full = scheme && scheme !== mainScheme(scheme) ? name + ' · ' + schemes[scheme][0] : name;
  return btn({ 'data-a': 'playback-plan', 'aria-haspopup': 'dialog' },
    '<span class="mode-label">游戏声音</span>' + name + ic('down', 14),
    '游戏里怎么发声，对比乐谱和游戏里的效果', '', !!state.trial, undefined, '游戏声音 · ' + full);
}

// 「原版可用 / 需资源包」，放在「游戏声音」按钮后面。悬停或聚焦看原因，点开「游戏声音」。
// 有音在游戏里不响时改成「3 个音不响」，点一下跳到那个音，再点跳下一个。
export function packBadge() {
  const status = packNeed(state.p);
  if (status.silent.length)
    return btn({ 'data-a': 'silent' }, ic('alert', 14) + status.label, status.message + '。点一下定位',
      'pack-badge has-silent', !!state.trial, undefined, status.message);
  return btn({ 'data-a': 'pack-status', 'aria-haspopup': 'dialog' },
    ic(status.needsPack ? 'pack' : 'check', 14) + status.label, status.message,
    'pack-badge', !!state.trial, undefined, status.message);
}

// 工程用了 GPL 音色时，在「需资源包」后面加一个提醒。悬停或聚焦看许可和影响，点开录音详情。
export function licenseBadge() {
  const [notice] = licenseNotices(state.p);
  if (!notice) return '';
  return btn({ 'data-a': 'samples', 'aria-haspopup': 'dialog', id: 'license-notice' },
    ic('alert', 14) + 'GPL 音色', notice.message + '。' + notice.fix, 'pack-badge', !!state.trial, undefined,
    notice.message);
}

/** 当前选中的是不响的音时给下一个，否则给第一个。 */
export function nextSilent() {
  const { silent } = packNeed(state.p);
  return silent[(silent.findIndex((s) => state.selected.includes(s.noteId)) + 1) % silent.length];
}

// 轨头小图标。整首都原版可用时不加，免得每条轨都多一个记号。
export function trackPackMark(r: number) {
  const status = packNeed(state.p);
  const track = status.tracks[r];
  // 有不响的音时，轨头已有「建造受限」提醒，不再叠一个图标。
  if (!status.needsPack || !track || track.silent.length) return '';
  return `<button type="button" class="pack-mark${track.needsPack ? ' needs-pack' : ''}" data-a="pack-status" ` +
    `data-tip="${esc(track.message)}" aria-label="${esc(track.message)}" aria-haspopup="dialog"${state.trial ? ' disabled' : ''}>` +
    ic(track.needsPack ? 'pack' : 'check', 13) + '</button>';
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
