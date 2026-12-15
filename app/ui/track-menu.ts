import {selectRail} from './roll-tracks.ts';
import { healthCommand } from './adapt-context.ts';
import { pop } from './dom.js';
import { state } from './session.js';
import { chooseTrack, render } from './workspace.js';
import { autosave } from './projects.js';

export function trackMenu(r: number, anchor: HTMLElement, source: 'more' | 'context') {
  const rect = anchor.getBoundingClientRect();
  const action = anchor.dataset.a ?? 'options:' + r;
  chooseTrack(r);
  render();
  // Rendering replaces the rail, so Escape needs the new button.
  const trigger = document.querySelector<HTMLElement>(
    anchor.matches('.rail') ? `#trackList [data-r="${r}"] .rail` : `#trackList [data-a="${action}"]`,
  );
  pop(
    rect.x,
    rect.bottom,
    [
      ['trackname', '重命名音轨'],
      ['playback-track', '查看音轨发声方式…'],
      source === 'context' && ['instrument:' + r, '更换整轨音色'],
      healthCommand,
      ['group', '新建分组…'],
      ['droptrack', '删除音轨', '', state.p.tracks.length === 1],
    ],
    trigger,
  );
}

export function trackMenuKey(e: KeyboardEvent) {
  const target = e.target as HTMLElement;
  if (target.matches('#trackList [data-r] .rail') && ['Enter', ' '].includes(e.key)) {
    e.preventDefault();
    if (!state.trial && !e.repeat) {
      const r = Number(target.parentElement.dataset.r);
      if(state.writing)selectRail(e,r);else{chooseTrack(r);render()}
      document.querySelector<HTMLElement>(`#trackList [data-r="${r}"] .rail`)?.focus();
      autosave();
    }
    return true;
  }
  if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return false;
  const button = target.closest<HTMLElement>(
    '#trackList [data-r] .rail, #trackList [data-r] .rail :is(button,.base-list)',
  );
  if (!button) return false;
  e.preventDefault();
  if (!state.trial && !e.repeat)
    trackMenu(Number(button.closest<HTMLElement>('[data-r]').dataset.r), button, 'context');
  return true;
}
