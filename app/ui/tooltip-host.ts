import { openTour } from './note-tour.ts';
import { markerHint } from './marker-button.ts';
import { materialHint } from './track-bases.ts';

// One delegated hint for the transient controls rebuilt by the editor.
const hints: Record<string, readonly [string, string?]> = {
  new: ['新建空白工程并选择游戏版本', 'Ctrl N'],
  open: ['打开本地工程或备份', 'Ctrl O'],
  import: ['导入音频、歌词、MIDI 或 NBS 乐谱'],
  sample: ['打开可编辑的《山谷来信》副本'],
  patch: ['查看命令行用法，安装助手 Skill'],
  settings: ['设置保存目录、外观和软件更新', 'Ctrl ,'],
  home: ['备份未保存的修改并回到首页'],
  rename: ['修改工程名称'],
  save: ['保存当前工程到文件', 'Ctrl S'],
  export: ['导出 WAV 音频、MIDI 或 NBS 乐谱'],
  undo: ['撤销上一步编辑', 'Ctrl Z'],
  redo: ['恢复上一步撤销的编辑', 'Ctrl Shift Z'],
  write: ['滚轮浏览音高，Shift + 滚轮横移，Ctrl + 拖动框选音符', 'Enter'],
  arrange: ['拖动平移整轨，Shift + 拖动单段，Ctrl + 拖动框选片段'],
  pencil: ['点击琴格写音，右键删除，Ctrl + 拖动临时框选', 'P'],
  pointer: ['拖出矩形选中多个音符', 'V'],
  brush: ['更换当前整轨音色，包含已有音符和后续写音，可单独试听'],
  loop: ['循环播放选区，没有选区时循环全曲', 'L'],
  back: ['跳回循环起点或乐曲开头'],
  play: ['播放', '空格'],
  split: ['在播放头位置拆分选中的片段', 'S'],
  dup: ['把选中的片段复制到后面', 'Ctrl D'],
  tempo: ['调整网格的速度和拍号，已写入的音符不会移动'],
  beat: ['切换红石刻与节拍网格，每刻 0.1 秒'],
  less: ['缩小时间刻度 · 时间轴上 Alt + 滚轮向下', '-'],
  more: ['放大时间刻度 · 时间轴上 Alt + 滚轮向上', '='],
  reference: ['导入或更换原曲与歌词，音频和 LRC 文件可单独或一起导入'],
  group: ['新建分组，便于一起折叠或静音多条音轨'],
  add: ['选择音色添加音轨，也可添加人声或独立音效'],
  options: ['音轨选项 · 换音色、重命名和分组'],
  mute: ['静音或恢复这一轨'],
  solo: ['只听独奏轨，可同时独奏多轨'],
  groupmute: ['静音或恢复组内的全部音轨'],
  groupedit: ['调整成员、重命名或解散分组'],
  fold: ['折叠或展开组内音轨，不改变声音'],
  mark: markerHint,
  shift: ['设置原曲相对工程起点的偏移，也可以直接拖动波形'],
  fit: ['切换到编排视图并缩放至全曲'],
  trial: ['试听所选内容的改动，再决定是否采用'],
  before: ['试听试改前的版本'],
  after: ['试听试改后的版本'],
  discard: ['放弃本次试改，恢复原稿'],
  accept: ['采用整组改动，可一次撤销'],
  alignrange: ['向外扩展到完整小节，保留现有音符'],
  selectrange: ['选择要编辑的轨道，按起音或完整片段选取'],
  pitchup: ['每个音符盒的调音次数加 1，最多 24 次'],
  pitchdown: ['每个音符盒的调音次数减 1，最少 0 次'],
  trialops: ['选择要采纳的外部建议操作，改前改后同一范围试听'],
  early: ['把试改音符提前 0.1 秒'],
  late: ['把试改音符推迟 0.1 秒'],
  del: ['删除选中的音符或片段', 'Delete'],
};
const platform = window.desktop.platform;
const bubble = document.createElement('div');
bubble.id = 'hint';
bubble.role = 'tooltip';
bubble.popover = 'manual';
bubble.hidden = true;
document.body.append(bubble);
let owner: HTMLElement, timer: ReturnType<typeof setTimeout>;
function anchor(el: HTMLElement) {
  const label = el.closest('label');
  return el.dataset.tip && label?.control === el ? label : el;
}
function placeHint(rect: DOMRect, action?: string) {
  const { offsetHeight: h, offsetWidth: w } = bubble;
  // Keep the ruler's marker hint on the rail, clear of the waveform.
  const right = action === 'mark' ? rect.right : innerWidth - 8;
  bubble.style.left = Math.max(8, Math.min(right - w, rect.left + (rect.width - w) / 2)) + 'px';
  bubble.style.top =
    Math.max(8, rect.bottom + h + 14 > innerHeight ? rect.top - h - 7 : rect.bottom + 7) + 'px';
}
const watchTip = new MutationObserver(() => {
  if (owner && bubble.matches(':popover-open')) {
    bubble.firstChild.textContent = hintText(owner.dataset.tip);
    placeHint(anchor(owner).getBoundingClientRect());
  }
});
function hintText(text: string) {
  return text.replace(/Ctrl(?! \+ 拖动)/g, platform === 'darwin' ? '⌘' : 'Ctrl');
}
let pinned = false;
let stopTour: () => void;
// Esc 关掉的图解，鼠标没离开按钮前不再靠悬停弹回来。
let dismissed: HTMLElement | null = null;
function dismissTour() {
  dismissed = owner;
  owner?.focus({ preventScroll: true });
  hide();
}
function hide() {
  watchTip.disconnect();
  if (pinned) owner?.setAttribute('aria-pressed', 'false');
  stopTour?.();
  stopTour = undefined;
  bubble.role = 'tooltip';
  bubble.removeAttribute('aria-label');
  pinned = false;
  clearTimeout(timer);
  if (owner) {
    const descriptions = owner.getAttribute('aria-describedby')?.split(/\s+/).filter(id => id && id !== 'hint');
    if (descriptions?.length) owner.setAttribute('aria-describedby', descriptions.join(' '));
    else owner.removeAttribute('aria-describedby');
  }
  if (bubble.matches(':popover-open')) bubble.hidePopover();
  bubble.hidden = true;
  bubble.classList.remove('mode-tip','material-tip');
  bubble.style.removeProperty('max-height');
  owner = null;
}
function show(el: HTMLElement) {
  if (!el.isConnected || !el.getClientRects().length || owner !== el) return hide();
  const action = el.dataset.a?.split(':')[0];
  let [text, key] = hints[action] || [el.dataset.tip];
  if (el.id === 'zoom') text = el.getAttribute('aria-valuetext') + ' · 双击适配当前视图 · Alt + 滚轮缩放';
  if (action === 'collapse')
    text =
      (el.ariaExpanded === 'true' ? '收起' : '展开') + '原曲、歌词和声音片段，保留当前试听方式';
  if (action === 'play') text = el.getAttribute('aria-label');
  if (el.id === 'listen') text = el.getAttribute('aria-label') + '《山谷来信》，不创建工程';
  if (!text) return hide();
  bubble.textContent = hintText(text);
  if (key) {
    const k = document.createElement('kbd');
    k.textContent = key.replace('Ctrl', platform === 'darwin' ? '⌘' : 'Ctrl');
    bubble.append(k);
  }
  const selector = el.dataset.modeGuide;
  if (selector) {
    bubble.classList.add('mode-tip');
    bubble.role = 'dialog';
    bubble.setAttribute('aria-label', '音符盒发声图解');
    stopTour = openTour(bubble, selector, dismissTour);
  } else {
    bubble.classList.toggle('material-tip',el.hasAttribute('data-base-warning'));
    materialHint(bubble, el);
  }
  const descriptions = el.getAttribute('aria-describedby');
  if (!selector) el.setAttribute('aria-describedby', descriptions ? descriptions + ' hint' : 'hint');
  (el.closest('dialog') || document.body).append(bubble);
  bubble.hidden = false;
  bubble.showPopover();
  const rect = anchor(el).getBoundingClientRect();
  if (bubble.classList.contains('material-tip')) {
    const below = innerHeight - rect.bottom - 8;
    const above = rect.top - 8;
    const up = bubble.offsetHeight > below && above > below;
    bubble.style.maxHeight = (up ? above : below) + 'px';
    bubble.style.left = Math.max(8, Math.min(rect.left - 36, innerWidth - bubble.offsetWidth - 8)) + 'px';
    bubble.style.top = (up ? rect.top - bubble.offsetHeight : rect.bottom) + 'px';
    bubble.scrollTop = 0;
    return;
  }
  if (selector) {
    const { offsetHeight: h, offsetWidth: w } = bubble;
    if (pinned) {
      bubble.style.left = (innerWidth - w) / 2 + 'px';
      bubble.style.top = (innerHeight - h) / 2 + 'px';
      bubble.scrollTop = 0;
      return;
    }
    // Keep the control visible so a second click always dismisses the guide.
    const dialog = el.closest('dialog')?.getBoundingClientRect();
    const edge = dialog && innerWidth - dialog.right >= w + 15 ? dialog.right : rect.right;
    const rightSpace = innerWidth - edge - 15;
    const leftSpace = rect.left - 16;
    const beside = Math.max(rightSpace, leftSpace) >= w;
    const above = rect.top - 16;
    const below = innerHeight - rect.bottom - 16;
    const max = beside ? innerHeight - 16 : Math.max(above, below);
    const x = beside ? rightSpace >= w ? edge + 7 : rect.left - w - 7
      : Math.min(innerWidth - w - 8, Math.max(8, rect.right - w));
    const y = beside ? Math.max(8, Math.min(innerHeight - h - 8, rect.top - 32))
      : below >= h || below >= above ? rect.bottom + 7 : rect.top - Math.min(max, h) - 7;
    bubble.style.maxHeight = max + 'px';
    bubble.style.left = x + 'px';
    bubble.style.top = y + 'px';
    bubble.scrollTop = 0;
    return;
  }
  placeHint(rect, action);
  if (text === el.dataset.tip && !action)
    watchTip.observe(el, { attributes: true, attributeFilter: ['data-tip'] });
}
function queue(e: PointerEvent | FocusEvent) {
  if (pinned || !(e.target instanceof Element)) return;
  if (bubble.contains(e.target)) {
    clearTimeout(timer);
    return;
  }
  const control = e.target.closest('label')?.control;
  const el = e.target.closest<HTMLElement>('button,[data-tip]') || (control?.dataset.tip && control);
  if (!el && owner?.dataset.modeGuide && bubble.matches(':popover-open') && e.type === 'pointerover') return;
  if (el === owner) {
    if (bubble.matches(':popover-open')) clearTimeout(timer);
    return;
  }
  if (el && el === dismissed && e.type === 'pointerover') return;
  if (e.type === 'pointerover' && bubble.classList.contains('material-tip')) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      hide();
      if (el?.matches(':hover')) queue(e);
    }, 450);
    return;
  }
  hide();
  if (!el || ('buttons' in e && e.buttons) || (el.closest('#popup') && el.dataset.a !== 'reference')) return;
  owner = el;
  timer = setTimeout(() => show(el), e.type === 'focusin' ? 140 : 380);
}
document.addEventListener('pointerover', queue);
document.addEventListener('pointerout', (e) => {
  if (dismissed && !(e.relatedTarget instanceof Node && dismissed.contains(e.relatedTarget))) dismissed = null;
  if (pinned) return;
  if (!owner || (e.relatedTarget instanceof Node && anchor(owner).contains(e.relatedTarget))) return;
  if (bubble.classList.contains('material-tip')) {
    clearTimeout(timer);
    timer = setTimeout(hide, 450);
  } else if (owner.dataset.modeGuide && bubble.matches(':popover-open')) {
    // Give the pointer time to cross the gap into a scrollable tooltip.
    clearTimeout(timer);
    timer = setTimeout(hide, 180);
  } else hide();
});
document.addEventListener('focusin', (e) => {
  if (e.target instanceof Element && e.target.matches(':focus-visible')) queue(e);
});
document.addEventListener('keydown', (e) => {
  if (e.target instanceof Element && e.target.matches('[data-base-warning]') &&
      (e.key === 'Enter' || e.key === ' ')) {
    if (e.repeat) e.preventDefault();
    e.stopPropagation();
    return;
  }
  if (bubble.classList.contains('material-tip')) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      hide();
      return;
    }
    if (e.target === owner && (e.key === 'PageUp' || e.key === 'PageDown')) {
      e.preventDefault();
      e.stopPropagation();
      bubble.scrollBy(0, bubble.clientHeight * (e.key === 'PageUp' ? -0.8 : 0.8));
      return;
    }
  }
  if (owner?.dataset.modeGuide && bubble.matches(':popover-open')) {
    if (['PageDown', 'PageUp', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      bubble.scrollBy(0, (e.key.startsWith('Page') ? bubble.clientHeight * 0.8 : 36) * (e.key.endsWith('Up') ? -1 : 1));
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      dismissTour();
      return;
    }
    if (e.key === 'Tab' && pinned) {
      const controls = Array.from(bubble.querySelectorAll<HTMLElement>('button,input[role=switch]'));
      const i = controls.indexOf(document.activeElement as HTMLButtonElement);
      e.preventDefault();
      e.stopPropagation();
      const next = e.shiftKey ? (i < 1 ? controls.length - 1 : i - 1) : (i + 1) % controls.length;
      controls[next].focus();
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      if (pinned) e.stopPropagation();
      return;
    }
  }
  // Dismiss a setting's help before the modal itself.
  if (
    e.key === 'Escape' && owner?.matches('input[data-tip],select[data-tip],[data-mode-guide]') &&
    owner.closest('dialog') && bubble.matches(':popover-open')
  ) {
    e.preventDefault();
    e.stopPropagation();
  }
  hide();
}, true);
for (const type of ['pointerdown', 'focusout', 'change', 'scroll', 'click', 'wheel', 'close'])
  document.addEventListener(type, (event) => {
    // Clicking selectable text or switching to a screenshot tool can blur the
    // trigger without moving DOM focus. Outside pointerdown still dismisses it.
    if (type === 'focusout' && bubble.classList.contains('material-tip') &&
        !(event as FocusEvent).relatedTarget) return;
    if (type === 'focusout' && pinned && ((event as FocusEvent).relatedTarget === owner ||
      bubble.contains((event as FocusEvent).relatedTarget as Node))) return;
    if (event.target instanceof Element) {
      if (bubble.classList.contains('material-tip') && bubble.contains(event.target)) return;
      const button = event.target.closest<HTMLElement>('[data-mode-guide],[data-base-warning]');
      if (button && (type === 'click' || type === 'pointerdown')) {
        if (type === 'pointerdown') return;
        const dismiss = pinned && button === owner;
        hide();
        if (!dismiss) {
          owner = button;
          pinned = true;
          button.setAttribute('aria-pressed', 'true');
          show(button);
        }
        return;
      }
      if (bubble.classList.contains('mode-tip') && bubble.contains(event.target)) {
        if (type === 'pointerdown' && event.target.closest('button,article,.head-visibility label')) {
          pinned = true;
          owner.setAttribute('aria-pressed', 'true');
          if ((event as PointerEvent).pointerType === 'mouse') event.preventDefault();
        }
        return;
      }
    }
    hide();
  }, true);
window.addEventListener('resize', hide);
window.addEventListener('blur', () => {
  if (!pinned || !bubble.classList.contains('material-tip')) hide();
});
new MutationObserver(() => {
  if (owner && (!owner.isConnected ||
      (owner.hasAttribute('data-base-warning') && owner.closest('[hidden]')))) hide();
}).observe(document.body, { subtree: true, childList: true, attributeFilter: ['hidden'] });
