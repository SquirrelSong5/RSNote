import { $, modal, ic, tip, dlg } from './dom.js';
import { state } from './session.js';
import { save, draftEnabled, setAutoDraft } from './projects.js';
import { repositoryButton } from './repository.js';
import { applyTheme } from './theme.js';
const api = window.desktop;
let prefs;
const trigger = $('#settings');
function reflect(update) {
  if (!prefs) return;
  prefs.update = update;
  const { current, phase, version, n, total } = update;
  const ready = phase === 'ready';
  const size = n
    ? total
      ? Math.floor((n / total) * 100) + '%'
      : Math.floor(n / 1048576) + ' MB'
    : '';
  trigger.classList.toggle('ready', ready);
  trigger.innerHTML = ic(ready ? 'out' : 'gear') + (ready ? '更新至 ' + version : '设置');
  if (!$('#preferences')) return;
  $('#pref-path').textContent = prefs.directory;
  $('#pref-auto').checked = prefs.auto;
  $('#pref-version').textContent = 'RSNote ' + current;
  const message = {
    idle: '从 GitHub 获取正式版本',
    checking: '正在检查更新…',
    latest: '已是最新版本',
    failed: '更新未完成，请检查网络或稍后重试',
    downloading: '正在下载 ' + version + '  ' + size,
    ready: version + ' 已下载，签名与文件校验通过',
    installing: '正在启动安装程序…',
  };
  $('#pref-status').textContent = message[phase];
  const button = $('#pref-check');
  button.textContent = ready ? '立即更新' : '检查更新';
  button.disabled = ['downloading', 'checking', 'installing'].includes(phase);
  button.classList.toggle('white', ready);
}
async function request(action, value) {
  try {
    prefs = await api.preferences(action, value);
    reflect(prefs.update);
  } catch {
    alert('无法完成操作，请检查目录是否可用后重试。');
  }
}
api.onUpdate(reflect);
export const appVersion = request('get').then(() => prefs?.update.current);
export function settings() {
  modal(
    '设置',
    `<div id="preferences">
 <section><h4>工程文件</h4>
 <div class="pref-line"><strong>默认保存目录</strong><button type="button" id="pref-reset">恢复默认</button></div>
 <div class="pref-line path"><code id="pref-path"></code><button type="button" id="pref-folder" data-tip="打开默认保存目录" aria-label="打开默认保存目录">${ic('open', 19)}</button><button type="button" id="pref-choose">更改目录</button></div>
 <small>用于首次保存、另存为和导出。</small>
 <label class="pref-line"><strong>自动备份未保存的修改（推荐开启）</strong><input type="checkbox" role="switch" id="pref-draft"></label>
 <small>关闭后只在退出或切换工程时备份。备份在「文件 → 历史版本」里。</small></section>
 <section><div class="pref-line"><strong>外观</strong><div class="themes segmented" role="group" aria-label="外观"><button type="button" data-look="dark">深色</button><button type="button" data-look="light">浅色</button></div></div></section>
 <section><h4>软件更新</h4>
 <label class="pref-line"><strong>自动检查并下载</strong><input type="checkbox" role="switch" id="pref-auto" aria-label="自动检查并下载更新"></label>
 <small>仅下载稳定版，安装前会征得你的确认。</small>
 <div class="pref-line version"><div><strong id="pref-version"></strong><small id="pref-status" role="status"></small></div>
 <button id="pref-check" type="button">检查更新</button></div></section>
 <section class="pref-line"><div><strong>项目源码与许可</strong><small>SquirrelSong5 / RSNote　·　欢迎在 GitHub 上点 Star</small></div>${repositoryButton}</section>
 </div>`,
  );
  $('#pref-draft').checked = draftEnabled();
  $('#pref-draft').onchange = (e) => setAutoDraft(e.target.checked);
  const sync = () =>
    document
      .querySelectorAll('[data-look]')
      .forEach((b) =>
        b.setAttribute(
          'aria-pressed',
          String(b.dataset.look === document.documentElement.dataset.theme),
        ),
      );
  for (const button of document.querySelectorAll('[data-look]'))
    button.onclick = () => {
      localStorage.setItem('appearance', button.dataset.look);
      applyTheme(button.dataset.look);
      sync();
    };
  sync();
  $('#pref-auto').onchange = (e) => request('auto', e.target.checked);
  for (const action of ['reset', 'folder', 'choose'])
    $('#pref-' + action).onclick = () => request(action);
  $('#pref-check').onclick = async () => {
    if (prefs?.update.phase !== 'ready') return request('check');
    if (state.trial) return alert('请先结束试改');
    if (
      !confirm(
        '将备份未保存的修改并退出 RSNote。' +
          (api.platform === 'darwin'
            ? '请在系统安装器中确认安装。'
            : '安装版更新完成后将自动重启。') +
          '现在更新吗？',
      )
    )
      return;
    dlg.close();
    await request('install');
  };
  request('get');
}
export async function locateProject() {
  const id = state.p.id;
  if ((await api.locate(id)) || state.p?.id !== id) return;
  modal(
    '保存并定位',
    '<p>当前工程还未保存到文件，或原文件已移动。另存一份工程后，将打开它所在的文件夹。</p>',
    async () => {
      if (await save(true)) {
        if (!(await api.locate(id))) tip('文件无法定位');
      } else return false;
    },
    '保存并定位',
  );
}
