import { modal, $, esc } from './dom.js';
import { choices } from './choices.js';

export function assistantDialog() {
  modal(
    '命令行与 Skill',
    `
    <p class="intro">让助手用 rsnote 读谱、编曲、试听和导出。选择安装位置，重新打开助手后生效。</p>
    <div id="skill-target" class="choices" role="group" aria-label="选择助手"></div>
    <p class="skill-path" role="status">正在检查安装位置…</p>
    <div class="choice-caption">在新终端试用</div>
    <pre class="cli-example">rsnote doctor
rsnote new --game 26.1.2 --template sample --out demo.rsn
rsnote play demo.rsn</pre>
    <p>所有助手共用同一份 SKILL.md，仅安装到所选目录。已有同名文件时保留原内容。</p>`,
    async () => {
      await refresh('install');
      return false;
    },
    '安装 Skill',
  );
  const root = $('#skill-target'),
    status = $('.skill-path'),
    button = $('dialog button[type=submit]');
  $('dialog .dfoot [data-a="dismiss"]').textContent = '关闭';
  const names = { agents: '通用', claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor' };
  const results = {};
  let selected = 'agents';
  function draw() {
    choices(
      root,
      Object.entries(names).map(([key, name]) => [
        key,
        name,
        results[key]?.status === 'installed' ? '已安装' : '.' + key + '/skills',
      ]),
      selected,
      (id) => {
        selected = id;
        refresh('status');
      },
    );
  }
  async function refresh(action) {
    button.disabled = true;
    root.inert = true;
    try {
      const result = await window.desktop.skill(selected, action);
      results[selected] = result;
      status.innerHTML =
        { installed: '已安装', missing: '将安装到', conflict: '已有不同内容，已保留' }[
          result.status
        ] +
        '　' +
        esc(result.path);
      button.disabled = result.status !== 'missing';
      button.textContent = { installed: '已安装', missing: '安装 Skill', conflict: '同名冲突' }[
        result.status
      ];
      if (action === 'install') draw();
    } catch (err) {
      status.textContent = err.message;
    } finally {
      root.inert = false;
    }
  }
  button.disabled = true;
  Promise.all(
    Object.keys(names).map(async (id) => {
      results[id] = await window.desktop.skill(id, 'status');
    }),
  )
    .then(() => {
      draw();
      refresh('status');
    })
    .catch((e) => (status.textContent = e.message));
}
