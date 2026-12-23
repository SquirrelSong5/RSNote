import { state } from './session.js';

const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
const x = () => state.cursor * state.z;
const outside = (width: number) => x() < state.scroll || x() > state.scroll + width - 16;

/** Brings the playhead into view at once, for seeking and starting. */
export function locatePlayhead(width: number) {
  if (!state.followPlayhead || state.drag || !outside(width)) return false;
  state.scroll = Math.max(0, x() - 40);
  return true;
}

/**
 * Moves the view with the playhead during playback, one display frame at a
 * time. The playhead settles a third of the way in. A manual pan ends this
 * until playback starts again or the user locates a position.
 */
export function glide(width: number, elapsed: number) {
  if (!state.followPlayhead || state.drag) return false;
  if (outside(width) || still?.matches) return locatePlayhead(width);
  const target = Math.max(0, x() - width * 0.35);
  if (target <= state.scroll) return false;
  const before = state.scroll;
  state.scroll += (target - before) * (1 - Math.exp(-Math.min(100, elapsed) / 160));
  return state.scroll !== before;
}
