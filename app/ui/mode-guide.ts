import { soundSchemes, type SoundScheme } from '../domain/sound-scheme.ts';
import { ic } from './icons.ts';

export function modeGuideButton(selectId: string) {
  return `<button type="button" class="mode-guide" data-mode-guide="${selectId}" data-tip="创作模式图解" aria-pressed="false">${ic('info', 15)}模式图解</button>`;
}

const explanations: Record<SoundScheme, [string, string]> = {
  vanilla: ['纯原版', '无需资源包。每种乐器有 25 个音高，超出范围或指定了实录时要调整。'],
  auto: ['自动混合', '拿不准就选它。先用原声，再借空闲底座，底座不够才加头颅。'],
  'no-heads': ['禁用头颅', '上方要留空时选它。只用原声和空闲底座，底座不够时要调整。'],
  heads: ['全部头颅', '每个音符盒单独指定声音，不占用其他底座的音色。上方要留一格放头颅。'],
  custom: ['自定义', '比如伴奏用原声，主旋律用头颅。单独设置的音符优先，其次看所在音轨，其他音自动混合。'],
};

export function guideContent(current: string) {
  const stack = (label: string, caption: string, drawing: string) =>
    `<div>${drawing}<b>${label}</b><small>${caption}</small></div>`;
  return `<strong>音符盒怎么发声？</strong>
    <div class="mode-stacks">
      ${stack('游戏原声', '下方是底座', blockDrawing('dirt', '泥土', 'plain'))}
      ${stack('跨底座', '换下方的方块', blockDrawing('glowstone', '荧石', 'plain'))}
      ${stack('头颅发声', '在上方加头颅', blockDrawing('dirt', '泥土', 'head'))}
    </div>
    <div class="mode-example">底座是音符盒下方的方块。例如，竖琴弹不到的高音，可以借用荧石底座，用资源包把电子琴声换成高音竖琴。</div>
    <div class="mode-table">${soundSchemes.map(id => {
      const [name, text] = explanations[id];
      return `<div${id === current ? ' aria-current="true"' : ''}><b>${name}${id === current ? '<small>当前</small>' : ''}</b><span>${text}</span></div>`;
    }).join('')}</div>
    <div class="mode-limit">跨底座（Java 1.16.5 起）和头颅（Java 1.20 起）需要在游戏中启用随工程导出的声音资源包。借用底座会影响世界里使用同一种声音的其他音符盒。</div>`;
}

export function blockDrawing(base: 'dirt' | 'glowstone', label: string, stack?: 'plain' | 'head') {
  const head = stack === 'head';
  const view = stack ? '0 -25 80 98' : '0 0 80 72';
  const texture =
    base === 'dirt'
      ? '<path class="guide-dirt-specks" d="M15 56l4 2m8 1 4 2m-6 2 3 1m23-5 4-2m5-3 4-2m-23 10 4-2"/>'
      : '<path class="guide-glowstone-specks" d="m13 53 7 2v5l-7-3zm12 5 9 3v5l-9-3zm21 3 8-3v5l-8 3zm13-5 8-3v4l-8 4z"/>';
  return (
    '<svg class="guide-block guide-block-' +
    base +
    '" viewBox="' + view + '" role="img" aria-label="' +
    (head ? '头颅放在音符盒上，' : '') + '音符盒下方是' +
    label +
    '">' +
    '<path class="guide-base-top" d="M40 35 71 47 40 60 9 47Z"/>' +
    '<path class="guide-base-side" d="M9 47 40 60v11L9 58ZM40 60l31-13v11L40 71Z"/>' +
    texture +
    '<path class="guide-box-top" d="M40 1 71 13 40 26 9 13Z"/>' +
    '<path class="guide-box-side" d="M9 13 40 26v22L9 35ZM40 26l31-13v22L40 48Z"/>' +
    '<path class="guide-box-grille" d="m18 13 22-9 22 9-22 9zm9-3 23 9m-15-13 23 9m-31 2 23-9m-15 13 23-10"/>' +
    (head ? '<g stroke="#493b30" stroke-width="1.4"><path fill="#d7c3a6" d="M22-15 40-23 58-15 40-7Z"/>' +
      '<path fill="#f1dfbf" d="M22-15 40-7V13L22 5Z"/><path fill="#b49a7d" d="M40-7 58-15V5L40 13Z"/>' +
      '<path fill="#372f2a" stroke="none" d="M25-7l4 2v5l-4-2zm9 4 4 2v5l-4-2z"/></g>' : '') +
    '</svg>'
  );
}
