import { btn, esc, reason, tip } from './dom.js';
import { state } from './session.js';
import { writeAt } from './palette.js';
import { rowTop, writable } from './roll-pitch.ts';
import type { Receipt } from './delivery-help.ts';
import { lessons, present, routes, type Construction, type Facts, type Step } from './onboarding-lessons.ts';

type Location = { lesson: string; index: number; project?: string };
type Saved = { seen?: boolean; done?: string[]; resume?: Location };
const storage = 'rsnote.onboarding.1';
const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector);
function read(): Saved {
  try {
    const data = JSON.parse(localStorage.getItem(storage) ?? '{}');
    if (data && typeof data === 'object') return data;
  } catch {
    /* malformed or unavailable local preferences */
  }
  return {};
}
const saved = read();
// 早先版本学过的课可能已经没有了。
if (!lessons.some((l) => l.id === saved.resume?.lesson)) delete saved.resume;
saved.done = saved.done?.filter((id) => lessons.some((l) => l.id === id));
const previouslyConfigured = ['appearance', 'autoDraft'].some(
  (key) => localStorage.getItem(key) !== null,
);
function save() {
  try {
    localStorage.setItem(storage, JSON.stringify(saved));
  } catch {
    /* guide still works in this session */
  }
}
let current: Location;
let history: Location[] = [];
let before: Facts;
let targetFocus: HTMLElement;
let waitingLesson = '';
let mode: 'course' | 'directory';
let engine: Construction;
let engineRoot: HTMLElement;
let currentReceipt: Receipt;
let generation = 0;
let runAction: (action: string) => void;

const layer = document.createElement('div');
layer.id = 'onboarding-layer';
layer.setAttribute('popover', 'manual');
layer.innerHTML =
  '<svg aria-hidden="true" class="guide-mask"><path class="guide-shade" fill-rule="evenodd"/><path class="guide-outline"/><path class="guide-pointer"/></svg>' +
  '<section id="onboarding-panel" aria-labelledby="onboarding-title" tabindex="-1"></section>';
const panel = layer.querySelector<HTMLElement>('section');
const mask = layer.querySelector('svg');
const shade = mask.querySelector('.guide-shade');
const outline = mask.querySelector('.guide-outline');
const pointer = mask.querySelector('.guide-pointer');
let anchors: HTMLElement[] = [];
let lastContent = '';
let request = 0;
let shouldFocus = false;

function activeDialog() {
  return [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1);
}
function visible(element: HTMLElement) {
  if (!element?.isConnected || element.closest('[hidden]') || !element.getClientRects().length)
    return false;
  const view = element.getBoundingClientRect();
  return view.bottom > 0 && view.right > 0 && view.x < innerWidth && view.y < innerHeight;
}
function scoreHasNotes() {
  return !!state.p?.tracks.some((t) =>
    t.clips.some((c) => c.ns.some((n) => n.t >= c.a && n.t < c.b)),
  );
}
function facts(): Facts {
  return {
    hasNotes: current?.lesson === 'first' && scoreHasNotes(),
    history: state.historyList.at(-1),
    build: engineRoot?.isConnected ? engine : undefined,
    receipt: currentReceipt,
  };
}
function step(): Step {
  return routes[current.lesson]?.[current.index];
}
function attach() {
  const host = activeDialog() ?? document.body;
  if (layer.parentElement !== host) {
    if (layer.matches(':popover-open')) layer.hidePopover();
    host.append(layer);
    shouldFocus = true;
  }
  if (!layer.matches(':popover-open')) layer.showPopover();
}
function release() {
  if (layer.matches(':popover-open')) layer.hidePopover();
  layer.remove();
  anchors = [];
}
function checkpoint() {
  if (!current || step()?.done) return;
  saved.resume = { ...current };
  save();
}
function finishCourse() {
  saved.done = [...new Set([...(saved.done ?? []), current.lesson])];
  if (saved.resume?.lesson === current.lesson) delete saved.resume;
  save();
}
function close(restore = true) {
  if (mode === 'course') checkpoint();
  mode = undefined;
  current = undefined;
  release();
  if (restore && visible(targetFocus)) targetFocus.focus({ preventScroll: true });
  targetFocus = undefined;
}
export function guideRecent(hasProjects: boolean) {
  const offer = $('#onboarding-offer');
  if (hasProjects || previouslyConfigured) {
    if (!saved.seen) {
      saved.seen = true;
      save();
    }
  }
  offer.hidden = !!saved.seen;
}
export function guideProject() {
  if (mode) close(false);
  if (!state.p) return;
  const offer = $('#onboarding-offer');
  offer.hidden = true;
  if (!saved.seen) {
    saved.seen = true;
    save();
  }
  if (waitingLesson) {
    const lesson = waitingLesson;
    waitingLesson = '';
    begin(lesson);
  }
}
export function guideConstruction(root: HTMLElement, info: Construction) {
  engineRoot = root;
  engine = info;
  schedule();
}
export function guideExport(receipt: Receipt) {
  currentReceipt = receipt;
  schedule();
}
export function setupOnboarding(action: (value: string) => void) {
  runAction = action;
  // The first-run offer walks the main line: open the sample, then put it into the game.
  $('#onboarding-offer').onclick = () => {
    waitingLesson = 'build';
    saved.seen = true;
    save();
    $('#onboarding-offer').hidden = true;
    runAction('sample');
  };
}
export function guideDirectory() {
  if (mode === 'course') checkpoint();
  if (!mode) targetFocus = $('#menus [data-a="menu:3"]') ?? (document.activeElement as HTMLElement);
  mode = 'directory';
  shouldFocus = true;
  paint();
}

