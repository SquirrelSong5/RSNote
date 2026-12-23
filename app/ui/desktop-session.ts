import { writeDiagnostics } from '../domain/write-diagnostics.ts';
import { groupName, toggleGroup } from './groups.js';
import { recordingWarnings } from '../domain/recording-layers.ts';
import { state as s } from './session.js';
import { dlg } from './dom.js';
import { playing, decodeRef, loadBank } from './audio.js';
import { draftEnabled, envelope, setAutoDraft } from './projects.js';
import { buildDetailsShown, setBuildDetails } from './build-details.ts';
import { setVelocityLane, velocityHeights, velocityLane } from './velocity-lane.ts';
import { savedRailWidth, setRailWidth } from './rail-width.ts';
import { render, renderViewport, chooseTrack, revealTrack } from './workspace.js';
import { prepareZoom, changeZoom } from './time-zoom.ts';
import { applyTheme } from './theme.js';
import { shortcutList } from './help.ts';
import { lessonStatus } from './onboarding.ts';
import { desktopActivity, displaySettings } from './cli-activity.ts';
import { rollDrag } from './roll-drag.ts';
import { undo, push, changed } from './history.js';
import { all, vis } from '../domain/score.js';
import { edit } from '../domain/edit.js';

function status() {
  if (!s.p) return { connected: true, project: null };
  return {
    connected: true,
    project: s.p.name,
    id: s.p.id,
    revision: s.p.revision,
    dirty: s.dirty,
    playing,
    trial: !!s.trial,
    track: s.focus + 1,
    selected: s.selected,
    clips: s.sel,
    folded: [...s.folded],
    followPlayhead: s.followPlayhead,
    ...envelope().view,
    undo: s.historyList.map((h) => h.label).reverse(),
    redo: s.future.map((h) => h.label).reverse(),
  };
}

