import { modal, $, ic } from './dom.js';
import { choices } from './choices.js';
import { skillTargets } from '../domain/skill-targets.ts';
import { skillIcons } from './skill-icons.ts';
import { codeBlock } from './code-block.ts';
import { skillPrompt } from './skill-prompt.ts';

const example = `rsnote doctor
rsnote new --game 26.1.2 --template sample --out demo.rsn
rsnote play demo.rsn`;

export function assistantDialog() {
  modal(
    '命令行与 Skill',
    `<p class="skill-intro">CLI 已随软件安装。两项 Skill 可单独安装，需要两项时分别安装即可。</p>
    <div class="intro btn-row">
      <div class="segmented" id="skill-name" role="group" aria-label="安装内容">
        <label><input type="radio" name="skill" value="rsnote" checked>基础编曲</label>
        <label><input type="radio" name="skill" value="rsnote-transcribe">扒谱与改编</label>
      </div>
      <span id="skill-purpose"></span>
    </div>
    <div id="skill-target" class="choices" role="group" aria-label="选择助手"></div>
    <p class="skill-path" role="status"></p>
    <div class="skill-caption">提示词示例</div>
    <div id="skill-example"></div>
    <details class="skill-terminal"><summary>${ic('down', 14)}在终端试用 CLI</summary></details>`,
    async () => {
      await refresh('install');
      return false;
    },
    '安装 Skill',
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
      target.root === '.agents' ? '共享 · .agents/skills' : target.root + '/skills',
    ]),
    selected,
    (id: string) => {
      selected = id;
      refresh('status');
    },
  );
  const buttons = Array.from(root.querySelectorAll('button'));
  buttons.forEach((item, i) => {
    const { icon } = entries[i][1];
    const mark = document.createElement('span');
    mark.setAttribute('aria-hidden', 'true');
    mark.innerHTML = icon ? skillIcons[icon] : ic('open', 20);
    item.prepend(mark);
  });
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
      ? '根据录音听写旋律，或对照原曲校对 MIDI、NBS 乐谱。'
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
    status.textContent = action === 'install' ? '正在写入…' : '正在检查安装位置…';
    button.textContent = '安装 Skill';
    try {
      const result = await window.desktop.skill(selected, action, skill());
      if (token !== request) return;
      const prefix = {
        installed: action === 'install' ? '已是最新 · 重新打开 AI 助手后生效' : '已是最新',
        missing: '将安装到',
        outdated: '这里的 Skill 比软件内置旧，可一键更新',
        conflict: '这里的 Skill 与内置不同，可能改过，已保留。需要更新时请先备份再移走',
      };
      status.textContent = prefix[result.status] + '　' + result.path;
      button.disabled = result.status === 'installed' || result.status === 'conflict';
      button.textContent = { installed: '已安装', missing: '安装 Skill', outdated: '更新 Skill', conflict: '已保留本地版' }[
        result.status
      ];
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
