import { $, btn, dlg, esc, ic, modal } from './dom.js';
import { skillTargets } from '../domain/skill-targets.ts';
import { skillIcons } from './skill-icons.ts';
import { skillPrompt } from './skill-prompt.ts';
import { skillResult } from './assistant.ts';
import { state } from './session.js';

const skill = 'rsnote-transcribe';

// Shown once a recording-only project is open: RSNote cannot transcribe by itself,
// so it hands over a request the person can paste into their AI assistant.
export function transcribeCard() {
  const p = state.p;
  if (!p || dlg.open) return;
  const entries = Object.entries(skillTargets);
  modal(
    '让 AI 扒谱',
    `<section id="transcribe-card">
      <p>还没有乐谱。RSNote 不能直接听写录音，可以请 AI 助手帮你扒谱。</p>
      <div class="skill-caption">提示词示例</div>
      <p class="transcribe-lead">比如，你可以这样跟 AI 说：</p>
      <div id="transcribe-prompt"></div>
      <div class="transcribe-target">
        <label for="transcribe-target">你的 AI 助手</label>
        <span id="transcribe-icon" aria-hidden="true"></span>
        <select id="transcribe-target">${entries
          .map(([id, target]) => `<option value="${esc(id)}">${esc(target.name)}</option>`)
          .join('')}</select>
        <span id="transcribe-status" role="status"></span>
      </div>
      <div class="transcribe-score">
        <span>手上有 MIDI 或 NBS？</span>${btn('import', ic('file', 15) + '选一个乐谱文件', '', 'light')}
      </div>
    </section>`,
    async () => {
      await refresh('install');
      return false;
    },
    '安装扒谱指引',
  );
  $('dialog .dfoot [data-a="dismiss"]').textContent = '稍后再说';
  $('#transcribe-prompt').replaceChildren(skillPrompt(true, p.name));
  const select = $('#transcribe-target') as HTMLSelectElement;
  const icon = $('#transcribe-icon') as HTMLElement;
  const status = $('#transcribe-status') as HTMLElement;
  const button = $('dialog button[type=submit]') as HTMLButtonElement;
  const form = button.form;
  let request = 0,
    touched = false;
  async function refresh(action: 'install' | 'status') {
    const token = ++request;
    const target = skillTargets[select.value];
    icon.innerHTML = target.icon ? skillIcons[target.icon] : ic('open', 18);
    button.disabled = true;
    select.disabled = action === 'install';
    status.textContent = action === 'install' ? '正在安装…' : '正在检查…';
    try {
      const result = await window.desktop.skill(select.value, action, skill);
      if (token !== request || !form.isConnected) return;
      const shown = skillResult(result.status, action, '扒谱指引');
      status.textContent = shown.status;
      status.title = result.path;
      button.textContent = shown.button;
      button.disabled = shown.done;
    } catch (err) {
      if (token === request) status.textContent = err.message;
    } finally {
      if (token === request) select.disabled = false;
    }
  }
  select.onchange = () => {
    touched = true;
    void refresh('status');
  };
  void refresh('status');
  // Prefer an assistant that already has the guide, unless the person already chose one.
  const roots = new Set<string>();
  for (const [id, target] of entries) {
    if (id === 'agents' || roots.has(target.root)) continue;
    roots.add(target.root);
    window.desktop
      .skill(id, 'status', skill)
      .then((result) => {
        if (touched || !form.isConnected || result.status !== 'installed') return;
        if (select.value !== 'agents') return;
        select.value = id;
        void refresh('status');
      })
      .catch(() => {}); // Choosing that assistant shows its error.
  }
}
