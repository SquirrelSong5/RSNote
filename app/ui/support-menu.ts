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
  download: () => void,
) {
  const dialog = document.createElement('dialog');
  dialog.id = 'support-menu';
  dialog.setAttribute('aria-labelledby', 'support-title');
  const items = supportsFor(game);
  const problem = supportError(current, game);
  const categories = ['全部', ...new Set(items.map((b) => b.category))];
  dialog.innerHTML = `
 <div class="support-head"><b id="support-title">支撑与导电</b><span>Java ${esc(game || '未设置 · 仅通用方块')}</span><button id="support-cancel">取消</button></div>
 <div class="support-tools"><input autofocus type="search" placeholder="搜索中文名或方块 ID" aria-label="搜索方块"><select aria-label="方块分类">${categories.map((c) => '<option>' + c + '</option>').join('')}</select></div>
 <div class="support-summary"><span role="status"></span><button id="support-download" hidden>从 Mojang 下载</button></div>
 <div class="support-grid" role="group" aria-label="可用方块"></div>
 ${disclosure(
   'support-limits',
   '替换限制',
   '替换范围包括沙子下的支撑和中继器输出端。只列出能承重的被动导体，排除沙砾、玻璃、红石块、标靶和会氧化的铜等。原木和柱体竖放，带釉陶瓦朝北。基岩和强化深板岩仅适合创造模式，木材和羊毛需防火。施工导出需 Java 1.16.5 或更新的受支持版本。',
 )}
 <div class="support-foot"><div>当前 · ${esc(supportById.get(current).name)}<strong aria-live="polite"></strong></div><button class="white" id="support-apply">应用</button></div>`;
  root.append(dialog);
  dialog.querySelector('#support-limits-summary').textContent = '只换线路支撑和导体，保留音色底座';
  bindDisclosures(dialog);
  const input = dialog.querySelector('input'),
    category = dialog.querySelector('select'),
    grid = dialog.querySelector<HTMLElement>('.support-grid'),
    status = dialog.querySelector('[role=status]'),
    hint = dialog.querySelector('.support-foot strong'),
    apply = dialog.querySelector<HTMLButtonElement>('#support-apply'),
    cache = dialog.querySelector<HTMLButtonElement>('#support-download');
  let selected = current,
    icons = new Map<string, string>(),
    loading = !!game;
  const cards = items.map((b) => {
    const card = document.createElement('button');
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
    let shown = 0;
    cards.forEach((card, i) => {
      const b = items[i];
      card.hidden =
        (category.selectedIndex > 0 && b.category !== category.value) ||
        !(b.id + ' ' + b.name).includes(search);
      if (!card.hidden) shown++;
    });
    rove(cards.find((c) => c === document.activeElement && !c.hidden));
    grid.scrollTop = 0;
    const missing = items.length - icons.size;
    status.textContent =
      (shown ? shown + ' 种可选' : '没有匹配的方块') +
      ' · ' +
      (!game
        ? '设置版本后可下载材质'
        : loading
          ? '正在读取材质…'
          : missing
            ? missing + ' 种原版材质未缓存或损坏'
            : '原版材质');
    cache.hidden = !game || loading || !missing;
  }
  input.oninput = category.onchange = filter;
  function close() {
    dialog.close();
    dialog.remove();
  }
  dialog.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  dialog.querySelector<HTMLButtonElement>('#support-cancel').onclick = close;
  cache.onclick = () => {
    close();
    download();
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
  void loadTextures(
    game,
    items.map((b) => b.id),
    (v, ids) => window.desktop.textures(v, ids),
    async (url) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    },
  ).then(({ images }) => {
    if (!dialog.isConnected) return;
    icons = blockIcons(
      items.map(({ id, props }) => ({ id, props, x: 0, y: 0, z: 0 })),
      images,
    );
    for (const card of cards)
      card.querySelector('span').innerHTML = tile(icons.get(card.dataset.support));
    loading = false;
    const scroll = grid.scrollTop;
    filter();
    grid.scrollTop = scroll;
  });
}
