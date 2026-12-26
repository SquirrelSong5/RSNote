import { ic, icons } from './icons.ts';
import { clamp, clock } from '../domain/score.js';
const $ = (s) => document.querySelector(s),
  $$ = (s) => Array.from(document.querySelectorAll(s)),
  esc = (v) =>
    String(v)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
const on = (v) => (v ? 'on' : '');
// Strings dispatch through actions.js. Dialog controls use local attributes instead.
function btn(
  action,
  html,
  title = '',
  cls = '',
  off = false,
  pressed = undefined,
  name = undefined,
) {
  const attrs = typeof action === 'string' ? { 'data-a': action } : action;
  const attributes = Object.entries(attrs)
    .map(([name, value]) => `${name}="${esc(value)}"`)
    .join(' ');
  // Visible choices such as 播放来源 have a short name and a separate, longer hint.
  const label = name ?? (pressed === undefined || /\b(icon-btn|ms)\b/.test(cls) ? title : '');
  return `<button type="button" ${attributes} class="${esc(cls)}"${
    title ? ` data-tip="${esc(title)}"` : ''
  }${label ? ` aria-label="${esc(label)}"` : ''}${
    pressed === undefined ? '' : ` aria-pressed="${!!pressed}"`
  }${off ? ' disabled' : ''}>${html}</button>`;
}
// Times in lists read 0:12. Hovering shows the exact redstone tick.
export function listTime(t) {
  return `<time title="${t} 刻">${clock(t)}</time>`;
}

export function tool(action, text, options = {}) {
  const { icon, size = 15, hint = '', disabled, pressed, expanded, name, cls = '' } = options;
  const attrs = typeof action === 'string' ? { 'data-a': action } : action;
  return btn(
    expanded === undefined ? attrs : { ...attrs, 'aria-expanded': expanded },
    (icon ? ic(icon, size) : '') + esc(text),
    hint,
    [text ? 'tool-btn' : 'icon-btn', cls, on(pressed)].filter(Boolean).join(' '),
    disabled,
    pressed,
    name ?? (text ? '' : hint),
  );
}
export function setPressed(button, value, reflectClass = true) {
  if (reflectClass) button.classList.toggle('on', !!value);
  button.setAttribute('aria-pressed', String(!!value));
}
let timer;
const toast = $('#toast');
// A modal dialog covers everything outside it, so the toast moves in and opens as a popover.
function showToast() {
  if (toast.matches(':popover-open')) toast.hidePopover();
  (Array.from(document.querySelectorAll('dialog[open]')).at(-1) ?? document.body).append(toast);
  toast.hidden = false;
  toast.showPopover();
}
function tip(t) {
  toast.textContent = t;
  showToast();
  clearTimeout(timer);
  timer = setTimeout(hideTip, 3100);
}
export function hideTip() {
  toast.hidden = true;
  if (toast.matches(':popover-open')) toast.hidePopover();
}
/** Our own question in place of the system one. Resolves true only for the main button. */
export function ask(text, ok = '确定', cancel = '取消') {
  const box = document.createElement('dialog');
  box.className = 'ask';
  box.setAttribute('aria-label', text);
  box.innerHTML =
    '<form method="dialog"><p>' + esc(text) + '</p><div class="btn-row">' +
    (cancel ? '<button value="">' + esc(cancel) + '</button>' : '') +
    '<button class="white" value="ok">' + esc(ok) + '</button></div></form>';
  // Shortcuts behind it must not hear the answer.
  box.addEventListener('keydown', (e) => e.stopPropagation());
  return new Promise((resolve) => {
    box.addEventListener('close', (e) => {
      e.stopPropagation();
      box.remove();
      resolve(box.returnValue === 'ok');
    });
    document.body.append(box);
    hideTip();
    box.showModal();
    box.querySelector('[value=ok]').focus();
  });
}
/** A message that has to be read, such as a failed save. */
export const say = (text) => ask(text, '知道了', '');
/** Errors from libraries are in English. Players see one plain sentence instead. */
export const reason = (error) => (/[\u4e00-\u9fff]/.test(error?.message) ? error.message : '');
const dlg = $('dialog');
const disposers = new Set();
export function onModalClose(dispose) {
  disposers.add(dispose);
}
function clearModal() {
  for (const dispose of disposers) dispose();
  disposers.clear();
  if (dlg.getAttribute('aria-labelledby') === 'dialog-title')
    dlg.removeAttribute('aria-labelledby');
}
dlg?.addEventListener('close', () => {
  // A queued close event can arrive after another form has already opened.
  if (!dlg.open || !dlg.querySelector('#dialog-title')) clearModal();
});
function modal(title, html, submit, ok = '确定') {
  clearModal();
  if (dlg.contains(toast)) document.body.append(toast);
  dlg.setAttribute('aria-labelledby', 'dialog-title');
  dlg.innerHTML =
    '<form><div class="dhead"><b id="dialog-title">' +
    esc(title) +
    '</b>' +
    tool('dismiss', '', { icon: 'close', size: 17, hint: '关闭' }) +
    '</div><div class="dbody">' +
    html +
    '</div><div class="dfoot btn-row">' +
    btn('dismiss', submit ? '取消' : '关闭') +
    (submit ? '<button class="white" type="submit">' + ok + '</button>' : '') +
    '</div></form>';
  dlg.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    if (!submit) return;
    const f = e.target;
    try {
      if ((await submit(f)) !== false && f.isConnected) dlg.close();
    } catch (err) {
      say(reason(err) || '没有完成，请再试一次');
    }
  };
  if (!dlg.open) dlg.showModal();
  if (!toast.hidden) showToast();
  dlg.querySelector('input:not([type=file])')?.focus();
}
function promptText(title, val, fn) {
  modal(title, '<input id="text" required maxlength="50" value="' + esc(val) + '">', () => {
    let v = $('#text').value.trim();
    if (!v) return false;
    fn(v);
  });
  $('#text').select();
}
function pop(x, y, items, trigger = document.activeElement) {
  const d = $('#popup');
  d.innerHTML = items
    .filter((v) => v !== false)
    .map((v) =>
      v ? btn(v[0], esc(v[1]) + (v[2] ? '<kbd>' + esc(v[2]) + '</kbd>' : '') + (v[4] ? ic('check', 15) : ''), '', '', v[3], v[4]) : '<hr>',
    )
    .join('');
  d.hidden = false;
  d.style.left = clamp(x, 5, innerWidth - d.offsetWidth - 6) + 'px';
  d.style.top = clamp(y, 5, innerHeight - d.offsetHeight - 6) + 'px';
  const commands = Array.from(d.querySelectorAll('button:enabled'));
  commands[0]?.focus({ preventScroll: true });
  d.onkeydown = (e) => {
    // Let the focused button handle Enter/Space, without playing or editing the score.
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.preventDefault();
      d.hidden = true;
      trigger?.focus({ preventScroll: true });
      return;
    }
    if (trigger?.closest('#menus') && ['ArrowLeft','ArrowRight'].includes(e.key)) {
      e.preventDefault();
      const menus=Array.from(document.querySelectorAll('#menus button'));
      menus.at((menus.indexOf(trigger)+(e.key==='ArrowLeft'?-1:1))%menus.length)?.click();
      return;
    }
    const i = commands.indexOf(document.activeElement);
    const target = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: -1 }[e.key];
    if (target === undefined) return;
    e.preventDefault();
    commands.at(target % commands.length)?.focus();
  };
}

export { tip, $, dlg, btn, ic, modal, $$, esc, on, pop, icons, promptText };
