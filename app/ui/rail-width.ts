// 轨头宽度：拖动轨头右边缘加宽，写音和编排共用。
// 最窄是当前窗口下的默认宽度，最宽是窗口宽度的一半；窗口变小时收回上限内。
// 记在用户设置（配置目录的 preferences.json）里，所有工程通用，不写进工程。
const root = document.documentElement;
const step = 10;
let saved: number | null = null;
let redraw = () => {};
// 比这窄时轨头只留颜色、名称、静音和独奏，其余放进悬停和右键菜单。
const roomy = 300;
let wide = false;
export const railWide = () => wide;

/** 编排里的轨道高度，Alt + 滚轮调整，只在本次打开期间有效。 */
let laneHeight = 0;
export function zoomLanes(factor: number) {
  const next = Math.min(112, Math.max(30, (laneHeight || document.querySelector('#trackList .lane')?.clientHeight || 44) * factor));
  if (next === laneHeight) return false;
  laneHeight = next;
  root.style.setProperty('--lane-height', Math.round(next) + 'px');
  return true;
}

/** 当前窗口下 CSS 给出的默认宽度。 */
function defaultWidth() {
  const inline = root.style.getPropertyValue('--rail');
  root.style.removeProperty('--rail');
  const value = parseInt(getComputedStyle(root).getPropertyValue('--rail'));
  if (inline) root.style.setProperty('--rail', inline);
  return value;
}

export function railLimits() {
  const min = defaultWidth();
  return { min, max: Math.max(min, Math.floor(window.innerWidth / 2)) };
}

function apply(width: number, min: number) {
  if (width === min) root.style.removeProperty('--rail');
  else root.style.setProperty('--rail', width + 'px');
  wide = width >= roomy;
  root.classList.toggle('rail-wide', wide);
}

/** 按设置和窗口宽度算出实际宽度并写到 --rail；等于默认宽度时交回 CSS。 */
export function applyRailWidth() {
  const { min, max } = railLimits();
  const width = Math.min(max, Math.max(min, saved ?? min));
  apply(width, min);
  const handle = document.querySelector<HTMLElement>('#rail-resize');
  if (handle) {
    handle.ariaValueMin = String(min);
    handle.ariaValueMax = String(max);
    handle.ariaValueNow = String(width);
  }
  return width;
}

export function savedRailWidth() {
  return saved;
}

function valid(value: unknown): value is number | null {
  return value === null || (Number.isInteger(value) && (value as number) > 0 && (value as number) <= 10000);
}

/** 改宽度并记进用户设置。null 恢复默认宽度。 */
export async function setRailWidth(value: number | null) {
  if (!valid(value)) throw Error('railWidth 需要正整数像素，或 null 恢复默认');
  const previous = saved;
  saved = value;
  applyRailWidth();
  redraw();
  try {
    await window.desktop.preferences('configure', { railWidth: value });
  } catch (error) {
    saved = previous;
    applyRailWidth();
    redraw();
    throw error;
  }
}

function persist(width: number) {
  const value = width <= railLimits().min ? null : width;
  if (value === saved) return;
  saved = value;
  window.desktop?.preferences('configure', { railWidth: value }).catch(() => {});
}

export function mountRailResize(draw: () => void) {
  redraw = draw;
  const handle = document.querySelector<HTMLElement>('#rail-resize')!;
  let frame = 0;
  const schedule = () => {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        redraw();
      });
  };
  const show = (width: number) => {
    const { min, max } = railLimits();
    width = Math.round(Math.min(max, Math.max(min, width)));
    apply(width, min);
    handle.ariaValueNow = String(width);
    schedule();
    return width;
  };
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    handle.setPointerCapture(e.pointerId);
    handle.classList.add('dragging');
    const left = document.querySelector('#workspace')!.getBoundingClientRect().left;
    let width = applyRailWidth();
    const move = (m: PointerEvent) => {
      width = show(m.clientX - left);
    };
    const up = () => {
      handle.classList.remove('dragging');
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      persist(width);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  });
  handle.addEventListener('keydown', (e) => {
    const { min, max } = railLimits();
    const now = applyRailWidth();
    const next =
      e.key === 'ArrowLeft' ? now - step
      : e.key === 'ArrowRight' ? now + step
      : e.key === 'Home' ? min
      : e.key === 'End' ? max
      : undefined;
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    persist(show(next));
  });
}

// 启动时读一次设置；读到后由调用方重画。
export const railWidthReady = (async () => {
  try {
    const value = (await window.desktop?.preferences('get'))?.railWidth;
    saved = valid(value) ? value : null;
  } catch {
    saved = null;
  }
  applyRailWidth();
})();
