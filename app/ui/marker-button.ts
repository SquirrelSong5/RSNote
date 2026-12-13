import { tool } from './dom.js';

export const markerHint = ['在播放头位置添加标记', 'M'] as const;

export function markerButton(disabled: boolean) {
  return tool({ 'data-a': 'mark', 'aria-keyshortcuts': markerHint[1] }, '添加标记', {
    icon: 'flag',
    size: 14,
    hint: markerHint[0],
    disabled,
  });
}