function keys(o: Record<string, unknown>, allowed: string[], flags: string[] = []) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw Error('需要 JSON 对象');
  for (const k of Object.keys(o)) {
    if (flags.includes(k)) {
      if (typeof o[k] !== 'boolean') throw Error(k + ' 需要布尔值');
    } else if (!allowed.includes(k)) throw Error('未知字段 ' + k);
  }
}
async function preferences(o) {
  keys(o, ['directory', 'theme', 'railWidth', 'velocityHeight'], ['autoUpdate', 'autoDraft', 'marks', 'follow', 'buildDetails', 'velocityShown']);
  if ('theme' in o && !['dark', 'light'].includes(o.theme))
    throw Error('theme 仅支持 dark 或 light');
  if (o.follow && !s.p) throw Error('请先打开工程');
  if (o.directory !== undefined || o.autoUpdate !== undefined)
    await window.desktop.preferences('configure', {
      directory: o.directory,
      autoUpdate: o.autoUpdate,
    });
  if (o.theme) {
    localStorage.setItem('appearance', o.theme);
    applyTheme(o.theme);
  }
  if (o.autoDraft !== undefined) setAutoDraft(o.autoDraft);
  if (o.buildDetails !== undefined) await setBuildDetails(o.buildDetails);
  if (o.railWidth !== undefined) await setRailWidth(o.railWidth);
  if (o.velocityHeight !== undefined || o.velocityShown !== undefined) {
    const { min, max } = velocityHeights;
    if (o.velocityHeight !== undefined && !(Number.isInteger(o.velocityHeight) && o.velocityHeight >= min && o.velocityHeight <= max))
      throw Error('velocityHeight 需要 ' + min + ' 至 ' + max + ' 的整数像素');
    await setVelocityLane({ height: o.velocityHeight, shown: o.velocityShown }, renderViewport);
  }
  const prefs = await window.desktop.preferences('get');
  return {
    directory: prefs.directory,
    autoUpdate: prefs.auto,
    update: prefs.update.phase,
    theme: document.documentElement.dataset.theme,
    autoDraft: draftEnabled(),
    buildDetails: buildDetailsShown(),
    railWidth: savedRailWidth(),
    ...velocityLane(),
    ...displaySettings(o),
  };
}
function view(o) {
  keys(
    o,
    ['page', 'track', 'start', 'end', 'cursor', 'select', 'zoom'],
    ['fold', 'loop', 'followPlayhead'],
  );
  const valid = (n: number) => Number.isInteger(n) && n >= 0 && n <= 360000;
  if ('track' in o && (!valid(o.track) || o.track < 1 || o.track > s.p.tracks.length))
    throw Error('音轨编号无效');
  if ('page' in o && !['write', 'arrange', 'fit'].includes(o.page)) throw Error('page 无效');
  if ('cursor' in o && !valid(o.cursor)) throw Error('cursor 无效');
  if ('zoom' in o && (!Number.isFinite(o.zoom) || o.zoom <= 0 || o.zoom > 64 || o.page === 'fit'))
    throw Error('zoom 无效');
  if ('select' in o && !['notes', 'clips', 'clear'].includes(o.select)) throw Error('select 无效');
  const ranged = 'start' in o || 'end' in o;
  if (ranged && (!valid(o.start) || !valid(o.end) || o.end <= o.start))
    throw Error('需要有效的 start 和 end');
  const range = ranged ? [o.start, o.end] : s.range;
  if ((o.loop || ['notes', 'clips'].includes(o.select)) && !range)
    throw Error('请指定选区 start、end');
  if (
    (o.select === 'notes' && o.page && o.page !== 'write') ||
    (o.select === 'clips' && o.page === 'write')
  )
    throw Error('选择类型与视图不匹配');
  const index = o.track === undefined ? s.focus : o.track - 1;
  const track = s.p.tracks[index],
    group = groupName(track);
  if (o.fold && !group) throw Error('此音轨没有分组');
  if (o.fold && o.select && o.select !== 'clear') throw Error('不能同时折叠和选择组内内容');
  if (o.track !== undefined) chooseTrack(index);
  if (o.page || o.select === 'notes' || o.select === 'clips') {
    s.writing = o.select === 'notes' || o.page === 'write';
    s.gallery = !s.writing;
    s.selected = [];
    s.sel = [];
    s.edit = null;
  }
  if (o.fold === true) {
    if (!s.folded.has(group)) toggleGroup(index);
  } else if (o.fold === false || o.track || o.select) s.folded.delete(group);
  if (ranged) s.range = range;
  if (o.loop !== undefined) s.loop = o.loop ? [...range] : null;
  if (o.cursor !== undefined || ranged) s.cursor = o.cursor ?? o.start;
  if (o.select === 'clear') {
    s.selected = [];
    s.sel = [];
    s.range = null;
  }
  if (o.select === 'notes')
    s.selected = track.clips.flatMap((c) =>
      c.ns.filter((n) => vis(c, n) && n.t >= range[0] && n.t < range[1]).map((n) => n.id),
    );
  if (o.select === 'clips')
    s.sel = track.clips.filter((c) => c.b > range[0] && c.a < range[1]).map((c) => c.id);
  if (o.page === 'fit') prepareZoom(true);
  else if (o.zoom !== undefined) changeZoom(o.zoom);
  if (o.followPlayhead !== undefined) s.followPlayhead = o.followPlayhead;
  render(ranged || o.cursor !== undefined);
  if (o.fold !== true) revealTrack();
}
async function execute({
  action,
  options: o,
  revision,
}: {
  action: string;
  revision?: string;
  options: any;
}) {
  if (action === 'status') return status();
  if (action === 'shortcuts') return shortcutList();
  if (action === 'guide' && !o.lesson) return lessonStatus();
  if (action === 'settings' && o && Object.keys(o).length === 0) return preferences(o);
  if (revision !== undefined && s.p?.revision !== revision) throw Error('桌面工程版本已变化');
  if (action === 'snapshot' && s.p && !s.trial) return { status: status(), doc: envelope() };
  if (
    dlg.open ||
    s.trial ||
    s.drag ||
    rollDrag() ||
    playing ||
    document.querySelector(
      '#studio[inert],#sync-notice:not([hidden]),#popup:not([hidden]),#onboarding-layer:not([hidden])',
    )
  )
    throw Error('请先结束播放、试改、引导或窗口内的操作');
  if (action === 'settings') return preferences(o);
  if (!s.p) throw Error('请先在桌面打开工程');
  if (action === 'guide') return lessonStatus(o.lesson);
  if (!revision || s.p.revision !== revision) throw Error('请先读取桌面版本');
  if (action === 'view') view(o);
  else if (action === 'undo' || action === 'redo') {
    if (!(action === 'undo' ? s.historyList : s.future).length) throw Error('没有可恢复的修改');
    await undo(action === 'redo');
    return { ...status(), ...writeDiagnostics(s.p) };
  } else if (action === 'edit') {
    if (!Array.isArray(o) || o.some((op) => op?.op === 'view'))
      throw Error('编曲请提供操作数组，视图使用 desktop view');
    const original = s.p,
      result = edit(envelope(), o),
      project = result.project;
    const gameChanged = project.gameVersion !== original.gameVersion;
    const cleared = original.ref && !project.ref;
    if (gameChanged || cleared) {
      const studio = document.getElementById('studio');
      studio.inert = true;
      try {
        if (gameChanged) await loadBank(project.gameVersion, project.samples);
        if (cleared) await decodeRef(null);
        if (original !== s.p || original.revision !== revision) throw Error('桌面工程版本已变化');
      } catch (e) {
        if (gameChanged) await loadBank(s.p.gameVersion, s.p.samples);
        if (cleared) await decodeRef(s.p.ref);
        throw e;
      } finally {
        studio.inert = false;
      }
    }
    push('命令行编辑');
    s.p = project;
    if (!s.p.ref) s.mode = 'rs';
    else if (s.autoReference && s.mode === 'ref' && all(project).length) s.mode = 'mix';
    if (s.mode !== 'ref') s.autoReference = false;
    s.focus = result.view.focus ?? Math.min(s.focus, s.p.tracks.length - 1);
    s.guide = result.view.guide ?? -1;
    s.selected = [];
    s.sel = [];
    s.edit = null;
    changed();
    const warnings = recordingWarnings(project);
    return { ...status(), ...warnings, ...writeDiagnostics(project) };
  } else throw Error('未知桌面操作');
  return status();
}

let busy = false;
let requested = false;
async function poll() {
  if (busy || !window.desktop?.desktopSession) return;
  requested = false;
  busy = true;
  try {
    const task = await window.desktop.desktopSession();
    if (!task || Date.now() > task.deadline) return;
    let response;
    const source = s.p,
      { action, options } = task.request;
    const report = (status: 'running' | 'failed' | 'done') =>
      desktopActivity(task.id, action, status, source, options);
    report('running');
    try {
      response = { result: await execute(task.request) };
    } catch (e) {
      response = { error: e.message || '桌面操作失败' };
    }
    report(response.error ? 'failed' : 'done');
    await window.desktop.desktopSession({ id: task.id, response });
    requested = true;
  } catch {
    /* A disconnected CLI must not interrupt editing. */
  } finally {
    busy = false;
    if (requested) void poll();
  }
}
window.desktop?.onDesktopRequest?.(() => {
  requested = true;
  void poll();
});
setInterval(poll, 350);
