import { $, dlg, btn, esc, ic, modal, tip } from './dom.js';
import { state } from './session.js';
import { recover } from './projects.js';
import { guideRecent } from './onboarding.ts';

let rows = [],
  epoch = 0;
const date = (ms) => new Date(ms).toLocaleDateString();
const label = (r) => r.name + (r.draft && r.path ? ' · 草稿' : '');
export async function refreshList() {
  if (state.p) return;
  const token = ++epoch;
  const data = await window.desktop.recent();
  if (token !== epoch || state.p) return;
  rows = data;
  guideRecent(rows.length > 0);
  $('#recent').innerHTML = rows.length
    ? rows
        .slice(0, 6)
        .map((r) =>
          btn(
            'recent:' + r.id,
            ic('clock') + '<span>' + esc(label(r)) + '</span><small>' + date(r.date) + '</small>',
            r.path || '本机草稿',
          ),
        )
        .join('')
    : '<p class="muted">在这里继续上次的创作</p>';
  if (dlg.open && $('#project-search')) filter();
}
function filter() {
  const q = $('#project-search').value.trim().toLowerCase();
  const found = rows.filter((r) => (r.name + ' ' + (r.path || '')).toLowerCase().includes(q));
  $('#project-total').textContent = found.length + ' 个工程';
  $('#project-list').innerHTML =
    found
      .map(
        (r) => `<div class="project-line">
 <button type="button" data-open="${r.id}" data-tip="${esc(r.path || '本机草稿')}">
 ${ic(r.draft ? 'pen' : 'file', 18)}<span><b>${esc(label(r))}</b><small>${esc(r.path || '本机草稿 · 尚未保存为文件')}</small></span>
 <time>${date(r.date)}</time></button>
 ${r.path ? `<button type="button" data-show="${r.id}" data-tip="在文件夹中显示" aria-label="在文件夹中显示">${ic('open')}</button>` : ''}
 ${!r.draft ? `<button type="button" data-remove="${r.id}" data-tip="从列表移除，保留文件和草稿" aria-label="从列表移除">${ic('close', 14)}</button>` : ''}</div>`,
      )
      .join('') || '<p>没有匹配的工程</p>';
}
$('#all-projects').onclick = () => {
  modal(
    '全部工程',
    '<div class="project-search"><input type="search" aria-label="搜索工程" id="project-search" placeholder="搜索工程名或文件路径"><small id="project-total"></small></div><div id="project-list"></div>',
  );
  $('#project-search').oninput = filter;
  $('#project-list').onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const { open, show, remove } = b.dataset;
    try {
      if (open) {
        dlg.close();
        await recover(open);
      }
      if (show) await window.desktop.reveal(show);
      if (remove && confirm('从列表中移除这条文件记录？磁盘上的文件和本机草稿都会保留。')) {
        await window.desktop.forget(remove);
        await refreshList();
      }
    } catch (err) {
      alert(err.message);
    }
  };
  filter();
};
window.desktop.onProjects(refreshList);
window.addEventListener('focus', refreshList);
