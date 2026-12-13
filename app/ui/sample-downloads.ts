import { publicSounds, type Sample } from '../domain/samples.ts';
import type { DownloadStatus } from '../native/sample-cache.ts';
import { optionTags } from './choices.js';
import { btn } from './dom.js';

const labels = {
  ready: '本机已下载',
  missing: '本机未下载',
  damaged: '本机文件损坏',
  outdated: '有新版本',
};

export function mountDownloads(
  root: HTMLElement,
  list: Sample[],
  id: string,
  apply: (sample: Sample) => Promise<void>,
) {
  const panel = root.querySelector<HTMLElement>('#sample-downloads');
  const matches = (item: (typeof publicSounds)[number], sample: Sample) =>
    sample.source === item.source && sample.sha256 === item.sha256;
  const selected = publicSounds.find((item) => list.some((s) => s.id === id && matches(item, s)));
  panel.innerHTML = `
    <h4>公共音色 <small id="sample-category"></small></h4>
    <div class="sample-row btn-row">
      <select aria-label="公共音色" id="sample-public"></select>
      ${btn({ 'data-op': 'cache' }, '仅下载', '', 'light', true)}
      ${btn({ 'data-op': 'download' }, '正在检查…', '', 'light', true)}
    </div>
    <small role="status" id="sample-local"></small>
    <small id="sample-credit"></small>`;
  const select = panel.querySelector('select');
  const save = panel.querySelector<HTMLButtonElement>('[data-op=cache]');
  const use = panel.querySelector<HTMLButtonElement>('[data-op=download]');
  const status = panel.querySelector('#sample-local');
  const notice = root.querySelector('#sample-status');
  let index: Record<string, DownloadStatus> = {};
  let checked = false;
  const applied = (item: (typeof publicSounds)[number]) =>
    list.some((s) => matches(item, s))
      ? selected === item
        ? '当前槽位已应用'
        : '工程其他槽位已应用'
      : '工程未应用';
  function options(key = selected?.key) {
    select.innerHTML = optionTags(
      publicSounds.map((item) => {
        const local = index[item.key];
        const state = local ? ' · ' + labels[local.state] : '';
        return [
          item.key,
          item.title + state + (list.some((s) => matches(item, s)) ? ' · 工程已应用' : ''),
        ];
      }),
      key,
    );
    display();
  }
  function display() {
    const item = publicSounds[select.selectedIndex];
    const local = index[item.key]?.state;
    panel.querySelector('#sample-category').textContent = [
      item.category,
      item.provider,
      item.pitch,
    ].join(' · ');
    panel.querySelector('#sample-credit').textContent = item.license;
    status.textContent =
      (local ? labels[local] : checked ? '本机状态未知' : '正在检查本机文件…') +
      ' · ' +
      applied(item) +
      (local === 'ready' ? ' · 可离线使用' : '');
    save.hidden = local === 'ready';
    save.disabled = !checked;
    save.textContent =
      local === 'damaged' ? '重新下载' : local === 'outdated' ? '下载更新' : '仅下载';
    use.disabled = !checked || selected === item;
    use.textContent =
      selected === item ? '已应用' : local === 'ready' ? '使用本机音色' : '下载并使用';
  }
  async function inspect() {
    const originals = list
      .filter((s) => publicSounds.some((item) => matches(item, s)))
      .map(({ source, sha256, original }) => ({ source, sha256, original }));
    try {
      index = await window.desktop.sample('status', originals.length ? originals : undefined);
    } catch (error) {
      index = {};
      if (!notice.textContent) notice.textContent = '无法检查本机音色。' + error.message;
    } finally {
      checked = true;
      options(select.value);
    }
  }
  options();
  void inspect();
  select.onchange = display;
  save.onclick = use.onclick = async (event) => {
    event.stopPropagation();
    if (root.inert || !checked) return;
    const key = select.value;
    const using = event.currentTarget === use;
    root.inert = true;
    notice.textContent =
      index[key]?.state === 'ready' ? '正在读取本机音色…' : '正在下载并校验音色…';
    try {
      const sample = using ? await window.desktop.sample('add', { id, key }) : null;
      index[key] = sample
        ? { state: 'ready', sha256: sample.sha256 }
        : await window.desktop.sample('cache', key);
      if (!root.isConnected) return;
      options(key);
      notice.textContent = '已下载到本机，其他工程也可离线使用。';
      if (sample) await apply(sample);
    } catch (error) {
      notice.textContent = error.message;
      if (index[key]?.state === 'ready') await inspect();
    } finally {
      root.inert = false;
    }
  };
}
