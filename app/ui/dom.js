import { clamp } from '../domain/score.js';
const $ = (s) => document.querySelector(s),
  $$ = (s) => Array.from(document.querySelectorAll(s)),
  esc = (v) =>
    String(v)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
const icons = {
  gear: 'M9.7 3 10 1.8h4l.4 2.6 2.2 1.2 2.5-.9 2.1 3.5-2 1.8v3.4l2 1.9-2.1 3.6-2.5-.9-2.2 1.3-.4 2.8h-4l-.5-2.8L7.4 18l-2.6.9-2-3.6 2-1.9V10l-2-1.8 2-3.5 2.6.9 2.1-1.2Z M15.7 12a3.7 3.7 0 1 1-7.4 0 3.7 3.7 0 1 1 7.4 0',

  plus: 'M12 4v16M4 12h16',
  file: 'M5 3h9l5 5v13H5zM14 3v6h5',
  open: 'M2 19V5h8l2 3h9v3M2 19l3-8h17l-3 8Z',
  import: 'M3 11v2m4-6v10m5-14v18m5-14v10m4-6v2',
  out: 'M4 5h16v14H4ZM8 10v4m4-7v10m4-7v4',
  save: 'M4 3h13l4 4v14H4zM8 3v6h8V3M8 21v-7h9v7',
  undo: 'M4 10h11a5 5 0 1 1 0 10h-4M9 5l-5 5 5 5',
  redo: 'M20 10H9a5 5 0 1 0 0 10h4m2-15 5 5-5 5',
  play: 'M6 4v16l13-8Z',
  pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  back: 'M5 5v14m13-13L8 12l10 6Z',
  loop: 'M4 12V9q0-3 3-3h12l-3-3m3 3-3 3m4 3v3q0 3-3 3H5l3 3m-3-3 3-3',
  zoom: 'M18 18l4 4M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  minus: 'M5 12h14',
  close: 'M6 6l12 12M6 18 18 6',
  wave: 'M2 10v4M6 6v12M10 2v20M14 8v8M18 5v14M22 10v4',
  pen: 'M4 16 16 4l4 4L8 20l-5 1ZM14 6l4 4',
  arrow: 'M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5M8 8h8v8H8z',
  cut: 'M8 9l12 10M8 15 20 5M9 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0M9 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  copy: 'M8 8h12v13H8zM16 5V3H4v13h1',
  down: 'M6 9l6 6 6-6',
  clock: 'M12 6v6l4 2M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',
  keys: 'M2 5h20v14H2zM7 5v14m5-14v14m5-14v14M6 5v8m7-8v8',
  note: 'M9 17V5l11-2v12M9 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0M20 15a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  flag: 'M5 21V3h13l-3 5 3 5H5',
  eye: 'M2 12Q12-3 22 12 12 27 2 12M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
};
const ic = (n, w = 17) =>
    `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="${['play', 'pause'].includes(n) ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[n]}"/></svg>`,
  btn = (a, l, title = '', cls = '', off = false, pressed) =>
    `<button data-a="${a}" data-tip="${esc(title)}" ${pressed === undefined ? '' : 'aria-pressed="' + pressed + '"'} ${title && pressed === undefined ? 'aria-label="' + esc(title) + '"' : ''} class="${cls}" ${off ? 'disabled' : ''}>${l}</button>`,
  on = (v) => (v ? 'on' : '');
let timer;
function tip(t) {
  $('#toast').textContent = t;
  $('#toast').hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => ($('#toast').hidden = true), 3100);
}
const dlg = $('dialog');
function modal(title, html, submit, ok = '确定') {
  dlg.innerHTML =
    '<form><div class="dhead"><b>' +
    esc(title) +
    '</b><button type="button" data-a="dismiss">' +
    ic('close') +
    '</button></div><div class="dbody">' +
    html +
    '</div><div class="dfoot"><button type="button" data-a="dismiss">' +
    (submit ? '取消' : '关闭') +
    '</button>' +
    (submit ? '<button class="white" type="submit">' + ok + '</button>' : '') +
    '</div></form>';
  dlg.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    if (!submit) return;
    const f = e.target;
    try {
      if ((await submit(f)) !== false && f.isConnected) dlg.close();
    } catch (err) {
      alert(err.message);
    }
  };
  if (!dlg.open) dlg.showModal();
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
function pop(x, y, items) {
  const d = $('#popup');
  d.innerHTML = items
    .filter((v) => v !== false)
    .map((v) =>
      v ? btn(v[0], esc(v[1]) + '<kbd>' + esc(v[2] || '') + '</kbd>', '', '', v[3]) : '<hr>',
    )
    .join('');
  d.hidden = false;
  d.style.left = clamp(x, 5, innerWidth - d.offsetWidth - 6) + 'px';
  d.style.top = clamp(y, 5, innerHeight - d.offsetHeight - 6) + 'px';
}

export { tip, $, dlg, btn, ic, modal, $$, esc, on, pop, icons, promptText };
