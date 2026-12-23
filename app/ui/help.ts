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
        <button type="button" class="white" data-a="feedback" data-tip="说说遇到的问题，内容会先给你看">${ic('flag')}反馈问题</button>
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
  modal('操作与快捷键', shortcutContent(section));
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
    ${section('file', '工程与历史记录', [
      ['新建工程', mod, 'N'],
      ['打开工程', mod, 'O'],
      ['保存工程', mod, 'S'],
      ['另存为', mod, 'Shift', 'S'],
      ['撤销', mod, 'Z'],
      ['重做', mod, 'Shift', 'Z'],
      ['重做', mod, 'Y'],
    ])}
    ${section('wave', '播放与时间轴', [
      ['播放 / 暂停', '空格'],
      ['切换循环', 'L'],
      ['在播放头添加标记', 'M'],
      ['选取时间段', '@拖动时间尺'],
      ['添加标记或整曲变速与移调', '@右键时间尺'],
      ['更换原曲或分离声部', '@右键原曲轨头或波形'],
      ['检查整个工程并定位问题', '@声音菜单的音乐体检'],
      ['播放头前进一刻（未选音）', '右方向键'],
      ['播放头后退一刻（未选音）', '左方向键'],
      ['跳到曲首', 'Home'],
      ['跳到曲尾', 'End'],
      ['切换循环', mod, 'L'],
    ])}
    ${section('zoom', '浏览与选择', [
      ['上下浏览音高或轨道', '@滚轮'],
      ['左右平移', 'Shift', '@滚轮'],
      ['左右平移', '@横向滚轮'],
      ['左右缩放，以鼠标位置为准', mod, '@滚轮'],
      ['上下缩放', 'Alt', '@滚轮'],
      ['向任意方向平移', '@按住中键拖动'],
      ['移动到曲子的另一处', '@拖动顶部全曲条的窗口'],
      ['改变窗口内显示的长度', '@拖动窗口左右两边'],
      ['临时框选音符或片段', 'Ctrl', '@左键拖动'],
      ['全选当前轨音符或展开轨片段', mod, 'A'],
      ['取消选择并返回画笔', 'Esc'],
      ['取消选择并返回画笔', mod, 'Shift', 'A'],
    ])}
    ${section('pen', '写音', [
      ['切换画笔', 'P'],
      ['切换框选', 'V'],
      ['切换写入轨', '@点击轨头或音色文字'],
      ['换整轨音色', '@音轨选项、右键轨头或 Shift + F10'],
      ['显示或隐藏音符', '@右键轨头，声音由 M / S 控制'],
      ['叠层查看各轨原色', '@点叠层图标或再点当前轨头'],
      ['专注或恢复', '@视图菜单的专注当前轨'],
      ['在其他轨的音符上叠写', '@点浅灰音符所在的格子'],
      ['连续试听', '@按住左侧琴键上下滑动'],
      ['查看当前合奏', '@在时间尺定位或暂停'],
      ['写入音符，长度沿用上一个音', '@点击网格，按住可接着拖动'],
      ['只用游戏原声时放开写入音高', '@右键轨头，取消「只写原版音域」'],
      ['加宽轨头', '@拖动轨头右边缘，或聚焦后按左右方向键'],
      ['移动音符', '@拖动音符'],
      ['调整时长', '@拖动音符右缘'],
      ['选择长音怎么响', 'Alt', '@右键点音符'],
      ['选择所选音符的长音怎么响', 'D'],
      ['擦除当前轨音符', '@右键点击或拖过，密集时选定后按 Delete'],
      ['调整力度', '@拖动底部力度条，横向划过可连续画'],
      ['一起调整多个音的力度', '@选中后拖动其中一条'],
      ['微调所选音符的力度', '@聚焦力度栏后按上下方向键'],
      ['调整力度栏高度', '@拖动力度栏上边缘'],
    ])}
    ${section('cut', '片段编排', [
      ['平移整轨或多选片段', '@拖动片段主体'],
      ['单独移动一个片段', 'Shift', '@拖动片段主体'],
      ['裁剪或恢复', '@拖动片段边缘'],
      ['复制片段', 'Alt', '@拖动片段'],
      ['在播放头拆分所选片段', 'S'],
      ['在播放头拆分所选片段', mod, 'K'],
      ['进入片段写音', '@双击片段'],
      ['波纹删除同轨连续片段', 'Shift', 'Delete'],
    ])}
    ${section('copy', '音符与片段', [
      ['复制到工程内剪贴板', mod, 'C'],
      ['剪切', mod, 'X'],
      ['粘贴到播放头', mod, 'V'],
      ['向后复制', mod, 'D'],
      ['删除所选', 'Delete'],
      ['删除所选', 'Backspace'],
      ['切回写音', 'Enter'],
    ])}
  </div>`;
}
