import { dlg } from './dom.js';
import { state } from './session.js';
import { chooseTrack, changeView, render, viewWidth } from './workspace.js';

export function locatePlaybackNote(r: number, t: number, noteId?: string) {
  const n = state.p.tracks[r]?.clips.flatMap(c => c.ns).find(n => n.id === noteId);
  dlg.close();
  if (!state.p.tracks[r]) return;
  chooseTrack(r);
  const tick = n?.t ?? (Number.isFinite(t) ? t : state.cursor);
  state.scroll = Math.max(0, tick * state.z - viewWidth() * 0.25);
  state.followPlayhead = true;
  changeView(true, tick);
  if (n) {
    state.selected = [n.id];
    render(true);
  }
}
