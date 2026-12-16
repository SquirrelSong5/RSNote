import { $, dlg, tip } from './dom.js';
import { state } from './session.js';
import { push } from './history.js';
import { render } from './workspace.js';
import { decodeRef, loadBank, refreshAudio } from './audio.js';
import { autosave, save } from './projects.js';
import { all } from '../domain/score.js';

let pending,
  busy = false,
  failure;
const notice = $('#sync-notice');
const blocked = () =>
  state.drag ||
  state.trial ||
  dlg.open ||
  !!$('.fx-editor:popover-open,.fx-hit:active') ||
  $('#studio').inert ||
  !$('#popup').hidden ||
  !!$('select:open');

export function clearSync() {
  pending = null;
  failure = null;
  notice.hidden = true;
}
function describe(old, q) {
  const changed = [];
  let delta = 0;
  for (let i = 0; i < Math.max(old.tracks.length, q.tracks.length); i++) {
    const a = old.tracks[i],
      b = q.tracks[i];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    changed.push(b?.name || a.name);
    for (const tr of [b, a])
      for (const clip of tr?.clips || []) delta += clip.ns.length * (tr === b ? 1 : -1);
  }
  const name = changed[0]?.slice(0, 18);
  return (
    '已同步' +
    (name
      ? ' · ' + name + (changed.length > 1 ? ' 等 ' + changed.length + ' 轨' : '')
      : ' · ' + q.name.slice(0, 20)) +
    (delta ? ' · ' + (delta > 0 ? '+' : '') + delta + ' 音符' : '')
  );
}
async function apply(data) {
  const q = data.project,
    old = state.p;
  const previous = $('#studio').inert;
  $('#studio').inert = true;
  const differentRef = JSON.stringify(old.ref) !== JSON.stringify(q.ref);
  const differentBank =
    old.gameVersion !== q.gameVersion || JSON.stringify(old.samples) !== JSON.stringify(q.samples);
  try {
    if (differentRef) await decodeRef(q.ref);
    if (differentBank) await loadBank(q.gameVersion, q.samples);
    await window.desktop.accept(old.id, data.digest);
  } catch (error) {
    if (differentRef) await decodeRef(old.ref);
    if (differentBank) await loadBank(old.gameVersion, old.samples);
    throw error;
  } finally {
    $('#studio').inert = previous;
  }
  push('同步外部修改');
  if (!differentRef) q.ref = old.ref;
  state.p = q;
  state.dirty = false;
  state.savedAt = 0;
  state.draftAt = 0;
  state.draftRevision = null;
  state.focus = Math.min(state.focus, q.tracks.length - 1);
  if (!q.tracks[state.guide]) state.guide = -1;
  if (!q.ref) state.mode = 'rs';
  else if (state.autoReference && state.mode === 'ref' && all(q).length) state.mode = 'mix';
  if (state.mode !== 'ref') state.autoReference = false;
  state.sel = [];
  state.selected = [];
  state.edit = null;
  state.folded.delete(q.tracks[state.focus].group || (q.tracks[state.focus].aux ? '延音辅助' : ''));
  clearSync();
  render();
  refreshAudio();
  autosave();
  tip(describe(old, q) + ' · 可撤销');
}

let requested = false;
async function poll() {
  const current = state.p;
  if (!current || busy || blocked()) return;
  requested = false;
  busy = true;
  try {
    const data = await window.desktop.changes(current.id);
    if (state.p !== current) return;
    if (data?.unchanged) clearSync();
    else if (data) pending = data;
    if (!pending || blocked()) return;
    if (state.dirty) {
      notice.hidden = false;
      return;
    }
    await apply(pending);
  } catch (error) {
    pending = null;
    notice.hidden = true;
    if (state.p === current && failure !== error.message) {
      failure = error.message;
      tip('无法同步文件，已保留当前工程，请检查文件或另存');
    }
  } finally {
    busy = false;
    if (requested) void poll();
  }
}
$('#sync-copy').onclick = async () => {
  if (!blocked() && (await save(true))) clearSync();
};
$('#sync-read').onclick = async () => {
  if (!pending || busy || blocked()) return;
  if (!confirm('载入磁盘版本？本次修改可以撤销，如需永久保留请先另存。')) return;
  busy = true;
  try {
    await apply(pending);
  } catch (e) {
    tip(e.message);
  } finally {
    busy = false;
  }
};
// React to committed CLI writes immediately. Keep the stat fallback for external editors.
window.desktop?.onProjects?.((open) => {
  if (open || !state.p) return;
  requested = true;
  void poll();
});
setInterval(poll, 650);
