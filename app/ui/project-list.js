import { $, dlg, btn, esc, ic, modal, tip } from './dom.js';
import { state } from './session.js';
import { recover } from './projects.js';
import { queueCliProject } from './cli-project-open.ts';
import { guideRecent } from './onboarding.ts';

let removed = false, rows = [], archived = [],
  epoch = 0;
// Rows hidden before the main process confirms. A failure restores only its own row.
const pending = new Set();
const visible = (list) => list.filter((r) => !pending.has(r.id));
const stamp = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const day = 24 * 3600 * 1000;
function when(row) {
  if (removed && Number.isFinite(row.removedAt)) {
    const left = Math.max(1, Math.ceil((row.removedAt + 30 * day - Date.now()) / day));
    return `<time datetime="${new Date(row.removedAt).toISOString()}">还剩 ${left} 天</time>`;
  }
  const ms = row.draft ? row.date : row.modifiedAt;
  if (!Number.isFinite(ms)) return '<time>文件不可用</time>';
  return `<time datetime="${new Date(ms).toISOString()}">修改 ${stamp.format(ms)}</time>`;
}
// 一份工程一行，只区分已保存和未保存。
function status(row) {
  return !row.unsaved ? '' : row.draft ? '未保存' : '未保存的更改';
}
const hint = (row) => row.path || '还没有保存成文件';
function renderHome() {
  const list = visible(rows);
  guideRecent(list.length > 0);
  $('#recent').innerHTML = list.length
    ? list
        .slice(0, 6)
        .map((r) =>
          btn(
            'recent:' + r.id,
            ic('file') + '<span>' + esc(r.name) + '</span>' +
              (r.unsaved ? '<em>' + status(r) + '</em>' : '') + '<small>' + when(r) + '</small>',
            hint(r),
          ),
        )
        .join('')
    : '<p class="muted">在这里继续上次的创作</p>';
}
export async function refreshList() {
  if (state.p) return;
  const token = ++epoch;
  const data = await window.desktop.recent();
  if (token !== epoch || state.p) return;
  rows = data;
  renderHome();
  if (dlg.open && $('#project-search')) {
    if (removed) {
      const list = await window.desktop.recent(true);
      if (token !== epoch || state.p || !dlg.open || !$('#project-search')) return;
      archived = list;
    }
    filter();
  }
}
function filter() {
  $('#project-removed').textContent = removed ? '返回全部工程' : '最近删除';
  const q = $('#project-search').value.trim().toLowerCase();
  const found = visible(removed ? archived : rows).filter((r) => (r.name + ' ' + (r.path || '')).toLowerCase().includes(q));
  $('#project-total').textContent = found.length + ' 个工程';
  $('#project-list').innerHTML =
    found
      .map(
        (r) => `<div class="project-line">
 <button type="button" data-open="${r.id}" data-tip="${esc(hint(r))}">
 ${ic('file', 18)}<span><b>${esc(r.name)}</b><small>${esc([status(r), r.path].filter(Boolean).join(' · '))}</small></span>
 ${when(r)}</button>
 ${r.path ? `<button type="button" data-show="${r.id}" data-tip="在文件夹中显示" aria-label="在文件夹中显示">${ic('open')}</button>` : ''}
 ${removed ? `<button type="button" data-restore="${r.id}" aria-label="恢复" data-tip="放回工程列表">${ic('undo', 16)}</button>` : r.draft ? `<button type="button" data-remove="${r.id}" data-tip="删除，30 天内可在「最近删除」找回" aria-label="删除">${ic('close', 14)}</button>` : `<button type="button" data-remove="${r.id}" data-tip="从列表移除，文件不动" aria-label="从列表移除">${ic('close', 14)}</button>`}</div>`,
      )
      .join('') || (removed ? '<p>最近 30 天没有删除过工程</p>' : '<p>没有匹配的工程</p>');
}
// Optimistic: the row leaves at once, the index is updated in the background.
async function drop(button, id, restore) {
  const line = button.closest('.project-line');
  const index = [...$('#project-list').querySelectorAll('.project-line')].indexOf(line);
  pending.add(id);
  renderHome();
  filter();
  const next = $('#project-list').querySelectorAll('.project-line')[index] ??
    [...$('#project-list').querySelectorAll('.project-line')].at(-1);
  (next?.querySelector('[data-remove],[data-restore]') ?? $('#project-search'))?.focus();
  try {
    await window.desktop.forget(id, restore);
    rows = rows.filter((r) => r.id !== id);
    archived = archived.filter((r) => r.id !== id);
    pending.delete(id);
    await refreshList();
  } catch (err) {
    pending.delete(id);
    renderHome();
    if (dlg.open && $('#project-search')) filter();
    // Users see one plain sentence. The IPC error stays in the log.
    console.error(err);
    tip(restore ? '恢复失败，工程仍在最近删除' : '移除失败，已放回列表');
  }
}
$('#all-projects').onclick = () => {
  removed = false;
  modal(
    '全部工程',
    '<div class="project-search"><input type="search" aria-label="搜索工程" id="project-search" placeholder="搜索工程名或文件路径"><small id="project-total"></small><button type="button" id="project-removed"></button></div><div id="project-list"></div>',
  );
  $('#project-search').oninput = filter;
  $('#project-removed').onclick = async () => {
    removed = !removed;
    $('#project-search').value = '';
    await refreshList();
  };
  dlg.addEventListener('close', () => {
    removed = false;
    void refreshList();
  }, { once: true });
  $('#project-list').onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const { open, show, remove, restore } = b.dataset;
    try {
      if (open) {
        dlg.close();
        await recover(open);
      }
      if (show) await window.desktop.reveal(show);
      if (remove || restore) await drop(b, remove || restore, !!restore);
    } catch (err) {
      tip(err.message);
    }
  };
  filter();
};
window.desktop.onProjects((open) => {
  if (open) queueCliProject(open);
  return refreshList();
});
window.addEventListener('focus', refreshList);