function go(location: Location, remember = true) {
  if (remember && current) history.push(current);
  current = { ...location, project: state.p?.id };
  generation++;
  // 放进游戏 teaches the first screen, so fold 进阶 when it is open.
  if (current.lesson === 'build' && (current.index === 1 || current.index === 2))
    $<HTMLButtonElement>('#eng-more[aria-expanded=true]')?.click();
  before = facts();
  if (step()?.done) finishCourse();
  else checkpoint();
  shouldFocus = true;
  paint();
}
export function lessonStatus(id?:string) {
  if(id !== undefined) {
    if(!lessons.some(l=>l.id===id))throw Error('未知课程');
    if (!state.p || state.trial || mode) throw Error('请先打开工程并结束当前试改或引导');
    begin(id);
  }
  return {lessons,done:saved.done??[],resume:saved.resume??null,current:mode==='course'?current:null};
}
function begin(id: string, resume?: Location) {
  if (!state.p || state.trial) return;
  mode = 'course';
  history = [];
  const first = {
    lesson: id,
    index:
      id === 'first' && scoreHasNotes()
        ? 2
        : id === 'build' && present('#engineering')
          ? 1
          : 0,
  };
  // Only restore a step whose real control still exists. Closed temporary menus reopen from their entry.
  if (resume?.project === state.p.id) {
    current = resume;
    const resumedStep = step();
    if (resumedStep?.target && findAnchors(resumedStep).length) {
      go(resume, false);
      return;
    }
  }
  go(first, false);
}
function advance() {
  const { lesson, index } = current;
  if (step()?.done) {
    guideDirectory();
    return;
  }
  let next = index + 1;
  if (lesson === 'first' && next === 1 && scoreHasNotes()) next = 2;
  if (routes[lesson][next]) go({ lesson, index: next });
}
function back() {
  const old = history.pop();
  if (!old) {
    guideDirectory();
    return;
  }
  go(old, false);
}
function actualStep(item: Step): Step {
  if (current.lesson === 'first' && current.index === 0 && !withinRoll($(item.target))) {
    if (!state.writing)
      return { ...item, target: '#transport [data-a=write]', click: false, until: undefined };
    const key =
      [...document.querySelectorAll<HTMLElement>('.pkey')].find(
        (el) => withinRoll(el) && Number(el.dataset.midi) === 60,
      ) ?? [...document.querySelectorAll<HTMLElement>('.pkey')].find((el) => withinRoll(el));
    if (key) return { ...item, target: '.pkey[data-midi="' + key.dataset.midi + '"]' };
  }
  if (current.lesson === 'voice' && current.index === 0 && !state.writing)
    return {
      title: '先切回写音',
      copy: '点「写音」。',
      target: '#transport [data-a=write]',
    };
  if (current.lesson === 'build' && item.target === '#eng-export' && $<HTMLButtonElement>('#eng-export')?.disabled)
    return {
      ...item,
      title: '现在还不能导出',
      target: '#eng-problems',
      until: undefined,
      click: false,
      copy: '点「去看看」，按列出的问题改谱。',
    };
  return item;
}
function withinRoll(el: HTMLElement) {
  if (!visible(el)) return false;
  const parent = $('#lower')?.getBoundingClientRect(),
    key = el.getBoundingClientRect();
  return parent && key.y >= parent.y && key.bottom <= parent.bottom;
}
function findAnchors(item: Step) {
  if (!item?.target) return [];
  const host = activeDialog();
  const found = [...document.querySelectorAll<HTMLElement>(item.target)].filter(
    (el) =>
      visible(el) &&
      (!host || host.contains(el)) &&
      !el.closest('[inert]') &&
      !(el as HTMLButtonElement).disabled,
  );
  return item.target.startsWith('.pkey') ? found.filter(withinRoll) : found;
}
function practiceCell() {
  const grid = $('#grid')?.getBoundingClientRect();
  const lane = state.p?.tracks[state.focus];
  if (!grid || !lane || !state.writing || state.gallery || state.tool !== 'pen') return;
  const keys = [...document.querySelectorAll<HTMLElement>('.pkey')].filter(withinRoll);
  const valid = (el: HTMLElement) => {
    const key = Number(el.dataset.a?.split(':')[1]);
    return Number.isFinite(key) && writable(key);
  };
  const chosen = keys.find((el) => el.dataset.midi === '60' && valid(el)) ?? keys.find(valid);
  if (!chosen) return;
  const y = grid.y + rowTop(Number(chosen.dataset.midi)),
    t = Math.ceil(state.scroll / state.z);
  const x = grid.x + t * state.z - state.scroll;
  return {
    box: new DOMRect(x, y, state.z, state.rowH),
    t,
    k: Number(chosen.dataset.a.split(':')[1]),
    voice: lane.i,
  };
}
function bounds(item: Step) {
  const cell = item.target === '#grid' ? practiceCell()?.box : undefined;
  return anchors
    .map((el) =>
      item.target !== '#grid' || cell
        ? visibleCutout(el, cell ?? el.getBoundingClientRect())
        : undefined,
    )
    .filter(Boolean);
}
function clippingBox(target: HTMLElement) {
  let left = 0,
    top = 0,
    right = innerWidth,
    bottom = innerHeight;
  for (
    let parent = target.parentElement;
    parent && parent !== document.body;
    parent = parent.parentElement
  ) {
    const style = getComputedStyle(parent);
    if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
    const box = parent.getBoundingClientRect();
    const x = box.left + parent.clientLeft,
      y = box.top + parent.clientTop;
    if (style.overflowX !== 'visible') {
      left = Math.max(left, x);
      right = Math.min(right, x + parent.clientWidth);
    }
    if (style.overflowY !== 'visible') {
      top = Math.max(top, y);
      bottom = Math.min(bottom, y + parent.clientHeight);
    }
  }
  return { left, top, right, bottom };
}
function visibleCutout(target: HTMLElement, box: DOMRect) {
  const clip = clippingBox(target);
  // Reserve one pixel for the two-pixel outline before reaching a clipping edge.
  const x = Math.max(clip.left + 1, box.left - 3);
  const y = Math.max(clip.top + 1, box.top - 3);
  const right = Math.min(clip.right - 1, box.right + 3);
  const bottom = Math.min(clip.bottom - 1, box.bottom + 3);
  if (right > x && bottom > y) return new DOMRect(x, y, right - x, bottom - y);
}
function cutout(box: DOMRect) {
  const { x, y, width: w, height: h } = box;
  const r = Math.min(5, w / 2, h / 2);
  return (
    'M' +
    (x + r) +
    ' ' +
    y +
    'h' +
    (w - 2 * r) +
    'q' +
    r +
    ' 0 ' +
    r +
    ' ' +
    r +
    'v' +
    (h - 2 * r) +
    'q0 ' +
    r +
    ' -' +
    r +
    ' ' +
    r +
    'h-' +
    (w - 2 * r) +
    'q-' +
    r +
    ' 0 -' +
    r +
    ' -' +
    r +
    'v-' +
    (h - 2 * r) +
    'q0 -' +
    r +
    ' ' +
    r +
    ' -' +
    r +
    'Z'
  );
}
function place(rects: DOMRect[]) {
  const margin = 10,
    gap = 14;
  panel.style.maxHeight = '';
  let w = panel.offsetWidth,
    h = panel.offsetHeight;
  if (mode === 'directory') {
    pointer.removeAttribute('d');
    panel.style.left = Math.max(margin, (innerWidth - w) / 2) + 'px';
    panel.style.top = Math.max(margin, (innerHeight - h) / 2) + 'px';
    panel.dataset.side = '';
    return;
  }
  const anchor = rects[0];
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  const centerX = anchor ? anchor.x + anchor.width / 2 : innerWidth / 2;
  const centerY = anchor ? anchor.y + anchor.height / 2 : innerHeight / 2;
  const x = clamp(centerX - 30, margin, innerWidth - w - margin);
  const y = clamp(centerY - 28, margin, innerHeight - h - margin);
  const options = anchor
    ? [
        { side: 'right', x: anchor.right + gap, y, tip: centerY - y },
        { side: 'below', x, y: anchor.bottom + gap, tip: centerX - x },
        { side: 'above', x, y: anchor.top - h - gap, tip: centerX - x },
        { side: 'left', x: anchor.left - w - gap, y, tip: centerY - y },
      ]
    : [];
  let best = options.find(
    (p) =>
      p.x >= margin &&
      p.y >= margin &&
      p.x + w <= innerWidth - margin &&
      p.y + h <= innerHeight - margin &&
      !rects.some(
        (r) =>
          p.x < r.right + 4 && p.x + w > r.left - 4 && p.y < r.bottom + 4 && p.y + h > r.top - 4,
      ),
  );
  if (!best && anchor) {
    const top = Math.min(...rects.map((r) => r.top)),
      bottom = Math.max(...rects.map((r) => r.bottom));
    const above = top - gap - margin,
      below = innerHeight - bottom - gap - margin;
    if (Math.max(above, below) > 105) {
      panel.style.maxHeight = Math.max(above, below) + 'px';
      h = panel.offsetHeight;
      best = {
        side: above >= below ? 'above' : 'below',
        x,
        y: above >= below ? top - gap - h : bottom + gap,
        tip: centerX - x,
      };
    }
  }
  panel.style.left = (best?.x ?? Math.max(margin, innerWidth - w - margin)) + 'px';
  panel.style.top = (best?.y ?? Math.max(margin, Math.min(60, innerHeight - h - margin))) + 'px';
  if (!best) {
    pointer.removeAttribute('d');
    return;
  }
  const horizontal = best.side === 'left' || best.side === 'right';
  const tip = clamp(best.tip, 13, (horizontal ? h : w) - 13);
  const edgeX = best.x + (horizontal ? (best.side === 'left' ? w : 0) : tip);
  const edgeY = best.y + (horizontal ? tip : best.side === 'above' ? h : 0);
  const apexX = edgeX + (horizontal ? (best.side === 'left' ? 9 : -9) : 0);
  const apexY = edgeY + (horizontal ? 0 : best.side === 'above' ? 9 : -9);
  const dx = horizontal ? 0 : 6,
    dy = horizontal ? 6 : 0;
  pointer.setAttribute(
    'd',
    `M${edgeX - dx} ${edgeY - dy}L${apexX} ${apexY}L${edgeX + dx} ${edgeY + dy}Z`,
  );
}

