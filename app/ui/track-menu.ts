import { selectRail, visibleTrack } from './roll-tracks.ts';
import { rangeLock } from './roll-pitch.ts';
import { pop } from './dom.js';
import { groupName } from './groups.js';
import { state } from './session.js';
import { chooseTrack, render } from './workspace.js';

export function trackMenu(r: number, anchor: HTMLElement) {
  const rect = anchor.getBoundingClientRect();
  const action = anchor.dataset.a ?? 'options:' + r;
  chooseTrack(r);
  render();
  // Rendering replaces the rail, so Escape needs the new button.
  const locked = rangeLock();
  const mine = groupName(state.p.tracks[r]);
  const groups = state.p.tracks.filter((t, i, all) => groupName(t) && all.findIndex((o) => groupName(o) === groupName(t)) === i);
  const trigger = document.querySelector<HTMLElement>(
    anchor.matches('.rail') ? `#trackList [data-r="${r}"] .rail` : `#trackList [data-a="${action}"]`,
  );
  pop(
    rect.x,
    rect.bottom,
    [
      ['trackname', '重命名音轨'],
      ...(state.p.buildSoundScheme === 'custom' ? [['playback-track', '这条轨在游戏里的声音…']] : []),
      ['brush', '换音色…'],
      ...(state.writing ? [['visibility:' + r, visibleTrack(r) ? '隐藏音符' : '显示音符']] : []),
      ...(state.writing && locked !== undefined ? [['rollRange', '只写原版音域', '', false, locked]] : []),
      null,
      ['group', '新建分组…'],
      // 拖轨头也能换组，这里给键盘用。
      ...groups.filter((t) => groupName(t) !== mine).map((t) => ['togroup:' + state.p.tracks.indexOf(t), '移到「' + groupName(t) + '」']),
      ...(mine ? [['togroup', '移出分组']] : []),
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
      selectRail(r);
      document.querySelector<HTMLElement>(`#trackList [data-r="${r}"] .rail`)?.focus();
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
    trackMenu(Number(button.closest<HTMLElement>('[data-r]').dataset.r), button);
  return true;
}
