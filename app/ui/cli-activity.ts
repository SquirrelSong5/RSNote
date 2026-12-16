import type { CliActivity } from '../domain/cli-activity.ts';
import { changedLocations, type Score } from '../domain/activity-changes.ts';
import { enter, envelope } from './projects.js';
import { dlg, ic } from './dom.js';
import { assistantDialog } from './assistant.ts';
import { playing } from './audio.js';
import { state } from './session.js';
import { drawMarks, hasLocation, panTo, target } from './cli-marks.ts';
import { rollDrag } from './roll-drag.ts';

const studio = document.getElementById('studio');
const footer = studio.querySelector('footer');
const controls = document.getElementById('footer-controls');
const button = document.createElement('button');
button.type = 'button';
button.id = 'cli-status';
button.textContent = 'CLI';
button.setAttribute('aria-label', 'CLI 显示设置');
button.setAttribute('aria-controls', 'cli-panel');
button.setAttribute('aria-expanded', 'false');
footer.append(button);
const layer = document.createElement('div');
layer.id = 'cli-overlay';
layer.setAttribute('aria-hidden', 'true');
const panel = document.createElement('section');
panel.id = 'cli-panel';
panel.hidden = true;
panel.setAttribute('aria-label', 'CLI 显示设置');
panel.innerHTML = `<button type="button" role="switch" data-cli="show">显示操作标记<i></i></button>
<button type="button" role="switch" data-cli="follow">跟随视图<i></i></button>
<hr />
<button type="button" aria-haspopup="dialog">安装 CLI 与 Skill${ic('down', 16)}</button>`;
const showSwitch = panel.querySelector<HTMLButtonElement>('[data-cli="show"]');
const followSwitch = panel.querySelector<HTMLButtonElement>('[data-cli="follow"]');
studio.append(layer, panel);

let rows: CliActivity[] = [],
  project: string,
  following = false,
  lock = '',
  lastMove = '',
  busy = false,
  unavailable = false;
const key = (a: CliActivity) => a.session ?? a.id;
const active = (a: CliActivity) => a.status === 'running';
const canPan = (direct: boolean) =>
  !playing &&
  !state.trial &&
  !state.drag &&
  !rollDrag() &&
  (direct || !state.dirty) &&
  !dlg.open &&
  !studio.inert &&
  !document.querySelector(
    '#popup:not([hidden]), #sync-notice:not([hidden]),:popover-open:not([role=tooltip])',
  );
let local: CliActivity | undefined;
let localRevision = '';
let since = 0,
  versionPending = false,
  switching = false;
