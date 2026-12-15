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
  home: ['保存草稿并回到首页'],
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
  options: ['重命名、音乐体检、新建分组或删除音轨'],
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
function hide() {
  clearTimeout(timer);
  if (owner && bubble.matches(':popover-open')) {
    const descriptions = owner.getAttribute('aria-describedby')?.split(/\s+/).filter(id => id && id !== 'hint');
    if (descriptions?.length) owner.setAttribute('aria-describedby', descriptions.join(' '));
    else owner.removeAttribute('aria-describedby');
  }
  if (bubble.matches(':popover-open')) bubble.hidePopover();
  bubble.hidden = true;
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
  bubble.textContent = text.replace(/Ctrl(?! \+ 拖动)/g, platform === 'darwin' ? '⌘' : 'Ctrl');
  if (key) {
    const k = document.createElement('kbd');
    k.textContent = key.replace('Ctrl', platform === 'darwin' ? '⌘' : 'Ctrl');
    bubble.append(k);
  }
  materialHint(bubble, el);
  const descriptions = el.getAttribute('aria-describedby');
  el.setAttribute('aria-describedby', descriptions ? descriptions + ' hint' : 'hint');
  (el.closest('dialog') || document.body).append(bubble);
  bubble.hidden = false;
  bubble.showPopover();
  const rect = anchor(el).getBoundingClientRect();
  const { offsetHeight: h, offsetWidth: w } = bubble;
  // Keep the ruler's marker hint on the rail, clear of the waveform.
  const right = action === 'mark' ? rect.right : innerWidth - 8;
  bubble.style.left =
    Math.max(8, Math.min(right - w, rect.left + (rect.width - w) / 2)) + 'px';
  bubble.style.top =
    Math.max(8, rect.bottom + h + 14 > innerHeight ? rect.top - h - 7 : rect.bottom + 7) + 'px';
}
function queue(e: PointerEvent | FocusEvent) {
  if (!(e.target instanceof Element)) return;
  const control = e.target.closest('label')?.control;
  const el = e.target.closest<HTMLElement>('button,[data-tip]') || (control?.dataset.tip && control);
  if (el === owner) return;
  hide();
  if (!el || ('buttons' in e && e.buttons) || (el.closest('#popup') && el.dataset.a !== 'reference')) return;
  owner = el;
  timer = setTimeout(() => show(el), e.type === 'focusin' ? 140 : 380);
}
document.addEventListener('pointerover', queue);
document.addEventListener('pointerout', (e) => {
  if (owner && !(e.relatedTarget instanceof Node && anchor(owner).contains(e.relatedTarget))) hide();
});
document.addEventListener('focusin', (e) => {
  if (e.target instanceof Element && e.target.matches(':focus-visible')) queue(e);
});
document.addEventListener('keydown', (e) => {
  // Dismiss a setting's help before the modal itself.
  if (
    e.key === 'Escape' && owner?.matches('input[data-tip],select[data-tip]') &&
    owner.closest('dialog') && bubble.matches(':popover-open')
  ) {
    e.preventDefault();
    e.stopPropagation();
  }
  hide();
}, true);
for (const type of ['pointerdown', 'focusout', 'change', 'scroll', 'click', 'wheel', 'close'])
  document.addEventListener(type, hide, true);
for (const type of ['resize', 'blur']) window.addEventListener(type, hide);
new MutationObserver(() => {
  if (owner && !owner.isConnected) hide();
}).observe(document.body, { subtree: true, childList: true });
