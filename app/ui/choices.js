import { esc, ic } from './dom.js';

// Ordinary buttons keep Tab, Enter and Space behaviour without a custom listbox.
export function choices(root, items, selected, onChange) {
  root.innerHTML = items
    .map(
      ([id, title, detail, icon]) =>
        `<button type="button" data-choice="${esc(id)}" aria-pressed="${id === selected}">
      <span>${icon ? ic(icon, 18) : ''}${esc(title)}</span>
      ${detail ? `<small>${esc(detail)}</small>` : ''}
    </button>`,
    )
    .join('');
  root.onclick = (e) => {
    const item = e.target.closest('[data-choice]');
    if (!item || item.disabled) return;
    for (const button of root.children)
      button.setAttribute('aria-pressed', String(button === item));
    onChange(item.dataset.choice);
  };
}
