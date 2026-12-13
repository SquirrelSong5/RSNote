// Static markup only. Populate changing titles and summaries with textContent.
export function disclosure(
  id: string,
  title: string,
  content: string,
  summaryId = id + '-summary',
) {
  return `<div class="disclosure" id="${id}">
    <button type="button" class="disclosure-toggle" aria-expanded="false" aria-controls="${id}-panel">
      <span class="disclosure-label"><strong>${title}</strong><span id="${summaryId}"></span></span>
      <span class="disclosure-action">展开</span>
    </button>
    <div id="${id}-panel" hidden>${content}</div>
  </div>`;
}

export function setExpanded(group: Element, expanded: boolean) {
  const toggle = group.querySelector<HTMLButtonElement>('.disclosure-toggle');
  const panel = toggle.nextElementSibling as HTMLElement;
  if (!expanded && panel.contains(document.activeElement)) toggle.focus();
  toggle.setAttribute('aria-expanded', String(expanded));
  toggle.querySelector('.disclosure-action').textContent = expanded ? '收起' : '展开';
  panel.hidden = !expanded;
}

export function bindDisclosures(root: Element) {
  for (const toggle of root.querySelectorAll<HTMLButtonElement>('.disclosure-toggle')) {
    toggle.onclick = () =>
      setExpanded(toggle.parentElement, toggle.getAttribute('aria-expanded') !== 'true');
  }
}