let familySession: string | undefined;
let requested = false;
window.desktop.onProjects?.((open) => {
  if (open || !following) return;
  versionPending = true;
  requested = true;
  void poll();
});
function liveLocal() {
  return local && Date.now() - local.updatedAt < 4200 && state.p?.revision === localRevision
    ? local
    : undefined;
}
export function desktopActivity(
  id: string,
  action: string,
  status: CliActivity['status'],
  source: Score,
  options: any,
) {
  if (!state.p || source?.id !== state.p.id || studio.hidden) return;
  if (
    ['status', 'settings', 'guide', 'shortcuts', 'snapshot'].includes(action) &&
    local &&
    hasLocation(local)
  )
    return;
  try {
    const now = Date.now();
    const location =
      status !== 'done'
        ? {}
        : ['edit', 'undo', 'redo'].includes(action)
          ? changedLocations(source, state.p, {}, action === 'edit' ? options : [])
          : action === 'view'
            ? { tracks: [state.focus + 1], start: options.start, end: options.end }
            : {};
    local = {
      id,
      command: action,
      status,
      startedAt: now,
      updatedAt: now,
      dryRun: false,
      inPlace: true,
      tracks: [],
      before: [],
      after: [],
      ...location,
    };
    localRevision = state.p.revision;
    update();
  } catch {
    /* Display feedback never changes an edit result. */
  }
}
function current() {
  const direct = liveLocal();
  if (
    direct &&
    hasLocation(direct) &&
    (direct.updatedAt >= (rows[0]?.updatedAt ?? 0) || state.dirty)
  )
    return direct;
  return (
    (following && lock
      ? rows.find((r) => key(r) === lock && (r.session || active(r)))
      : undefined) ??
    rows.find(active) ??
    rows[0]
  );
}
function close(restore = false) {
  panel.hidden = true;
  button.setAttribute('aria-expanded', 'false');
  if (restore) button.focus({ preventScroll: true });
}
function info() {
  const direct = liveLocal();
  const row =
    rows.find(active) ??
    (direct && (active(direct) || direct.updatedAt >= (rows[0]?.updatedAt ?? 0))
      ? direct
      : rows[0]);
  const status = unavailable ? 'unavailable' : (row?.status ?? 'idle');
  if (button.dataset.state !== status) {
    const label = {
      idle: '就绪',
      running: '执行中',
      done: '已完成',
      failed: '失败',
      timeout: '已中断',
      unavailable: '暂不可用',
    }[status];
    button.dataset.state = status;
    button.setAttribute('aria-description', label);
    button.dataset.tip = `CLI ${label}`;
  }
  showSwitch.setAttribute('aria-checked', String(shown));
  followSwitch.setAttribute('aria-checked', String(following));
}
let shown = localStorage.getItem('rsnote-cli-marks') !== 'off';
let frame = 0;
function paint() {
  frame = 0;
  const first = current();
  const visible =
    shown &&
    first &&
    (!state.dirty || first === liveLocal()) &&
    !state.trial &&
    !studio.hidden &&
    !studio.inert &&
    !document.querySelector('#sync-notice:not([hidden])');
  drawMarks(
    layer,
    visible
      ? first === local
        ? [first]
        : [first, ...rows.filter((r) => active(r) && r !== first).slice(0, 3)]
      : [],
  );
}
function refresh() {
  if (!frame && (local || rows.length || layer.childElementCount))
    frame = requestAnimationFrame(paint);
}
function update() {
  const a = current();
  // Stick to the same session while overlapping commands are visible.
  lock = following && a ? key(a) : '';
  if (following && a && a.command !== 'view' && hasLocation(a) && canPan(a === local)) {
    const stamp = [a.id, a.start, target(a)?.t, target(a)?.midi, a.tracks[0]].join('/');
    if (stamp !== lastMove) {
      lastMove = stamp;
      panTo(a);
    }
  }
  info();
  refresh();
}
function mount() {
  button.hidden = footer.classList.contains('trial');
  if (button.hidden) {
    close();
    refresh();
    return;
  }
  if (state.p?.id !== project || studio.hidden) {
    project = studio.hidden ? undefined : state.p?.id;
    rows = [];
    local = undefined;
    unavailable = false;
    lock = lastMove = '';
    if (!switching) {
      following = false;
      familySession = undefined;
      versionPending = false;
    }
    close();
    drawMarks(layer, []);
  }
  info();
  refresh();
}
new MutationObserver(mount).observe(controls, { childList: true });
new MutationObserver(mount).observe(studio, { attributes: true, attributeFilter: ['hidden'] });
new MutationObserver(refresh).observe(document.getElementById('axis'), { childList: true });
document.getElementById('workspace').addEventListener('scroll', refresh, true);
window.addEventListener('resize', refresh);
button.onclick = (event) => {
  if (!panel.hidden) return close(!event.detail);
  panel.hidden = false;
  button.setAttribute('aria-expanded', 'true');
  info();
  if (!event.detail) showSwitch.focus({ preventScroll: true });
};
panel.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]').onclick = () => {
  close(true);
  assistantDialog();
};
export function displaySettings(patch: { marks?: boolean; follow?: boolean } = {}) {
  if (patch.marks !== undefined) {
    shown = patch.marks;
    localStorage.setItem('rsnote-cli-marks', shown ? 'on' : 'off');
    update();
  }
  if (patch.follow !== undefined && patch.follow !== following) follow(patch.follow);
  return { marks: shown, follow: following };
}
showSwitch.onclick = () => {
  displaySettings({ marks: !shown });
};
function follow(value: boolean) {
  following = value;
  since = Date.now();
  versionPending = value;
  familySession = value ? rows.find(active)?.session : undefined;
  lock = lastMove = '';
  update();
}
followSwitch.onclick = () => follow(!following);
function manual(e: Event) {
  const el = e.target as Element;
  if (!el?.closest || el.closest('#cli-status,#cli-panel')) return;
  if (e.type === 'pointerdown') close();
  if (following && el.closest('#workspace,#overview,#transport')) {
    follow(false);
  }
}
document.addEventListener('pointerdown', manual, true);
document.addEventListener('wheel', manual, { capture: true, passive: true });
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape' && !panel.hidden) {
      e.preventDefault();
      close(true);
      return;
    }
    if ((e.target as Element).closest?.('#cli-panel,#cli-status')) {
      if (e.key === ' ' || e.key === 'Enter') e.stopPropagation();
      return;
    }
    if (
      following &&
      [
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
        'PageDown',
        'PageUp',
        'Home',
        'End',
      ].includes(e.key)
    ) {
      follow(false);
    }
  },
  true,
);
async function followVersion(id: string) {
  if (
    !following ||
    !versionPending ||
    !canPan(false) ||
    !window.desktop.cliVersion ||
    document.querySelector('#onboarding-layer:not([hidden])')
  )
    return;
  versionPending = false;
  const source = state.p,
    revision = source.revision,
    start = since;
  const next = await window.desktop.cliVersion(id, start, familySession);
  if (!next || !following || source !== state.p || source.revision !== revision || start !== since)
    return;
  if (!canPan(false)) {
    versionPending = true;
    return;
  }
  const view = envelope().view;
  switching = true;
  studio.inert = true;
  try {
    await enter(next.project, view, false, next.file);
    if (state.p !== next.project) return;
    since = next.at;
    familySession = next.session;
    mount();
    const now = Date.now();
    const output = await window.desktop.cliActivity(project);
    const operation = output.find(
      (row) =>
        row.status === 'done' &&
        row.writtenCopy &&
        row.session === next.session &&
        hasLocation(row),
    );
    local = operation ?? {
      id: 'version-' + next.at,
      command: 'edit',
      status: 'done',
      session: next.session,
      startedAt: now,
      updatedAt: now,
      inPlace: true,
      dryRun: false,
      ...changedLocations(source, next.project),
    };
    localRevision = next.project.revision;
  } finally {
    switching = false;
    studio.inert = false;
  }
  update();
}
async function poll() {
  if (!project || busy || studio.hidden || !window.desktop?.cliActivity) return;
  requested = false;
  const id = project;
  busy = true;
  try {
    await followVersion(id);
    if (id !== project || studio.hidden) return;
    const next = await window.desktop.cliActivity(id);
    if (id !== project || studio.hidden) return;
    rows = next;
    unavailable = false;
    if (!liveLocal()) local = undefined;
    update();
  } catch {
    if (id === project) {
      rows = [];
      unavailable = true;
      drawMarks(layer, []);
      info();
    }
  } finally {
    busy = false;
    if (requested) void poll();
  }
}
mount();
setInterval(poll, 350);