function keyButton(id: string, label: string, cls = '') {
  return btn({ 'data-guide': id }, label, '', cls);
}
function produce(item: Step, haveAnchors: boolean) {
  const lesson = lessons.find((l) => l.id === current.lesson);
  const next = item.done && !activeDialog() ? lessons[lessons.indexOf(lesson) + 1] : undefined;
  const progress = current.index + 1 + ' / ' + routes[current.lesson].length;
  const copy = typeof item.copy === 'function' ? item.copy(facts()) : item.copy;
  const shortcut =
    item.action === 'write' && haveAnchors
      ? keyButton('write', '用键盘写入这一格')
      : item.action === 'sample-import'
        ? keyButton('sample-import', '打开示例曲子', 'white')
        : '';
  const noControl =
    item.target && !haveAnchors
      ? '<p class="guide-status">这一步现在点不了，可以跳过。</p>'
      : '';
  return (
    '<div class="guide-meta"><span>' +
    esc(lesson.label) +
    '</span><span>' +
    (item.done ? '完成' : progress) +
    '</span></div>' +
    '<h2 id="onboarding-title">' +
    esc(item.title) +
    '</h2><div class="guide-copy">' +
    copy +
    noControl +
    '</div>' +
    (shortcut ? '<div class="guide-extra">' + shortcut + '</div>' : '') +
    '<div class="guide-actions">' +
    (history.length ? keyButton('back', '返回') : '') +
    (item.done
      ? next
        ? keyButton('lesson:' + next.id, '继续学')
        : ''
      : keyButton('skip', item.next ? '下一步' : '跳过', item.next ? 'white' : '')) +
    keyButton('directory', '任务目录') +
    '<span class="guide-fill"></span>' +
    keyButton('close', '退出 <kbd>Esc</kbd>') +
    '</div>'
  );
}
function directory() {
  const buttons = lessons
    .map((l) =>
      keyButton(
        'lesson:' + l.id,
        '<strong>' + esc(l.label) + '</strong>' +
          (saved.done?.includes(l.id) ? '<small class="guide-done">已看过</small>' : '') +
          '<span>' + esc(l.detail) + '</span>',
      ),
    )
    .join('');
  const resume = saved.resume && lessons.find((l) => l.id === saved.resume.lesson);
  return (
    '<div class="guide-heading"><h2 id="onboarding-title">新手引导</h2>' +
    keyButton('close', '退出 <kbd>Esc</kbd>') +
    '</div>' +
    '<div class="guide-directory">' +
    buttons +
    '</div>' +
    (resume ? '<div class="guide-actions">' + keyButton('resume', '继续 · ' + esc(resume.label), 'white') + '</div>' : '')
  );
}
function paint() {
  if (!mode) return;
  attach();
  const item = mode === 'course' ? actualStep(step()) : undefined;
  const hadAnchors = anchors.length > 0;
  anchors = item ? findAnchors(item) : [];
  if (!hadAnchors && anchors.length) shouldFocus = true;
  const rects = item ? bounds(item) : [];
  const content = item ? produce(item, rects.length > 0) : directory();
  if (content !== lastContent) {
    panel.innerHTML = content;
    lastContent = content;
  }
  panel.dataset.mode = mode;
  layer.dataset.lesson = mode === 'course' ? current.lesson : '';
  layer.dataset.step = mode === 'course' ? String(current.index) : mode;
  const paths = rects.map(cutout).join(' ');
  const backdrop =
    mode !== 'course' || rects.length || item.done
      ? 'M0 0H' + innerWidth + 'V' + innerHeight + 'H0Z ' + paths
      : '';
  if (shade.getAttribute('d') !== backdrop) shade.setAttribute('d', backdrop);
  if (outline.getAttribute('d') !== paths) outline.setAttribute('d', paths);
  place(rects);
  if (shouldFocus) {
    shouldFocus = false;
    const first = anchors[0];
    const next = first?.matches('label') ? first.querySelector('input') : first;
    if (next?.matches('button,input,select,[tabindex]')) next.focus({ preventScroll: true });
    else
      (item?.action === 'write'
        ? panel.querySelector<HTMLButtonElement>('[data-guide=write]')
        : null
      )?.focus({ preventScroll: true });
    if (
      !layer.contains(document.activeElement) &&
      !anchors.some((a) => a.contains(document.activeElement))
    )
      panel.focus({ preventScroll: true });
  }
}
function schedule() {
  if (!mode || request) return;
  request = requestAnimationFrame(() => {
    request = 0;
    if (mode === 'course') {
      // Closing 放进游戏 midway goes back to opening it.
      if (current.lesson === 'build' && current.index > 0 && !step()?.done && !present('#engineering')) {
        go({ ...current, index: 0 }, false);
        return;
      }
      const item = actualStep(step());
      if (current.lesson === 'first' && current.index === 0 && present('#piano-tag')) {
        advance();
        return;
      }
      if (item.until?.(facts(), before)) {
        advance();
        return;
      }
    }
    paint();
  });
}
layer.addEventListener('click', (e) => {
  const button = (e.target as Element).closest<HTMLButtonElement>('[data-guide]');
  const id = button?.dataset.guide;
  if (!id) return;
  if (id === 'close') {
    close();
    return;
  }
  if (id === 'back') {
    back();
    return;
  }
  if (id === 'skip') {
    advance();
    return;
  }
  if (id === 'directory') {
    guideDirectory();
    return;
  }
  if (id === 'resume') {
    begin(saved.resume.lesson, saved.resume);
    return;
  }
  if (id.startsWith('lesson:')) {
    begin(id.slice(7));
    return;
  }
  if (id === 'write') {
    const cell = practiceCell();
    if (cell) writeAt(cell.t, cell.k, cell.voice);
    schedule();
    return;
  }
  if (id === 'sample-import') {
    void sampleImport();
    return;
  }
});
layer.addEventListener('toggle', schedule, true);
layer.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('change', schedule, true);
document.addEventListener(
  'click',
  (event) => {
    if (mode !== 'course') return;
    const item = actualStep(step());
    if (item.click && anchors.some((el) => el.contains(event.target as Node))) {
      const token = generation;
      queueMicrotask(() => {
        if (mode !== 'course' || token !== generation) return;
        if (item !== step() && current.lesson === 'voice' && current.index === 0) {
          paint();
          return;
        }
        advance();
      });
    } else schedule();
  },
  true,
);
document.addEventListener(
  'pointerup',
  (event) => {
    if (
      mode === 'course' &&
      current.lesson === 'first' &&
      current.index === 0 &&
      anchors.some((el) => el.contains(event.target as Node))
    ) {
      const token = generation;
      queueMicrotask(() => {
        if (mode === 'course' && generation === token) advance();
      });
    }
    schedule();
  },
  true,
);
document.addEventListener(
  'keydown',
  (event) => {
    if (!mode || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
      return;
    }
    if (event.key === 'Tab') {
      const nextElements = anchors.flatMap((el) => {
        if (el.matches('button,input,select,[tabindex]')) return [el];
        return [
          ...el.querySelectorAll<HTMLElement>(
            'button:enabled,input:enabled,select:enabled,[tabindex]',
          ),
        ];
      });
      const order = [
        ...new Set([
          ...nextElements,
          ...panel.querySelectorAll<HTMLElement>('button:enabled'),
        ]),
      ];
      if (!order.length) return;
      const at = order.indexOf(document.activeElement as HTMLElement);
      const offset = event.shiftKey ? -1 : 1;
      const next =
        at < 0
          ? event.shiftKey
            ? order.at(-1)
            : order[0]
          : order[(at + offset + order.length) % order.length];
      event.preventDefault();
      event.stopImmediatePropagation();
      next.focus({ preventScroll: true });
    }
  },
  true,
);
panel.addEventListener('keydown', (e) => e.stopPropagation());
new MutationObserver((records) => {
  if (records.some((record) => !layer.contains(record.target))) schedule();
}).observe(document.body, {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeFilter: ['hidden', 'open', 'aria-label', 'aria-expanded', 'disabled', 'data-play'],
});
new ResizeObserver(schedule).observe(panel);
window.addEventListener('resize', schedule);
document.addEventListener('scroll', schedule, true);

// The import lesson uses the built-in sample: its score as MIDI and a rendered recording.
// It always opens the card for a new project, so the open one is never changed.
let preparingSample = false;
async function sampleImport() {
  if (preparingSample || present('dialog[open]')) return;
  preparingSample = true;
  try {
    const [{ sampleProject, sampleTitle }, { triggers }, { writeMidi }, { wav }, { importMaterials }] =
      await Promise.all([
        import('../domain/sample.js'),
        import('../domain/score.js'),
        import('../domain/codecs.js'),
        import('./audio.js'),
        import('./materials.ts'),
      ]);
    const project = sampleProject();
    const ns = Array.from(triggers(project, {}));
    const end = Math.max(...ns.map((n) => n.t)) + 20;
    const score = new File([writeMidi(ns, project)], sampleTitle + '.mid');
    const recording = new File([await wav(ns, end)], sampleTitle + '.wav', { type: 'audio/wav' });
    await importMaterials([score, recording], async () => {}, true);
  } catch (err) {
    tip('示例曲子打不开。' + reason(err));
  } finally {
    preparingSample = false;
  }
}
