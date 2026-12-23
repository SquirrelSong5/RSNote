import { esc, ic, modal } from './dom.js';
import { appVersion } from './preferences.js';
import { star } from './repository.js';

export async function aboutDialog(game?: string) {
  const version = await appVersion;
  modal(
    '关于 RSNote',
    `
    <section class="about-note">
      <div class="about-brand">
        <img src="rsnote.svg" width="68" height="68" alt="" />
        <div><h2>RSNote</h2><span>软件版本 ${esc(version || '未知')}</span></div>
      </div>
      <p>为 Minecraft Java 版创作红石音乐。用钢琴卷帘写音，多轨编排、试听并导出红石结构。</p>
      <div class="about-game">${ic('note')}当前工程的游戏版本<b>${game ? 'Java ' + esc(game) : '未设置'}</b></div>
      <div class="about-project">
        <span>github.com/SquirrelSong5/RSNote</span>
        <button type="button" class="white" data-repository data-tip="用默认浏览器打开项目页，在 GitHub 上点击 Star">${star}去 GitHub 加 Star</button>
        <button type="button" class="white" data-a="feedback">${ic('flag')}反馈问题</button>
      </div>
    </section>`,
  );
}

type Entry = [label: string, ...keys: string[]];

const mouse =
  '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="5" y="2" width="14" height="20" rx="7"/><path d="M12 6v4"/></svg>';

function section(icon: string, title: string, entries: Entry[]) {
  return `<section><h3>${ic(icon)}${title}</h3><dl>${entries
    .map(([label, ...keys]) => {
      const caps = keys.map((key) =>
        key.startsWith('@') ? `<span>${mouse}${key.slice(1)}</span>` : `<kbd>${key}</kbd>`,
      );
      return `<div><dt>${label}</dt><dd>${caps.join(' + ')}</dd></div>`;
    })
    .join('')}</dl></section>`;
}

export function shortcutsDialog() {
  modal('快捷键', shortcutContent(section));
}
export function shortcutList() {
  const groups: { title: string; entries: Entry[] }[] = [];
  shortcutContent((_icon, title, entries) => {
    groups.push({ title, entries });
    return '';
  });
  return groups;
}
function shortcutContent(section: (icon: string, title: string, entries: Entry[]) => string) {
  const mod = document.documentElement.dataset.platform === 'darwin' ? '⌘' : 'Ctrl';
  return `<div class="operation-help">
    ${section('file', '工程', [
      ['新建工程', mod, 'N'],
      ['打开工程', mod, 'O'],
      ['保存工程', mod, 'S'],
      ['另存为', mod, 'Shift', 'S'],
      ['撤销', mod, 'Z'],
      ['重做', mod, 'Shift', 'Z'],
    ])}
    ${section('wave', '播放与时间轴', [
      ['播放 / 暂停', '空格'],
      ['切换循环', 'L'],
      ['在播放头添加标记', 'M'],
      ['播放头前进一刻（未选音）', '右方向键'],
      ['播放头后退一刻（未选音）', '左方向键'],
      ['跳到曲首', 'Home'],
      ['跳到曲尾', 'End'],
    ])}
    ${section('zoom', '浏览与选择', [
      ['左右平移', 'Shift', '@滚轮'],
      ['左右缩放，以鼠标位置为准', mod, '@滚轮'],
      ['上下缩放', 'Alt', '@滚轮'],
      ['临时框选音符或片段', 'Ctrl', '@左键拖动'],
      ['全选当前轨音符或展开轨片段', mod, 'A'],
      ['取消选择并返回画笔', 'Esc'],
    ])}
    ${section('pen', '写音', [
      ['切换画笔', 'P'],
      ['切换框选', 'V'],
      ['选择长音怎么响', 'Alt', '@右键点音符'],
      ['选择所选音符的长音怎么响', 'D'],
    ])}
    ${section('cut', '片段编排', [
      ['单独移动一个片段', 'Shift', '@拖动片段主体'],
      ['复制片段', 'Alt', '@拖动片段'],
      ['在播放头拆分所选片段', 'S'],
      ['波纹删除同轨连续片段', 'Shift', 'Delete'],
    ])}
    ${section('copy', '音符与片段', [
      ['复制到工程内剪贴板', mod, 'C'],
      ['剪切', mod, 'X'],
      ['粘贴到播放头', mod, 'V'],
      ['向后复制', mod, 'D'],
      ['删除所选', 'Delete'],
      ['切回写音', 'Enter'],
    ])}
  </div>`;
}
