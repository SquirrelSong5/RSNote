import { $, esc, ic, modal, tip } from './dom.js';
import { codeBlock } from './code-block.ts';
import { feedbackKinds, type FeedbackKind } from '../domain/feedback.ts';

// 只有玩家点「反馈问题」后才读取这些记录；窗口里的报错先在本机记下，不上传。
let recording = false;
function record(where: string, message: unknown) {
  if (recording || !message) return;
  recording = true;
  window.desktop
    ?.feedback('record', { where, message: String(message) })
    .catch(() => {})
    .finally(() => (recording = false));
}
addEventListener('error', (e) => record('窗口', e.message));
addEventListener('unhandledrejection', (e) =>
  record('窗口', (e.reason as Error)?.message ?? e.reason),
);

export async function feedbackDialog(kind: FeedbackKind = 'broken') {
  const choices = Object.entries(feedbackKinds)
    .map(
      ([id, { label }]) =>
        `<label><input type="radio" name="feedback-kind" value="${id}"${id === kind ? ' checked' : ''}>${esc(label)}</label>`,
    )
    .join('');
  modal(
    '反馈问题',
    `<section class="feedback-note">
      <div class="segmented" id="feedback-kind" role="radiogroup" aria-label="遇到了什么">${choices}</div>
      <label class="feedback-log" hidden><input type="checkbox" id="feedback-log"><span></span></label>
      <p>只附上版本、系统和芯片，不含工程、音频和文件路径。GitHub 上的反馈所有人可见。</p>
      <details class="feedback-preview"><summary>${ic('down', 14)}看看会发出什么</summary><div></div></details>
    </section>`,
    async (form: HTMLFormElement) => {
      try {
        await window.desktop.feedback('open', current(form));
      } catch {
        tip('无法打开浏览器，请复制反馈内容发给作者');
        return false;
      }
    },
    '在 GitHub 提交',
  );
  const form = $('dialog form') as HTMLFormElement;
  const log = $('#feedback-log') as HTMLInputElement;
  const caption = log.nextElementSibling as HTMLElement;
  const preview = $('.feedback-preview div') as HTMLElement;
  let request = 0;
  async function refresh() {
    const ask = ++request;
    const report = await window.desktop.feedback('report', current(form));
    if (ask !== request || !preview.isConnected) return;
    // 没有出错记录就没有这个开关。
    log.parentElement.hidden = !report.errors;
    caption.textContent = `附上最近 ${report.errors} 条出错记录`;
    preview.replaceChildren(codeBlock(report.text, '复制反馈内容'));
  }
  form.addEventListener('change', () => void refresh());
  await refresh();
  ($('#feedback-kind input:checked') as HTMLElement)?.focus();
}
function current(form: HTMLFormElement) {
  const data = new FormData(form);
  return {
    kind: data.get('feedback-kind') as FeedbackKind,
    log: (form.querySelector('#feedback-log') as HTMLInputElement).checked,
  };
}
