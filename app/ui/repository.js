import { $, ic, tip } from './dom.js';
let saved = false;
const key = 'repository.invite';
export const star =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.7"><path d="M12 2.5l3 6.2 6.9 1-5 4.9 1.2 6.9-6.1-3.3-6.1 3.3 1.2-6.9-5-4.9 6.9-1z"/></svg>';
export const repositoryButton =
  '<button type="button" data-repository data-tip="用默认浏览器打开 GitHub 仓库，在页面上点击 Star">' +
  star +
  'GitHub</button>';
function dismiss(until) {
  localStorage.setItem(key, String(until));
  $('#invite')?.remove();
}
document.addEventListener('click', async (e) => {
  if (!e.target.closest('[data-repository]')) return;
  try {
    await window.desktop.repository();
    dismiss('never');
  } catch {
    tip('无法打开浏览器，请访问 github.com/SquirrelSong5/RSNote');
  }
});
export function savedProject() {
  saved = true;
}
export function invite() {
  const last = localStorage.getItem(key);
  if (!saved || last === 'never' || Number(last) > Date.now() || $('#invite')) return;
  saved = false;
  const box = document.createElement('aside');
  box.id = 'invite';
  box.setAttribute('aria-label', '支持 RSNote');
  box.innerHTML =
    '<button class="later" aria-label="关闭提醒">' +
    ic('close', 15) +
    '</button><b>喜欢用 RSNote 写歌吗？</b><p>欢迎到 GitHub 给项目一颗 Star，让更多创作者发现它。</p><div>' +
    repositoryButton +
    '<button class="never">不再提醒</button></div>';
  box.querySelector('.later').onclick = () => dismiss(Date.now() + 30 * 86400000);
  box.querySelector('.never').onclick = () => dismiss('never');
  $('#home').append(box);
}
