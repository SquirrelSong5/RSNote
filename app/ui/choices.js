import { btn, esc, ic, setPressed } from './dom.js';

export function optionTags(items, selected = undefined) {
  return items
    .map(
      ([value, label]) =>
        `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`,
    )
    .join('');
}

export function setChoice(buttons, active) {
  for (const button of buttons) setPressed(button, button === active, false);
}

// Render only for groups whose owner commits the choice after an async action.
export function choiceButtons(items, selected, attribute = 'data-choice') {
  return items
    .map(([id, title, detail, icon]) =>
      btn(
        { [attribute]: id },
        `<span>${icon ? ic(icon, 18) : ''}${esc(title)}</span>` +
          (detail ? `<small>${esc(detail)}</small>` : ''),
        '',
        '',
        false,
        id === selected,
      ),
    )
    .join('');
}

// Ordinary buttons keep Tab, Enter and Space behaviour without a custom listbox.
export function choices(root, items, selected, onChange, attribute = 'data-choice') {
  root.innerHTML = choiceButtons(items, selected, attribute);
  root.onclick = (e) => {
    const item = e.target.closest('button');
    if (item?.parentElement !== root || item.disabled || !item.hasAttribute(attribute)) return;
    setChoice(root.children, item);
    onChange(item.getAttribute(attribute));
  };
}
