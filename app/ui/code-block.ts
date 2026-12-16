import { ic, tool } from './dom.js';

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
  let request = 0;
  function reset() {
    button.classList.remove('copied');
    button.innerHTML = ic('copy', 15);
    feedback.textContent = '';
  }
  button.onclick = async () => {
    const current = ++request;
    window.clearTimeout(timer);
    feedback.textContent = '';
    try {
      await navigator.clipboard.writeText(text);
      if (current !== request || !block.isConnected) return;
      manual.replaceWith(pre);
      button.innerHTML = ic('check', 15);
      button.classList.add('copied');
      feedback.textContent = '复制成功';
      timer = window.setTimeout(reset, 1600);
    } catch {
      if (current !== request || !block.isConnected) return;
      reset();
      // A rendered pre selection omits a final newline in Chromium.
      pre.replaceWith(manual);
      manual.focus();
      manual.select();
      feedback.textContent = '复制失败，请手动复制';
    }
  };
  return block;
}
