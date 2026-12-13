import { tool } from './dom.js';

export function codeBlock(text: string, label = '复制代码') {
  const block = document.createElement('div');
  block.className = 'code-block';
  block.innerHTML = `<pre tabindex="0"></pre>${tool({}, '', { icon: 'copy', hint: label })}<span role="status"></span>`;
  const pre = block.querySelector('pre');
  const button = block.querySelector('button');
  const feedback = block.querySelector('span');
  pre.textContent = text;
  const manual = document.createElement('textarea');
  manual.readOnly = true;
  manual.wrap = 'off';
  manual.rows = text.split('\n').length;
  manual.value = text;
  manual.setAttribute('aria-label', '手动复制');
  let timer: number;
  button.onclick = async () => {
    window.clearTimeout(timer);
    feedback.textContent = '';
    try {
      await navigator.clipboard.writeText(text);
      manual.replaceWith(pre);
      feedback.textContent = '已复制';
      timer = window.setTimeout(() => (feedback.textContent = ''), 2000);
    } catch {
      if (!block.isConnected) return;
      // A rendered pre selection omits a final newline in Chromium.
      pre.replaceWith(manual);
      manual.focus();
      manual.select();
      feedback.textContent = '复制失败，请手动复制';
    }
  };
  return block;
}
