import { state } from './session.js';

// Locate immediately, including paused seeks that have no audio timer.
export function followPlayhead(viewWidth: () => number) {
  if (!state.followPlayhead || state.drag) return false;
  const x = state.cursor * state.z;
  if (x >= state.scroll && x <= state.scroll + viewWidth() - 16) return false;
  state.scroll = Math.max(0, x - 40);
  return true;
}
