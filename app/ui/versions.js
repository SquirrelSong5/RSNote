import { soundChoice } from './playback-display.ts';
import { downloadAssets, progressText } from './asset-download.ts';
import { $, modal, esc, ic } from './dom.js';
import { choices } from './choices.js';
import { supportError } from '../domain/support.ts';
import releases from '../domain/releases.json' with { type: 'json' };

const lastVersionKey = 'rsnote-game-version';
// The version people picked last time. Without one, they choose it themselves.
function rememberedVersion() {
  try {
    return localStorage.getItem(lastVersionKey) || undefined;
  } catch {
    return undefined;
  }
}
function rememberVersion(version) {
  try {
    localStorage.setItem(lastVersionKey, version);
  } catch {}
}

// card: the import confirmation shares this form. It keeps the chosen version visible
// in one row and folds the full version list until it is needed.
export function versionDialog(project, confirm, creating = true, card = undefined) {
  modal(
    card?.title ?? (creating ? '新建工程' : '工程游戏版本'),
    `${card?.intro ?? ''}
    ${creating ? '<label class="project-name">工程名称<input id="new-name" maxlength="80" value="' + esc(project.name) + '" required></label>' : ''}
    ${creating ? `<fieldset class="create-mode"><legend>游戏声音</legend>${soundChoice('new-mode', project.buildSoundScheme ?? 'auto')}</fieldset>` : ''}
    ${card ? `<div class="version-pick">
      <span id="version-label">游戏版本</span>
      <button type="button" id="version-toggle" class="light" aria-labelledby="version-label version-current" aria-expanded="false" aria-controls="version-panel"><span id="version-current"></span>${ic('down', 14)}</button>
      <small id="version-ready"></small>
    </div>` : ''}
    <div id="version-panel">
    <div class="version-tools">
      ${card ? '' : '<b>Minecraft Java 版 <span class="required">必选</span></b>'}
      <input type="search" placeholder="搜索版本" id="query" aria-label="搜索游戏版本">
      <button type="button" id="online" class="light">刷新列表</button>
    </div>
    <div class="choices" id="game" role="group" aria-label="游戏版本"></div>
    </div>
    <label id="offline-row" hidden><input type="checkbox" role="switch" id="offline">暂不下载，使用合成音色试听</label>
    ${card?.advanced ?? ''}
    <p id="asset-status" role="status">请选择目标游戏版本。以后打开此工程时，将自动使用对应的音色和方块。</p>`,
    apply,
    card?.ok ?? (creating ? '创建工程' : '应用版本'),
  );
  const status = $('#asset-status'),
    load = $('#online'),
    query = $('#query'),
    grid = $('#game'),
    offline = $('#offline');
  const dialog = $('dialog'),
    ok = $('dialog [type=submit]'),
    body = $('dialog .dbody');
  let version = project.gameVersion ?? (creating ? rememberedVersion() : undefined),
    current,
    list = releases,
    loading = false;
  ok.disabled = true;
  const action = card?.ok ?? (creating ? '创建工程' : '应用版本');
  const panel = $('#version-panel'),
    toggle = $('#version-toggle');
  const fold = (open) => {
    if (!card) return;
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  };
  if (card) {
    // Nothing chosen yet: the list stays open until the person picks a version.
    fold(!version);
    toggle.onclick = () => {
      fold(panel.hidden);
      if (!panel.hidden) query.focus();
    };
  }
  function update() {
    // The search only narrows the open list. A folded card keeps the chosen version.
    const valid =
      !!current && list.includes(version) && (!!panel.hidden || version?.includes(query.value.trim()));
    const cached = current?.cached.includes(version) || (version === '26.1.2' && current?.local);
    const blocked = valid ? (card?.blocked?.() ?? '') : '';
    ok.disabled = loading || !valid || !!blocked;
    $('#offline-row').hidden = !valid || cached;
    const download = valid && !cached && !offline.checked;
    ok.textContent = download ? (creating ? '下载并' + (card ? '开始' : '创建') : '下载并应用') : action;
    if (card) {
      $('#version-current').textContent = version ? 'Java ' + version : '还没选';
      $('#version-ready').textContent = !version
        ? '选一个你玩的版本'
        : !current
          ? ''
          : cached
            ? '声音和贴图已下载'
            : offline.checked
              ? '先用合成音色试听'
              : '开始时下载声音和贴图';
    }
    if (blocked) {
      status.textContent = blocked;
      return;
    }
    // The card's version row already says whether a download is needed.
    if (card) {
      status.textContent = !valid
        ? ''
        : (version.startsWith('1.') ? '旧版本缺少的音色使用合成试听。' : '') +
          (download ? '约 30–55 MB，只缓存声音和贴图。' : '');
      return;
    }
    status.textContent = !valid
      ? '请选择目标游戏版本。版本会随工程一起保存。'
      : 'Java ' +
        version +
        ' · ' +
        (cached
          ? '已有本地采样与贴图，可离线使用。'
          : download
            ? '将从 Mojang 下载音色和客户端 JAR（约 30–55 MB），只缓存采样和贴图。'
            : '将保留目标版本，可稍后在文件菜单的「游戏版本」下载音色。') +
        (valid && version.startsWith('1.') ? ' 旧版本缺少的音色使用合成试听。' : '') +
        (supportError(project.buildSupport ?? 'stone', version)
          ? ' 现有支撑方块与此版本不兼容，导出前需在「放进游戏」里重新选择。'
          : '');
  }
  function display() {
    const ids = list.filter((v) => v.includes(query.value.trim()));
    choices(
      grid,
      ids.map((v) => [
        v,
        v,
        current?.cached.includes(v) || (v === '26.1.2' && current?.local) ? '已就绪' : '',
      ]),
      version,
      (id) => {
        version = id;
        // The card folds the list again; the chosen version stays in its row.
        if (card) {
          fold(false);
          toggle.focus();
        }
        update();
      },
    );
    if (!ids.length) grid.textContent = '未找到版本，可刷新列表后再搜索。';
    grid.scrollTop = 0;
    update();
  }
  display();
  window.desktop
    .assets('status')
    .then((result) => {
      if (!dialog.contains(grid)) return;
      current = result;
      list = [...new Set([...current.cached, ...releases])];
      display();
    })
    .catch((e) => (status.textContent = e.message));
  query.oninput = display;
  offline.onchange = update;
  query.onkeydown = (e) => {
    if (e.key === 'Enter') e.preventDefault();
  };
  load.onclick = async () => {
    loading = true;
    load.disabled = true;
    load.textContent = '刷新中…';
    update();
    try {
      const items = await window.desktop.assets('list');
      if (!dialog.contains(grid)) return;
      list = [...new Set([...(current?.cached ?? []), ...items])];
      load.textContent = '已刷新';
      loading = false;
      display();
    } catch (e) {
      loading = false;
      update();
      status.textContent = e.message;
      load.textContent = '重新获取';
      load.disabled = false;
    }
  };
  return { update };
  async function apply() {
    if (ok.disabled) return false;
    const name = creating ? $('#new-name').value.trim() : project.name;
    if (creating && !name) {
      status.textContent = '请填写工程名称';
      return false;
    }
    const download = !$('#offline-row').hidden && !offline.checked;
    ok.disabled = body.inert = true;
    const cancels = Array.from(dialog.querySelectorAll('[data-a="dismiss"]'));
    const lock = (e) => e.preventDefault();
    dialog.addEventListener('cancel', lock);
    cancels.forEach((b) => (b.disabled = true));
    status.textContent = '正在准备 Java ' + version + ' 的音色和贴图…';
    ok.textContent = '正在准备…';
    try {
      if (download) {
        const job = downloadAssets(version, 'cache');
        job.subscribe((progress) => (status.textContent = progressText(progress)));
        await job.done;
      }
      rememberVersion(version);
      await confirm(version, name, $('input[name=new-mode]:checked')?.value);
      return true;
    } catch (err) {
      update();
      status.textContent = err.message + '。可选择暂不下载。';
      return false;
    } finally {
      body.inert = false;
      dialog.removeEventListener('cancel', lock);
      cancels.forEach((b) => (b.disabled = false));
    }
  }
}
