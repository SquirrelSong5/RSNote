import { btn, esc, ic } from './dom.js';
import { skillPrompt } from './skill-prompt.ts';
import { state } from './session.js';
import { writeAt } from './palette.js';
import { rowTop, writable } from './roll-pitch.ts';
import { newMark } from './track-controls.ts';
import {
  deliveryHelp,
  gameSteps,
  lessons,
  openStructure,
  present,
  routes,
  type Construction,
  type Facts,
  type Receipt,
  type Step,
} from './onboarding-lessons.ts';

type Location = { lesson: string; index: number; game?: string; project?: string };
type Saved = { seen?: boolean; done?: string[]; resume?: Location; receipt?: Receipt };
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
let mode: 'course' | 'directory' | 'receipt';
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
let playLayout: { button: HTMLElement; width: number; height: number };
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
  const p = state.p,
    tracks = p?.tracks ?? [];
  return {
    hasNotes: current?.lesson === 'first' && scoreHasNotes(),
    tracks: tracks.length,
    groups: new Set(tracks.map((t) => t.group || '')).size,
    marks: p?.marks.length ?? 0,
    ref: p?.ref,
    lyrics: p?.lyrics,
    shift: p?.shift ?? 0,
    mode: state.mode,
    voice: tracks[state.focus]?.i,
    history: state.historyList.at(-1),
    selected: state.selected.join(','),
    build: engineRoot?.isConnected ? engine : undefined,
    receipt: currentReceipt,
  };
}
// The game-sound lesson walks the full editor. 放进游戏 itself is an ordinary route.
function isBuild() {
  return current?.lesson === 'plain' || current?.lesson === 'sounds';
}
function step(): Step {
  if (isBuild()) return current.game ? gameSteps[current.game] : openStructure;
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
  saved.receipt = receipt;
  save();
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
        : id === 'ref' && state.p.ref
          ? 2
          : id === 'build' && present('#engineering')
            ? 1
            : 0,
  };
  // Only restore a step whose real control still exists. Closed temporary menus reopen from their entry.
  if (resume?.project === state.p.id && !resume.game) {
    current = resume;
    const resumedStep = step();
    if (resumedStep?.target && findAnchors(resumedStep).length) {
      go(resume, false);
      return;
    }
  }
  go(first, false);
}
function activateGame(value: string) {
  const input = $<HTMLInputElement>('#eng-range input[value="' + value + '"]');
  if (input && !input.checked) input.click();
  go({ ...current, game: value });
}
function afterOpen() {
  // The sound choices sit under 进阶 in the folded editor.
  $<HTMLButtonElement>('#eng-more[aria-expanded=false]')?.click();
  go({ ...current, game: current.lesson === 'plain' ? 'plainChoose' : 'choose' });
}
function advance() {
  const { lesson, index, game } = current;
  if (isBuild()) {
    if (!game) {
      if (present('#engineering')) afterOpen();
      else guideDirectory();
      return;
    }
    if (game === 'choose' || game === 'plainChoose') {
      go({ ...current, game: 'tune' });
      return;
    }
    if (game === 'where') {
      go({ ...current, game: 'done' });
      return;
    }
    if (game === 'done') {
      guideDirectory();
      return;
    }
    const following = {
      vanilla: 'tune',
      extended: 'tune',
      heads: 'tune',
      mixed: 'tune',
      output: history.at(-1)?.game ?? 'tune',
      tune: 'format',
      format: 'export',
      export: 'where',
    };
    if (following[game]) go({ ...current, game: following[game] });
    return;
  }
  if (step()?.done) {
    guideDirectory();
    return;
  }
  let next = index + 1;
  if (lesson === 'mark' && index === 0 && present('#new-marker')) next = 2;
  if (lesson === 'lyrics' && index === 1 && !present('#reference-editor')) next = 3;
  if (lesson === 'first' && next === 1 && scoreHasNotes()) next = 2;
  if (routes[lesson][next]) go({ lesson, index: next });
}
function back() {
  const old = history.pop();
  if (!old) {
    guideDirectory();
    return;
  }
  if (
    isBuild() &&
    ['vanilla', 'extended', 'heads'].includes(old.game) &&
    present('#eng-range') &&
    !present('#eng-range input[value="' + old.game + '"]:checked')
  ) {
    $<HTMLInputElement>('#eng-range input[value="' + old.game + '"]')?.click();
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
      copy: '写音工具栏提供当前音色。',
      target: '#transport [data-a=write]',
    };
  if (current.lesson === 'build' && item.target === '#eng-export' && $<HTMLButtonElement>('#eng-export')?.disabled)
    return {
      ...item,
      title: '现在还不能导出',
      target: '#eng-problems',
      until: undefined,
      click: false,
      copy: '<p>点「去看看」，进阶里列着每个问题，带定位的条目能带你回到乐谱。</p>',
    };
  const savedScheme = $<HTMLSelectElement>('#eng-scheme')?.value;
  if (current.game === 'choose' && savedScheme) return gameSteps.modernChoose;
  if (current.game === 'plainChoose' && savedScheme) return gameSteps.modernPlain;
  if (isBuild() && ['extended', 'vanilla', 'heads', 'mixed'].includes(current.game)) {
    if (
      present('#eng-listen input[value=source]:checked') &&
      !$<HTMLInputElement>('#eng-listen input[value=output]')?.disabled
    )
      return gameSteps.output;
    if ($<HTMLButtonElement>('#eng-export')?.disabled)
      return {
        ...item,
        title: '当前方案还不能导出',
        target: '#eng-issues :is(button,p)',
        until: undefined,
        copy: (f) =>
          '<p>先看建造提示。带定位的条目可带你回到问题处，或返回上一步换一种方案。</p>' +
          (f.build?.issues[0] ? '<p class="guide-status">' + esc(f.build.issues[0]) + '</p>' : ''),
      };
  }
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
      (item.target === '#eng-play' ? !!el.getClientRects().length : visible(el)) &&
      (!host || host.contains(el)) &&
      !el.closest('[inert]') &&
      !(el as HTMLButtonElement).disabled,
  );
  if (item.target === '#grid') return found;
  if (item.target.startsWith('.pkey')) return found.filter(withinRoll);
  if (item.target.includes('groupplus') || item.target.startsWith('#eng-issues'))
    return found.slice(0, 1);
  if (
    item.target.includes('[data-preview]') ||
    item.target.includes('[data-sound]') ||
    item.target.includes('[data-voice]')
  )
    return found;
  return found;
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
function revealStructurePlay(item: Step) {
  const button = item?.target === '#eng-play' ? anchors[0] : undefined;
  if (!button) {
    playLayout = undefined;
    return;
  }
  const { width, height } = button.closest('#engineering').getBoundingClientRect();
  const previous = playLayout;
  if (previous?.button === button && previous.width === width && previous.height === height) return;
  playLayout = { button, width, height };
  const box = button.getBoundingClientRect();
  const clip = clippingBox(button);
  if (
    box.top - 4 < clip.top ||
    box.bottom + 4 > clip.bottom ||
    box.left - 4 < clip.left ||
    box.right + 4 > clip.right
  ) {
    // The toolbar padding leaves room for the highlight on both sides of the button.
    button
      .closest('.eng-play')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }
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
  const progress = isBuild() ? '' : current.index + 1 + ' / ' + routes[current.lesson].length;
  const copy = typeof item.copy === 'function' ? item.copy(facts()) : item.copy;
  const shortcut =
    item.action === 'write' && haveAnchors
      ? keyButton('write', '用键盘写入这一格')
      : item.action === 'mark' && !present('#new-marker')
        ? keyButton('mark', '在播放头添加标记')
        : '';
  const compare = item.compare
    ? keyButton(
        item.compare,
        item.compare === 'heads' ? '对比头颅独立发声' : '对比资源包扩展音域',
        'guide-link',
      )
    : '';
  const currentPlan =
    item === gameSteps.modernChoose ||
    (item === gameSteps.modernPlain && $<HTMLSelectElement>('#eng-scheme')?.value === 'vanilla')
      ? keyButton('mixed', '试听当前设置', 'guide-link')
      : '';
  const noControl =
    item.target && !haveAnchors
      ? '<p class="guide-status">当前控件不可用。检查是否有打开的窗口、建造提示或可试听音符，也可以跳过或返回目录。</p>'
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
    (shortcut || compare || currentPlan || item.extra
      ? '<div class="guide-extra">' +
        shortcut +
        compare +
        currentPlan +
        (item.extra ? keyButton(item.extra[0], esc(item.extra[1]), 'white') : '') +
        '</div>'
      : '') +
    '<div class="guide-actions">' +
    (history.length ? keyButton('back', '返回') : '') +
    (item.done
      ? next
        ? keyButton('lesson:' + next.id, '继续学')
        : ''
      : keyButton('skip', item.next ? '下一步' : '跳过', item.next ? 'white' : '')) +
    keyButton('directory', '任务目录') +
    '<span class="guide-fill"></span>' +
    keyButton('close', lesson.id === 'cli' && item.done && activeDialog() ? '返回安装页' : '退出 <kbd>Esc</kbd>') +
    '</div>'
  );
}
function directory() {
  const groups = [...new Set(lessons.map((l) => l.group))];
  const buttons = groups
    .map(
      (group) =>
        '<section><h3>' +
        esc(group) +
        '</h3>' +
        lessons
          .filter((l) => l.group === group)
          .map((l) =>
            keyButton(
              'lesson:' + l.id,
              '<strong>' +
                esc(l.label) +
                '</strong>' +
                (saved.done?.includes(l.id) ? '<small class="guide-done">已看过</small>' : '') +
                '<span>' +
                esc(l.detail) +
                '</span>',
            ),
          )
          .join('') +
        '</section>',
    )
    .join('');
  const resume = saved.resume && lessons.find((l) => l.id === saved.resume.lesson);
  return (
    '<div class="guide-heading"><h2 id="onboarding-title">新手引导</h2>' +
    keyButton('close', '退出 <kbd>Esc</kbd>') +
    '</div>' +
    '<div class="guide-directory">' +
    buttons +
    '</div><div class="guide-actions">' +
    (resume ? keyButton('resume', '继续 · ' + esc(resume.label), 'white') : '') +
    '<span class="guide-fill"></span>' +
    keyButton('receipt', '查看交付说明') +
    '</div>'
  );
}
function paint() {
  if (!mode) return;
  attach();
  const item = mode === 'course' ? actualStep(step()) : undefined;
  const hadAnchors = anchors.length > 0;
  anchors = item ? findAnchors(item) : [];
  if (!hadAnchors && anchors.length) shouldFocus = true;
  revealStructurePlay(item);
  const rects = item ? bounds(item) : [];
  const content =
    mode === 'directory'
      ? directory()
      : mode === 'receipt'
        ? '<h2 id="onboarding-title">交付说明</h2><div class="guide-copy">' +
          deliveryHelp(saved.receipt) +
          '</div><div class="guide-actions">' +
          keyButton('directory', '任务目录') +
          keyButton('close', '退出 <kbd>Esc</kbd>') +
          '</div>'
        : produce(item, rects.length > 0);
  if (content !== lastContent) {
    panel.innerHTML = content;
    panel.querySelector('[data-guide-prompt]')?.append(skillPrompt(true));
    lastContent = content;
  }
  panel.dataset.mode = mode;
  panel.classList.toggle(
    'guide-wide',
    mode === 'course' &&
      (current.game === 'extended' || current.game === 'done' || (current.lesson === 'build' && !!step()?.done)),
  );
  layer.dataset.lesson = mode === 'course' ? current.lesson : '';
  layer.dataset.step = mode === 'course' ? (current.game ?? String(current.index)) : mode;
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
      if (isBuild() && current.game && !step().done && !present('#engineering')) {
        go({ ...current, game: undefined }, false);
        return;
      }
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
      if (item.format && $<HTMLSelectElement>('#eng-format')?.value === 'bundle') {
        advance();
        return;
      }
      if (item.until?.(facts(), before)) {
        if (item === gameSteps.output) {
          paint();
          return;
        }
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
  if (id === 'receipt') {
    mode = 'receipt';
    shouldFocus = true;
    paint();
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
  if (id === 'mark') {
    newMark(Math.round(state.cursor));
    schedule();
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
  if (id === 'heads' || id === 'extended') activateGame(id);
  if (id === 'mixed') go({ ...current, game: 'mixed' });
});
layer.addEventListener('toggle', schedule, true);
layer.addEventListener('contextmenu', (e) => e.preventDefault());
function chooseFromEvent(event: Event) {
  if (mode !== 'course' || !step()?.choice) return;
  const input = (event.target as Element).closest<HTMLInputElement>('#eng-range input');
  const value = input?.value;
  if (
    input?.checked &&
    (current.game === 'plainChoose'
      ? value === 'vanilla'
      : ['vanilla', 'extended', 'heads'].includes(value))
  ) {
    queueMicrotask(() => {
      if (mode === 'course' && step()?.choice) go({ ...current, game: value });
    });
  }
}
document.addEventListener(
  'change',
  (event) => {
    const select = event.target as HTMLSelectElement;
    if (
      mode === 'course' &&
      select.id === 'eng-scheme' &&
      select.value &&
      (current.game === 'choose' || (current.game === 'plainChoose' && select.value === 'vanilla'))
    ) {
      const token = generation;
      queueMicrotask(() => {
        if (mode === 'course' && generation === token) go({ ...current, game: 'mixed' });
      });
    }
    chooseFromEvent(event);
    schedule();
  },
  true,
);
document.addEventListener(
  'click',
  (event) => {
    if (mode !== 'course') return;
    if (step()?.choice && anchors.some((el) => el.contains(event.target as Node))) {
      chooseFromEvent(event);
      return;
    }
    const item = actualStep(step());
    if (item.click && anchors.some((el) => el.contains(event.target as Node))) {
      const token = generation;
      queueMicrotask(() => {
        if (mode !== 'course' || token !== generation) return;
        if (item !== step() && current.lesson === 'voice' && current.index === 0) {
          paint();
          return;
        }
        if (
          current.lesson === 'track' &&
          current.index === 2 &&
          (event.target as Element).closest('#trackName')
        )
          return;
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
          ...panel.querySelectorAll<HTMLElement>('button:enabled,summary'),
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
    alert('无法打开示例曲子。' + err.message);
  } finally {
    preparingSample = false;
  }
}
