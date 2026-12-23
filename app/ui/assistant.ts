import { modal, $, ic } from './dom.js';
import { choices } from './choices.js';
import { skillTargets } from '../domain/skill-targets.ts';
import { skillIcons } from './skill-icons.ts';
import { codeBlock } from './code-block.ts';
import { skillPrompt } from './skill-prompt.ts';

const example = `rsnote doctor
rsnote new --game 26.1.2 --template sample --out demo.rsn
rsnote play demo.rsn`;

type SkillStatus = 'installed' | 'missing' | 'outdated' | 'conflict';
// One wording for the full panel and the transcription card.
export function skillResult(status: SkillStatus, action: 'install' | 'status') {
  return {
    status: {
      installed: action === 'install' ? '已装好，重新打开 AI 助手后生效' : '已是最新',
      missing: '还没装',
      outdated: '这里的版本比软件里的旧，可以更新',
      conflict: '这里有另一个版本，没有覆盖。要更新请先备份再移走',
    }[status],
    button: { installed: '已安装', missing: '安装', outdated: '更新', conflict: '已保留本地版' }[status],
    done: status === 'installed' || status === 'conflict',
  };
}

export function assistantDialog() {
  modal(
    '让 AI 帮忙',
    `<div class="intro btn-row">
      <div class="segmented" id="skill-name" role="group" aria-label="安装内容">
        <label><input type="radio" name="skill" value="rsnote" checked>基础编曲</label>
        <label><input type="radio" name="skill" value="rsnote-transcribe">扒谱与改编</label>
      </div>
      <span id="skill-purpose"></span>
    </div>
    <div id="skill-target" class="choices" role="group" aria-label="选择助手"></div>
    <button type="button" class="skill-more">更多</button>
    <p class="skill-path" role="status"></p>
    <div class="skill-caption">可以这样对 AI 说</div>
    <div id="skill-example"></div>
    <details class="skill-terminal"><summary>${ic('down', 14)}在终端里试用命令行</summary></details>`,
    async () => {
      await refresh('install');
      return false;
    },
    '安装',
  );
  const root = $('#skill-target') as HTMLElement;
  const picker = $('#skill-name') as HTMLElement;
  const skill = () => picker.querySelector<HTMLInputElement>('input:checked').value;
  const status = $('.skill-path') as HTMLElement;
  const button = $('dialog button[type=submit]') as HTMLButtonElement;
  $('dialog .dfoot [data-a="dismiss"]').textContent = '关闭';
  $('.skill-terminal').append(codeBlock(example, '复制示例命令'));
  let selected = 'agents';
  const entries = Object.entries(skillTargets);
  choices(
    root,
    entries.map(([id, target]) => [
      id,
      target.name,
    ]),
    selected,
    (id: string) => {
      selected = id;
      refresh('status');
    },
  );
  const buttons = Array.from(root.querySelectorAll('button'));
  buttons.forEach((item, i) => {
    const { icon, root: folder } = entries[i][1];
    item.title = '装到 ' + folder + '/skills';
    item.hidden = entries[i][0] !== 'agents';
    const mark = document.createElement('span');
    mark.setAttribute('aria-hidden', 'true');
    mark.innerHTML = icon ? skillIcons[icon] : ic('open', 20);
    item.prepend(mark);
  });
  const more = $('.skill-more') as HTMLButtonElement;
  more.onclick = () => {
    buttons.forEach((item) => (item.hidden = false));
    more.hidden = true;
    root.querySelector<HTMLElement>('[aria-pressed=true]').focus();
  };
  // Show the assistants already on this computer. The rest wait behind 更多.
  function reveal(folder: string, found: boolean) {
    if (!found || folder === '.agents') return;
    buttons.forEach((item, i) => {
      if (entries[i][1].root === folder) item.hidden = false;
    });
  }
  // Older untouched copies get their own mark so they can be spotted without selecting each target.
  function markInstalled(root: string, status: string) {
    buttons.forEach((item, i) => {
      if (entries[i][1].root !== root) return;
      item.classList.toggle('skill-installed', status === 'installed');
      item.classList.toggle('skill-outdated', status === 'outdated');
    });
  }
  // Check each distinct path once. Late responses must not overwrite a user action.
  let visited = new Set<string>();
  function checkTargets() {
    const transcribe = skill() === 'rsnote-transcribe';
    $('#skill-purpose').textContent = transcribe
      ? '听录音扒出旋律，或对照原曲校对 MIDI、NBS 乐谱。'
      : '在现有工程里写曲、改配器、试听和导出。';
    $('#skill-example').replaceChildren(skillPrompt(transcribe));
    const current = (visited = new Set<string>());
    buttons.forEach((item) => item.classList.remove('skill-installed', 'skill-outdated'));
    refresh('status');
    const pending = new Set([skillTargets[selected].root]);
    for (const [id, target] of entries) {
      if (pending.has(target.root)) continue;
      pending.add(target.root);
      window.desktop
        .skill(id, 'status', skill())
        .then((result) => {
          reveal(target.root, result.found);
          if (current === visited && !visited.has(target.root))
            markInstalled(target.root, result.status);
        })
        .catch(() => {}); // Selecting this target surfaces its error.
    }
  }
  let request = 0;
  async function refresh(action: 'install' | 'status') {
    const token = ++request;
    visited.add(skillTargets[selected].root);
    button.disabled = true;
    picker.inert = root.inert = action === 'install';
    status.textContent = action === 'install' ? '正在安装…' : '正在检查…';
    status.title = '';
    button.textContent = '安装';
    try {
      const result = await window.desktop.skill(selected, action, skill());
      if (token !== request) return;
      const shown = skillResult(result.status, action);
      // The folder is for people who look for it; everyone else only needs the result.
      status.textContent = shown.status;
      status.title = result.path;
      button.disabled = shown.done;
      button.textContent = shown.button;
      markInstalled(skillTargets[selected].root, result.status);
    } catch (err) {
      if (token === request) status.textContent = err.message;
    } finally {
      if (token === request) picker.inert = root.inert = false;
    }
  }
  picker.onchange = checkTargets;
  picker.onkeydown = (event) => {
    if (event.key === 'Enter') event.preventDefault();
  };
  checkTargets();
}
