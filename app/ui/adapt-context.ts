import { state } from './session.js';
import { pop } from './dom.js';

export const fitCommand = ['adapt:fit', '整曲变速与移调…'];
export const healthCommand = ['adapt:health', '音乐体检（整个工程）'];

export function selectionMenu(el: HTMLElement) {
  const rect = el.getBoundingClientRect();
  const name = state.selected.length ? '所选音符' : '所选片段';
  pop(
    rect.x,
    rect.bottom,
    [
      ['trial', '试改' + name + '的时间与音高'],
      ['playback-selection', '查看' + name + '的发声方式…'],
      ...(!state.selected.length
        ? [
            ['dup', '复制片段', 'Ctrl D'],
            ['split', '在播放头处拆分', 'S'],
          ]
        : []),
      ['del', '删除' + name, 'Del'],
      null,
      healthCommand,
    ],
    el,
  );
}
