import { soundChoice } from './playback-display.ts';
import { downloadAssets, progressText } from './asset-download.ts';
import { $, modal, esc, reason } from './dom.js';
import { supportError } from '../domain/support.ts';
import releases from '../domain/releases.json' with { type: 'json' };

// card: the import confirmation shares this form.
export function versionDialog(project, confirm, creating = true, card = undefined) {
  const action = card?.ok ?? (creating ? '创建工程' : '应用版本');
  modal(
    card?.title ?? (creating ? '新建工程' : '工程游戏版本'),
    `${card?.intro ?? ''}
    ${creating ? '<label class="project-name">工程名称<input id="new-name" maxlength="80" value="' + esc(project.name) + '" required></label>' : ''}
    ${creating ? `<fieldset class="create-mode"><legend>游戏声音</legend>${soundChoice('new-mode', project.buildSoundScheme ?? 'auto')}</fieldset>` : ''}
    <label class="version-row">游戏版本<input id="version-pick" role="combobox" aria-expanded="false" aria-controls="game" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="选你玩的 Java 版本" value="${esc(project.gameVersion ?? '')}"></label>
    <div id="game" role="listbox" aria-label="游戏版本" popover="manual"></div>
    <label id="offline-row" hidden><input type="checkbox" role="switch" id="offline">先不下载，用近似音试听</label>
    ${card?.advanced ?? ''}
    <p id="asset-status" role="status"></p>`,
    apply,
    action,
  );
  const status = $('#asset-status'),
    field = $('#version-pick'),
    menu = $('#game'),
    offline = $('#offline');
  const dialog = $('dialog'),
    ok = $('dialog [type=submit]'),
    body = $('dialog .dbody');
  let version = project.gameVersion,
    current,
    list = releases,
    asked = false,
    active = -1;
  ok.disabled = true;
  const cached = (v) => current?.cached.includes(v) || (v === '26.1.2' && current?.local);
  function update() {
    const valid = !!current && list.includes(version);
    const blocked = valid ? (card?.blocked?.() ?? '') : '';
    ok.disabled = !valid || !!blocked;
    $('#offline-row').hidden = !valid || cached(version);
    const download = valid && !cached(version) && !offline.checked;
    ok.textContent = download ? (creating ? '下载并' + (card ? '开始' : '创建') : '下载并应用') : action;
    status.textContent = blocked ||
      (download ? '会下载声音和贴图，约 30–55 MB。' : '') +
        (valid && supportError(project.buildSupport ?? 'stone', version)
          ? '这个版本没有现在用的垫脚方块，导出前要重选。'
          : '');
  }
  const open = () => menu.matches(':popover-open');
  function mark(i) {
    menu.children[active]?.classList.remove('on');
    active = i;
    const item = menu.children[i];
    item?.classList.add('on');
    item?.scrollIntoView({ block: 'nearest' });
    if (item?.id) field.setAttribute('aria-activedescendant', item.id);
    else field.removeAttribute('aria-activedescendant');
  }
  // Opening shows every version. Typing narrows the list.
  function show(query = '') {
    const ids = list.filter((v) => v.includes(query));
    menu.innerHTML = ids.length
      ? ids
          .map(
            (v) =>
              `<button type="button" role="option" tabindex="-1" id="version-${esc(v)}" data-choice="${esc(v)}" aria-selected="${v === version}"><span>${esc(v)}</span>${cached(v) ? '<small>已下载</small>' : ''}</button>`,
          )
          .join('')
      : '<p>没有这个版本</p>';
    if (!open()) menu.showPopover();
    field.setAttribute('aria-expanded', 'true');
    active = -1;
    mark(ids.length ? Math.max(0, ids.indexOf(version)) : -1);
    if (!ids.length) void latest();
  }
  function hide() {
    if (open()) menu.hidePopover();
    field.setAttribute('aria-expanded', 'false');
    field.removeAttribute('aria-activedescendant');
  }
  function pick(id) {
    version = field.value = id;
    hide();
    update();
  }
  // A version newer than this RSNote is looked up once, when the search finds nothing.
  async function latest() {
    if (asked) return;
    asked = true;
    const items = await window.desktop.assets('list').catch(() => []);
    if (!dialog.contains(field)) return;
    list = [...new Set([...list, ...items])];
    if (open()) show(field.value.trim());
  }
  field.onclick = () => (open() ? hide() : show());
  field.oninput = () => {
    const query = field.value.trim();
    version = list.includes(query) ? query : undefined;
    show(query);
    update();
  };
  field.onblur = hide;
  field.onkeydown = (e) => {
    const n = menu.children.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open()) return show();
      mark((active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open() && menu.children[active]?.dataset.choice) pick(menu.children[active].dataset.choice);
    } else if (e.key === 'Escape' && open()) {
      e.preventDefault();
      e.stopPropagation();
      hide();
    }
  };
  // Keep focus in the field, so clicking a row does not close the list first.
  menu.onpointerdown = (e) => e.preventDefault();
  menu.onmousedown = (e) => e.preventDefault();
  menu.onclick = (e) => {
    const id = e.target.closest('[data-choice]')?.dataset.choice;
    if (id) pick(id);
  };
  offline.onchange = update;
  update();
  window.desktop
    .assets('status')
    .then((result) => {
      if (!dialog.contains(field)) return;
      current = result;
      list = [...new Set([...current.cached, ...releases])];
      if (open()) show(version ? '' : field.value.trim());
      update();
    })
    .catch((e) => (status.textContent = reason(e)));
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
    status.textContent = '正在准备 Java ' + version + ' 的声音和贴图…';
    ok.textContent = '正在准备…';
    try {
      if (download) {
        const job = downloadAssets(version, 'cache');
        job.subscribe((progress) => (status.textContent = progressText(progress)));
        await job.done;
      }
      await confirm(version, name, $('input[name=new-mode]:checked')?.value);
      return true;
    } catch (err) {
      update();
      status.textContent = (reason(err) || '下载没有完成') + '。也可以先不下载。';
      return false;
    } finally {
      body.inert = false;
      dialog.removeEventListener('cancel', lock);
      cancels.forEach((b) => (b.disabled = false));
    }
  }
}
