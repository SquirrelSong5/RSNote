import { publicSounds, type Sample } from '../domain/samples.ts';
import { recommendedPublicSound } from '../domain/sample-catalog.ts';
import { catalogCredit, creditLine } from '../domain/sound-credits.ts';
import type { DownloadStatus } from '../native/sample-cache.ts';
import { publicZones } from '../domain/recorded-public-sound.ts';
import { optionTags } from './choices.js';
import { btn } from './dom.js';
import { bindDisclosures, disclosure, setExpanded } from './disclosure.ts';

const labels = {
  ready: '本机已下载',
  missing: '本机未下载',
  damaged: '本机文件损坏',
  outdated: '有新版本',
  partial: '本机已下载部分录音',
};

export function mountDownloads(
  root: HTMLElement,
  list: Sample[],
  id: string,
  apply: (sample: Sample[]) => Promise<void>,
  expanded = false,
  toggled?: (open: boolean) => void,
) {
  const panel = root.querySelector<HTMLElement>('#sample-downloads');
  const matches = (item: (typeof publicSounds)[number], sample: Sample) =>
    item.revision
      ? item.zones.some((zone) => sample.source === zone.source && sample.sha256 === zone.sha256)
      : sample.source === item.source && sample.sha256 === item.sha256;
  const complete = (item: (typeof publicSounds)[number], slot: string) => {
    const subset = list.filter((s) => s.id === slot && !s.layer);
    return item.zones
      ? item.zones.length === subset.length &&
          item.zones.every((z) => subset.some((s) => s.source === z.source && s.root === z.root))
      : subset.length === 1 &&
          matches(item, subset[0]) &&
          !!subset[0].unpitched === !!item.unpitched;
  };
  const appliedToSlot = (item: (typeof publicSounds)[number]) =>
    list.find((s) => s.id === id && matches(item, s));
  const selected =
    publicSounds.find((item) => item.revision && appliedToSlot(item)) ??
    publicSounds.find((item) => complete(item, id));
  // The whole public catalog folds away. Only its summary stays on the first screen.
  panel.innerHTML = disclosure('sample-roots', '公共音色', `
    <div class="sample-row btn-row">
      <select aria-label="公共音色" id="sample-public"></select>
      ${btn({ 'data-op': 'cache' }, '仅下载', '', 'light', true)}
      ${btn({ 'data-op': 'download' }, '正在检查…', '', 'light', true)}
    </div>
    <div class="sample-row" id="sample-layer-selection" hidden>
      <label>录音音域 <input id="sample-root-range" aria-label="录音音域" type="text" placeholder="全部，或 60-72"></label>
      <label>奏法 <select aria-label="公共录音奏法" id="sample-public-articulation"></select></label>
      <label>力度 <input id="sample-public-velocity" aria-label="公共录音力度" type="text" inputmode="decimal" size="5" placeholder="全部"></label>
    </div>
    <small role="status" id="sample-local"></small>
    <small id="sample-zones"></small>
    <small id="sample-percussion" hidden></small>
    <small id="sample-credit"></small>
    <small id="sample-homepage" hidden></small>`, 'sample-category');
  bindDisclosures(panel);
  const fold = panel.querySelector<HTMLElement>('#sample-roots');
  if (expanded) setExpanded(fold, true);
  fold.querySelector('.disclosure-toggle').addEventListener('click', () =>
    toggled?.(fold.querySelector('.disclosure-toggle').getAttribute('aria-expanded') === 'true'));
  const select = panel.querySelector<HTMLSelectElement>('#sample-public');
  const range = panel.querySelector<HTMLInputElement>('#sample-root-range');
  const articulation = panel.querySelector<HTMLSelectElement>('#sample-public-articulation');
  const velocity = panel.querySelector<HTMLInputElement>('#sample-public-velocity');
  const save = panel.querySelector<HTMLButtonElement>('[data-op=cache]');
  const use = panel.querySelector<HTMLButtonElement>('[data-op=download]');
  const status = panel.querySelector('#sample-local');
  const notice = root.querySelector('#sample-status');
  let index: Record<string, DownloadStatus> = {};
  let checked = false;
  function applied(item: (typeof publicSounds)[number]) {
    if (item.revision) return appliedToSlot(item) ? '这种乐器已用上其中的录音' : '这种乐器还没用';
    if (complete(item, id)) return '这种乐器已在用';
    return list.some((s) => matches(item, s) && complete(item, s.id))
      ? '其他乐器在用'
      : '还没用上';
  }
  function options(key = selected?.key ?? recommendedPublicSound.key) {
    select.innerHTML = optionTags(
      publicSounds.map((item) => {
        const local = index[item.key];
        const state = local ? ' · ' + labels[local.state] : '';
        return [
          item.key,
          item.title + state + (list.some((s) => matches(item, s)) ? ' · 已在用' : ''),
        ];
      }),
      key,
    );
    configure();
  }
  let configured: string;
  function configure() {
    const item = publicSounds[select.selectedIndex];
    if (configured !== item.key) {
      configured = item.key;
      velocity.value = '';
      const primary = item.zones?.find((z) => z.source === item.source);
      range.value = item.revision ? String(appliedToSlot(item)?.root ?? primary.root) : '';
      articulation.innerHTML = optionTags(
        [
          ['', '全部奏法'],
          ...Array.from(
            new Set(item.zones?.flatMap((z) => (z.layer ? [z.layer.articulation] : []))),
          ).map((value): [string, string] => [value, value]),
        ],
        '',
      );
    }
    display();
  }
  const selection = () => ({
    roots: range.value,
    articulation: articulation.value,
    velocity: velocity.value.trim() ? Number(velocity.value) : undefined,
  });
  function display() {
    const item = publicSounds[select.selectedIndex];
    const local = index[item.key]?.state;
    const details = panel.querySelector<HTMLElement>('#sample-zones');
    const percussion = panel.querySelector<HTMLElement>('#sample-percussion');
    const homepage = panel.querySelector<HTMLElement>('#sample-homepage');
    const layered = !!item.revision;
    panel.querySelector<HTMLElement>('#sample-layer-selection').hidden = !layered;
    homepage.hidden = !layered;
    if (layered) homepage.textContent = item.homepage;
    details.hidden = !item.zones;
    percussion.hidden = !!item.zones;
    const category = panel.querySelector('#sample-category');
    if (item.zones) {
      const roots = Array.from(new Set(item.zones.map((z) => z.root))).sort((a, b) => a - b);
      category.textContent =
        item.provider +
        ' · ' +
        item.zones.length +
        ' 份录音 · ' +
        (layered ? roots.length + ' 键 · ' : '') +
        'MIDI ' +
        roots[0] +
        '–' +
        roots.at(-1);
      const layers = layered
        ? Array.from(
            new Set(
              item.zones.map((z) => {
                const layer = z.layer;
                return (
                  layer.articulation +
                  ' / 力度 ' +
                  layer.velocity.join('–') +
                  (layer.durationMs ? ' / ' + layer.durationMs.join('–') + ' ms' : ' / 自然音')
                );
              }),
            ),
          )
        : [];
      details.textContent = [
        (layered ? '实录 MIDI ' : '根音 MIDI ') + roots.join(' / '),
        ...layers,
        ...(item.gaps ?? []),
      ].join(' · ');
    } else {
      category.textContent = percussion.textContent = item.provider + ' · 1 份录音 · 非定音';
    }
    {
      // 许可一句话来自结构化字段；悬停看出处、固定版本和待确认的事。
      const credit = catalogCredit(item);
      const node = panel.querySelector<HTMLElement>('#sample-credit');
      node.textContent = creditLine(credit);
      node.title = [credit.source, '固定版本：' + credit.pinned, ...(credit.pending ?? []).map((x) => '待确认：' + x)].join('\n');
    }
    let chosen = [];
    let invalid = '';
    if (layered) {
      try {
        if (item.requireRoots && !range.value.trim()) throw Error('请指定 MIDI 单键或范围');
        chosen = publicZones(item.zones, selection());
      } catch (error) {
        invalid = error.message;
      }
    }
    const ready = layered
      ? chosen.length > 0 && chosen.every((zone) => index[item.key]?.cached?.includes(zone.sha256))
      : local === 'ready';
    const allApplied = layered
      ? chosen.length > 0 &&
        chosen.every((zone) =>
          list.some((s) => s.id === id && s.source === zone.source && s.sha256 === zone.sha256),
        )
      : complete(item, id);
    const size = layered && chosen.reduce((total, zone) => total + zone.bytes, 0);
    status.textContent =
      (local ? labels[local] : checked ? '本机状态未知' : '正在检查本机文件…') +
      ' · ' +
      applied(item) +
      (chosen.length
        ? ' · 本次 ' + chosen.length + ' 份 · ' + (size / 1048576).toFixed(2) + ' MiB'
        : '') +
      (ready ? (layered ? ' · 所选可离线使用' : ' · 可离线使用') : '') +
      (invalid ? ' · ' + invalid : '');
    save.hidden = ready;
    save.disabled = !checked || !!invalid;
    save.textContent =
      local === 'damaged' ? '重新下载' : local === 'outdated' ? '下载更新' : '仅下载';
    use.disabled = !checked || allApplied || !!invalid;
    use.textContent = allApplied ? '已应用' : ready ? '使用本机音色' : '下载并使用';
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
  select.onchange = configure;
  velocity.oninput = range.oninput = articulation.onchange = display;
  save.onclick = use.onclick = async (event) => {
    event.stopPropagation();
    if (root.inert || !checked) return;
    const key = select.value;
    const request = publicSounds.find((item) => item.key === key).revision
      ? { key, ...selection() }
      : key;
    const using = event.currentTarget === use;
    root.inert = true;
    notice.textContent = save.hidden ? '正在读取本机音色…' : '正在下载并校验音色…';
    try {
      const sample = using
        ? await window.desktop.sample('instrument', {
            id,
            ...(typeof request === 'string' ? { key } : request),
          })
        : null;
      if (sample) await inspect();
      else index[key] = await window.desktop.sample('cache', request);
      if (!root.isConnected) return;
      options(key);
      notice.textContent = '已下载到本机，其他工程也可离线使用。';
      if (sample) await apply(sample);
    } catch (error) {
      notice.textContent = error.message;
      await inspect();
    } finally {
      root.inert = false;
    }
  };
}
