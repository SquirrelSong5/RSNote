import { licenseNotices } from '../domain/sound-license.ts';
import { refreshList } from './project-list.js';
import { clearSync } from './sync.js';
import { invite, savedProject } from './repository.js';
import { finishTrial } from './trial.js';
import { drawLandscape } from './landscape.js';
import { stopShowcase } from './showcase.js';
import { curr } from './history.js';
import { resetTools, defaultZoom, render } from './workspace.js';
import { versionDialog } from './versions.js';
import { pause, decodeRef, loadBank } from './audio.js';
import { $, ask, hideTip, reason, say, tip } from './dom.js';
import { state } from './session.js';
import { D } from './media.js';
import { guideProject } from './onboarding.ts';
import { hideRecovery, showRecovery } from './project-history.ts';
import { uid, clamp, all } from '../domain/score.js';
// card: the import confirmation (see versionDialog). card.after runs once the project is open.
export function createProject(q, card = undefined) {
  return versionDialog(
    q,
    async (gameVersion, name, buildSoundScheme) => {
      const project = { ...(card?.project?.() ?? q), name, gameVersion, buildSoundScheme };
      card?.check?.(project);
      await enter(project);
      if (state.p === project) card?.after?.();
    },
    true,
    card,
  );
}
async function enter(q, view = {}, dirty = false, versionFile = '') {
  stopShowcase();
  if (state.trial) return tip('请先结束试改');
  pause();
  clearTimeout(timerSave);
  if (state.p && !$('#studio').hidden && !(await persist())) return;
  tip('正在准备工程…');
  await decodeRef(q.ref);
  await loadBank(q.gameVersion, q.samples);
  resetTools();
  clearSync();
  hideRecovery();
  state.p = q;
  state.versionFile = versionFile;
  state.p.revision ??= uid();
  state.focus = clamp(view.focus || 0, 0, state.p.tracks.length - 1);
  state.writing = view.writing !== false;
  state.gallery = !state.writing;
  state.edit = null;
  state.sel = [];
  state.selected = [];
  state.cursor = view.cursor || 0;
  state.z = view.z || defaultZoom();
  state.scroll = view.scroll || 0;
  state.range = view.range || null;
  state.loop = view.loop || null;
  state.beat = !!view.beat;
  state.pro = !!view.pro;
  state.trial = null;
  state.before = false;
  state.mode = q.ref && !all(state.p).length ? 'ref' : 'rs';
  state.autoReference = state.mode === 'ref';
  state.guide = Number.isInteger(view.guide) && state.p.tracks[view.guide] ? view.guide : -1;
  state.historyList = [];
  state.future = [];
  state.dirty = dirty;
  state.draftAt = 0;
  state.draftRevision = null;
  state.savedAt = 0;
  state.collapsed = false;
  state.folded = new Set(!curr().aux ? ['延音辅助'] : []);
  state.tool = 'pen';
  $('#invite')?.remove();
  $('#home').hidden = true;
  $('#studio').hidden = false;
  hideTip();
  // 只在第一次说，以后不再挡住界面。
  if (q.gameVersion && (!D.bank || D.missing.length) && !localStorage.getItem('sound-tip')) {
    localStorage.setItem('sound-tip', 'shown');
    tip(D.bank
      ? 'Java ' + q.gameVersion + ' 缺 ' + D.missing.length + ' 种乐器的游戏声音，先用近似音试听'
      : '还没下载 Java ' + q.gameVersion + ' 的游戏声音，先用近似音试听');
  }
  const rows = $('.trackRows');
  if (rows) rows.scrollTop = 0;
  render(true);
  const [notice] = licenseNotices(q);
  if (notice) tip(notice.message + '。悬停「GPL 音色」看影响');
  guideProject();
  autosave();
}
let timerSave;
export function envelope() {
  return {
    format: 'RSNote-prototype-1',
    schema: 1,
    project: state.p,
    view: {
      cursor: state.cursor,
      z: state.z,
      scroll: state.scroll,
      focus: state.focus,
      writing: state.writing,
      guide: state.guide,
      range: state.range,
      loop: state.loop,
      beat: state.beat,
      pro: state.pro,
    },
  };
}
export const draftEnabled = () => localStorage.getItem('autoDraft') !== 'off';
export function showSaveStatus() {
  const label = $('#session');
  if (!state.p || !label) return;
  // 只有两种字：已保存、未保存。自动备份在幕后，失败时才提示。
  const time = (ms) =>
    new Date(ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  if (state.dirty) label.textContent = '未保存';
  else label.textContent = state.savedAt ? '已保存 ' + time(state.savedAt) : '';
}
export function setAutoDraft(enabled) {
  localStorage.setItem('autoDraft', enabled ? 'on' : 'off');
  autosave();
}
// 退出或切换前，等上一次自动备份写完，避免旧内容覆盖较新的备份。
let draftWrite = Promise.resolve();
export const flushDraft = () => persist();
function persist(automatic = false) {
  draftWrite = draftWrite.then(() => writeDraft(automatic));
  return draftWrite;
}
async function writeDraft(automatic) {
  try {
    if (!state.p || (automatic && !draftEnabled())) return true;
    if (state.trial) return false;
    const p = state.p,
      revision = p.revision;
    // 没改过的示例不记进最近的工程。
    if (revision === state.sample) return true;
    await window.desktop.draft(envelope());
    if (state.p !== p || state.trial) return false;
    if (p.revision !== revision) return automatic ? false : writeDraft(false);
    if (state.draftRevision !== revision) {
      state.draftAt = Date.now();
      state.draftRevision = revision;
      showSaveStatus();
    }
    return true;
  } catch (err) {
    console.error(err);
    say('自动备份失败，请按 Ctrl+S 保存工程');
    return false;
  }
}
function autosave() {
  clearTimeout(timerSave);
  if (state.p && draftEnabled()) timerSave = setTimeout(() => persist(true), 500);
}
async function home() {
  if (state.trial) return tip('请先结束试改');
  pause();
  clearTimeout(timerSave);
  if (!(await persist())) return;
  clearSync();
  hideRecovery();
  $('#recent').replaceChildren();
  state.p = null;
  hideTip();
  $('#studio').hidden = true;
  $('#home').hidden = false;
  guideProject();
  document.title = 'RSNote · 红石音乐编辑器';
  drawLandscape();
  invite();
  await refreshList();
}
async function recover(id) {
  try {
    const { project, view, backup, dirty, offline, recovered, digest } = await window.desktop.read(id);
    await enter(project, view, dirty);
    if (recovered) {
      // 先处理找回的修改，别让提示盖住按钮。
      hideTip();
      showRecovery(recovered, digest);
    }
    if (backup) tip('自动备份损坏，已用更早的一份打开');
    if (offline) tip('原文件打不开，已打开自动备份');
  } catch (e) {
    say('这个工程打不开。' + reason(e));
  }
}
async function output(name, data, credits) {
  return window.desktop.output(name, new Uint8Array(data), credits);
}
let saving = false;
async function save(as = false) {
  if (!state.p || saving) return false;
  if (state.trial) return tip('请先结束试改');
  const p = state.p,
    revision = p.revision;
  saving = true;
  try {
    if (!(await window.desktop.save(envelope(), as))) return false;
  } catch (err) {
    say('没有保存成功。' + reason(err));
    return false;
  } finally {
    saving = false;
  }
  if (state.p !== p || p.revision !== revision) return false;
  state.dirty = false;
  if (as) state.versionFile = '';
  state.savedAt = Date.now();
  render();
  clearSync();
  hideRecovery();
  savedProject();
  autosave();
  return true;
}
window.desktop.onClose(async () => {
  if (state.trial && !(await ask('试改还没采用，放弃并关闭？', '放弃并关闭'))) return window.desktop.finish(false);
  if (state.trial) finishTrial(false);
  clearTimeout(timerSave);
  window.desktop.finish(await persist());
});
export { autosave, enter, recover, home, save, output };
