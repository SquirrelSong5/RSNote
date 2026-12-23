import { validate } from '../domain/validate.js';
import { showPreviewEnd } from '../domain/show.ts';
import { autosave } from './projects.js';
import { render, revealTrack } from './workspace.js';
import { uid } from '../domain/score.js';
import { tip } from './dom.js';
import { loadBank, pause, audioRef, hush, refreshAudio, decodeRef } from './audio.js';
import { state } from './session.js';
const curr = () => state.p.tracks[state.focus],
  findClip = (id) => state.p.tracks.flatMap((r) => r.clips).find((c) => c.id === id),
  editing = () => state.edit && findClip(state.edit);
function length() {
  return Math.max(
    1,
    ...(state.p.cues ?? []).map((c) => c.t + Math.ceil(c.duration * 10)),
    ...state.p.tracks.map((t) => Math.max(0, ...t.clips.map((c) => c.b))),
    state.p.ref ? Math.ceil(audioRef.duration * 10 + state.p.shift) : 0,
  );
}
// Stage hits extend navigation and playback, without padding audio exports.
export function timelineLength() {
  return (state.p.stage ?? []).reduce((end, event) => Math.max(end, event.t + 1), Math.max(length(), showPreviewEnd(state.p.show)));
}
function snap() {
  return {
    buildRule: structuredClone(state.p.buildRule),
    buildSpatial: structuredClone(state.p.buildSpatial),
    buildRange: state.p.buildRange,
    buildSoundMode: state.p.buildSoundMode,
    buildSoundScheme: state.p.buildSoundScheme,
    buildRelease: state.p.buildRelease,
    buildRouting: state.p.buildRouting,
    buildSupport: state.p.buildSupport,
    buildLayout: state.p.buildLayout,
    buildWidth: state.p.buildWidth,
    cues: state.p.cues,
    samples: state.p.samples,
    stage: state.p.stage,
    show: state.p.show,
    tracks: structuredClone(state.p.tracks),
    marks: structuredClone(state.p.marks),
    bpm: state.p.bpm,
    origin: state.p.origin,
    meter: state.p.meter,
    shift: state.p.shift,
    lyrics: state.p.lyrics,
    ref: state.p.ref,
    name: state.p.name,
    gameVersion: state.p.gameVersion,
  };
}
function push(label, s = snap()) {
  state.historyList.push({ label, s });
  if (state.historyList.length > 32) state.historyList.shift();
  state.future = [];
}
function update(label, fn, keepPreview = false) {
  if (state.trial) return tip('先采用或放弃试改');
  const prior = snap(),
    focus = state.focus;
  try {
    fn();
    validate({ format: 'RSNote-prototype-1', project: state.p });
  } catch (error) {
    Object.assign(state.p, prior);
    state.focus = focus;
    state.selected = [];
    state.sel = [];
    render();
    tip(error.message);
    return;
  }
  push(label, prior);
  changed(keepPreview);
}
function changed(keepPreview = false) {
  if(!keepPreview)hush();
  state.p.revision = uid();
  state.dirty = true;
  refreshAudio();
  render();
  autosave();
}
async function undo(re = false) {
  if (state.trial) return tip('先采用或放弃试改');
  const a = re ? state.future : state.historyList,
    b = re ? state.historyList : state.future;
  if (!a.length) return;
  let { label, s } = a.pop();
  b.push({ label, s: snap() });
  if (s.ref !== state.p.ref) await decodeRef(s.ref);
  if (s.gameVersion !== state.p.gameVersion || s.samples !== state.p.samples) {
    pause();
    await loadBank(s.gameVersion, s.samples);
  }
  Object.assign(state.p, s);
  if (!state.p.ref) state.mode = 'rs';
  state.focus = Math.min(state.focus, state.p.tracks.length - 1);
  state.sel = state.sel.filter(findClip);
  state.selected = [];
  if (state.edit && !curr().clips.some((c) => c.id === state.edit)) state.edit = null;
  state.folded.delete(curr().group || (curr().aux ? '延音辅助' : ''));
  changed();
  revealTrack();
  tip((re ? '重做　' : '撤销　') + label);
}
/** Drops the last edit without a redo step, for a gesture cancelled halfway. */
function takeBack() {
  Object.assign(state.p, state.historyList.pop().s);
  state.selected = [];
  changed();
}

export { takeBack, length, curr, update, snap, push, changed, findClip, undo };
