import { activeDownload, type downloadAssets, progressText } from './asset-download.ts';
import type { AssetProgress } from '../native/asset-transfer.ts';
import { supportById, supportError, supportsFor } from '../domain/support.ts';
import { esc, ic } from './dom.js';
import { bindDisclosures, disclosure } from './disclosure.ts';
import { blockIcons, loadTextures } from './engineering-view.ts';

function tile(url?: string) {
  return url ? '<img alt="" src="' + url + '">' : '<small>缺图</small>';
}
export function paintSupport(button: HTMLButtonElement, url?: string) {
  const name = supportById.get(button.value).name;
  button.innerHTML = tile(url) + '<b>' + esc(name) + '</b>' + ic('up', 15);
  button.setAttribute('aria-label', '选择支撑与导电方块，当前为' + name);
}

export function openSupportMenu(
  root: HTMLElement,
  game: string,
  current: string,
  choose: (id: string) => void,
  download: (version: string) => ReturnType<typeof downloadAssets>,
  currentGame: () => string,
) {
  const dialog = document.createElement('dialog');
  dialog.id = 'support-menu';
  dialog.setAttribute('aria-labelledby', 'support-title');
  const items = supportsFor(game);
  const problem = supportError(current, game);
  const categories = ['全部', ...new Set(items.map((b) => b.category))];
  dialog.innerHTML = `
 <div class="support-head"><b id="support-title">支撑与导电</b><span>Java ${esc(game || '未设置 · 仅通用方块')}</span><button type="button" id="support-cancel">取消</button></div>
 <div class="support-tools"><input autofocus type="search" placeholder="搜索中文名或方块 ID" aria-label="搜索方块"><select aria-label="方块分类">${categories.map((c) => '<option>' + c + '</option>').join('')}</select></div>
 <div class="support-summary"><span role="status"></span><progress aria-label="下载进度" hidden></progress><button type="button" id="support-download" hidden>从 Mojang 下载</button></div>
 <div class="support-grid" role="group" aria-label="可用方块"></div>
 ${disclosure(
   'support-limits',
   '替换限制',
   '替换范围包括沙子下的支撑和中继器输出端。只列出能承重的被动导体，排除沙砾、玻璃、红石块、标靶和会氧化的铜等。原木和柱体竖放，带釉陶瓦朝北。基岩和强化深板岩仅适合创造模式，木材和羊毛需防火。施工导出需 Java 1.16.5 或更新的受支持版本。',
 )}
 <div class="support-foot"><div>当前 · ${esc(supportById.get(current).name)}<strong aria-live="polite"></strong></div><button type="button" class="white" id="support-apply">应用</button></div>`;
  root.append(dialog);
  dialog.querySelector('#support-limits-summary').textContent = '只换线路支撑和导体，保留音色底座';
  bindDisclosures(dialog);
  const input = dialog.querySelector('input'),
    category = dialog.querySelector('select'),
    grid = dialog.querySelector<HTMLElement>('.support-grid'),
    status = dialog.querySelector('[role=status]'),
    meter = dialog.querySelector('progress'),
    hint = dialog.querySelector('.support-foot strong'),
    apply = dialog.querySelector<HTMLButtonElement>('#support-apply'),
    cache = dialog.querySelector<HTMLButtonElement>('#support-download');
  let selected = current,
    icons = new Map<string, string>(),
    loading = !!game,
    shown = 0,
    progress: AssetProgress,
    failure = '',
    revision = 0,
    unsubscribe: () => void;
  const live = () => dialog.isConnected && dialog.open && currentGame() === game;
  const cards = items.map((b) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.dataset.support = b.id;
    card.title = 'minecraft:' + b.id + ' · Java ' + b.since + '+';
    card.innerHTML = '<span></span>' + esc(b.name) + ic('check', 16);
    card.onclick = () => {
      selected = b.id;
      feedback();
    };
    grid.append(card);
    return card;
  });
  function rove(card?: HTMLButtonElement) {
    const target =
      card ??
      cards.find((b) => !b.hidden && b.dataset.support === selected) ??
      cards.find((b) => !b.hidden);
    for (const b of cards) b.tabIndex = b === target ? 0 : -1;
  }
  grid.addEventListener('focusin', (e) => rove(e.target as HTMLButtonElement));
  function feedback() {
    const error = supportError(selected, game);
    apply.disabled = !!error || current === selected;
    hint.textContent =
      error || (current === selected ? '' : '改为 ' + supportById.get(selected).name);
    cards.forEach((card) =>
      card.setAttribute('aria-pressed', String(card.dataset.support === selected)),
    );
  }
  function filter() {
    const search = input.value
      .trim()
      .toLowerCase()
      .replace(/^minecraft:/, '');
    shown = 0;
    cards.forEach((card, i) => {
      const b = items[i];
      card.hidden =
        (category.selectedIndex > 0 && b.category !== category.value) ||
        !(b.id + ' ' + b.name).includes(search);
      if (!card.hidden) shown++;
    });
    rove(cards.find((c) => c === document.activeElement && !c.hidden));
    grid.scrollTop = 0;
    summary();
  }
  function summary() {
    const missing = items.length - icons.size;
    const message = progress
      ? progressText(progress)
      : failure ||
        (!game
          ? '设置版本后可下载材质'
          : loading
            ? '正在读取材质…'
            : missing
              ? missing + ' 种原版材质未缓存或损坏'
              : '原版材质');
    status.textContent = (shown ? shown + ' 种可选' : '没有匹配的方块') + ' · ' + message;
    meter.hidden = !progress?.total;
    if (!meter.hidden) {
      meter.max = progress.total;
      meter.value = progress.received;
    }
    const hide = !game || (!progress && (loading || !missing));
    if (hide && document.activeElement === cache) input.focus({ preventScroll: true });
    cache.hidden = hide;
    cache.setAttribute('aria-disabled', String(!!progress));
    cache.textContent = progress ? '下载中…' : failure ? '重试下载' : '从 Mojang 下载';
  }
  input.oninput = category.onchange = filter;
  function close() {
    unsubscribe?.();
    dialog.close();
    dialog.remove();
  }
  dialog.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  dialog.querySelector<HTMLButtonElement>('#support-cancel').onclick = close;
  cache.onclick = () => {
    if (!live() || progress || loading || cache.hidden) return;
    void follow(download(game));
  };
  apply.onclick = () => {
    if (!apply.disabled) {
      close();
      choose(selected);
    }
  };
  dialog.onkeydown = (e) => {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.target !== input && !grid.contains(e.target as Node)) return;
    const visible = cards.filter((b) => !b.hidden);
    if (e.target === input) {
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        e.preventDefault();
        visible[0]?.focus();
      }
      return;
    }
    const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
    const step = { ArrowDown: columns, ArrowUp: -columns, ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step) {
      e.preventDefault();
      const index = visible.indexOf(e.target as HTMLButtonElement) + step;
      if (index < 0) input.focus();
      else visible[index]?.focus();
    }
  };
  feedback();
  filter();
  dialog.showModal();
  if (!problem)
    cards.find((c) => c.dataset.support === current)?.scrollIntoView({ block: 'nearest' });
  if (!game) {
    for (const card of cards) card.querySelector('span').innerHTML = tile();
    return;
  }
  const pending = activeDownload(game);
  void readIcons();
  if (pending) void follow(pending);

  async function follow(job: ReturnType<typeof downloadAssets>) {
    failure = '';
    unsubscribe = job.subscribe((value) => {
      if (!live()) return;
      progress = value;
      summary();
    });
    try {
      await job.done;
      if (!live()) return;
      progress = undefined;
      await readIcons();
    } catch (error) {
      if (!live()) return;
      progress = undefined;
      failure =
        '下载失败 · ' + error.message.replace(/^Error invoking remote method .*?: Error: /, '');
      summary();
    }
  }

  async function readIcons() {
    const id = ++revision;
    loading = true;
    summary();
    const { images } = await loadTextures(
      game,
      items.map((b) => b.id),
      (v, ids) => window.desktop.textures(v, ids),
      async (url) => {
        const img = new Image();
        img.src = url;
        await img.decode();
        return img;
      },
    );
    if (!live() || id !== revision) return;
    icons = blockIcons(
      items.map(({ id, props }) => ({ id, props, x: 0, y: 0, z: 0 })),
      images,
    );
    for (const card of cards)
      card.querySelector('span').innerHTML = tile(icons.get(card.dataset.support));
    loading = false;
    summary();
  }
}
