import { modal, $, ic } from './dom.js';
import { choices } from './choices.js';
import { skillTargets } from '../domain/skill-targets.ts';
import { skillIcons } from './skill-icons.ts';
import { codeBlock } from './code-block.ts';

const example = `rsnote doctor
rsnote new --game 26.1.2 --template sample --out demo.rsn
rsnote play demo.rsn`;

export function assistantDialog() {
  modal(
    '命令行与 Skill',
    `<div class="intro btn-row">
      <div class="segmented" id="skill-name" role="group" aria-label="安装内容">
        <label><input type="radio" name="skill" value="rsnote" checked>基础 Skill</label>
        <label><input type="radio" name="skill" value="rsnote-transcribe">创作助手</label>
      </div>
      <span>基础 Skill 用于编曲、试听和导出，创作助手用于听写校对与改编。安装后请重新打开助手。</span>
    </div>
    <div id="skill-target" class="choices" role="group" aria-label="选择助手"></div>
    <p class="skill-path" role="status"></p>
    <div class="choice-caption">CLI 已随客户端安装，在新终端试用</div>
    <p class="skill-note">仅写入所选目录，保留已有同名内容。共享目录只需安装一次。</p>`,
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
  status.nextElementSibling.after(codeBlock(example, '复制示例命令'));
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
  function markInstalled(root: string, installed: boolean) {
    buttons.forEach((item, i) => {
      if (entries[i][1].root === root) item.classList.toggle('skill-installed', installed);
    });
  }
  // Check each distinct path once. Late responses must not overwrite a user action.
  let visited = new Set<string>();
  function checkTargets() {
    const current = (visited = new Set<string>());
    buttons.forEach((item) => item.classList.remove('skill-installed'));
    refresh('status');
    const pending = new Set([skillTargets[selected].root]);
    for (const [id, target] of entries) {
      if (pending.has(target.root)) continue;
      pending.add(target.root);
      window.desktop
        .skill(id, 'status', skill())
        .then((result) => {
          if (current === visited && !visited.has(target.root))
            markInstalled(target.root, result.status === 'installed');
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
    status.textContent = action === 'install' ? '正在安装…' : '正在检查安装位置…';
    button.textContent = '安装 Skill';
    try {
      const result = await window.desktop.skill(selected, action, skill());
      if (token !== request) return;
      const prefix = { installed: '已安装', missing: '将安装到', conflict: '已有不同内容，已保留' };
      status.textContent = prefix[result.status] + '　' + result.path;
      button.disabled = result.status !== 'missing';
      button.textContent = { installed: '已安装', missing: '安装 Skill', conflict: '同名冲突' }[
        result.status
      ];
      markInstalled(skillTargets[selected].root, result.status === 'installed');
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
