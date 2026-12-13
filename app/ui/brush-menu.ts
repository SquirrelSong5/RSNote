import { voices } from '../domain/catalog.js';
import { preview } from './audio.js';
import { btn, dlg, esc, ic, modal, on } from './dom.js';
import { cube, instrumentMark, tint, voiceName } from './instruments.js';
import { changeTrackVoice } from './track-voice.ts';
import { state } from './session.js';
import { ink } from './workspace.js';

const groups = [
  ['弦乐', [0, 3, 4, 10]],
  ['键盘与吹奏', [1, 11, 2, 13]],
  ['铜号', [16, 17, 18, 19]],
  ['打击乐', [5, 6, 14, 15, 7, 8, 9, 12]],
] as const;

function option(i: number) {
  const current = ink() === i;
  const name = voiceName(i);
  const { id, label } = voices[i];
  const custom = state.p.samples?.some((sample) => sample.id === id);
  const detail = (custom ? '自定义 · ' : '') + label;
  return `<div class="brush-option" style="--tone:${tint(i)}">
    ${btn(
      { 'data-voice': i, 'aria-pressed': current },
      instrumentMark(i, 19) +
        '<span>' +
        esc(name) +
        '<small>' +
        detail +
        '</small></span>' +
        cube(i),
      '整轨换为' + name + ' · ' + detail,
      'tone ' + on(current),
    )}
    ${btn({ 'data-preview': i }, ic('speaker', 17), '试听' + name, 'icon-btn')}
  </div>`;
}

export function brushMenu() {
  const index = state.focus;
  const track = state.p.tracks[index];
  const notes = track.clips.flatMap((clip) => clip.ns);
  const mixed = notes.some((n) => n.i !== track.i);
  const scope = notes.length ? `本轨全部 ${notes.length} 个音符和后续写音` : '本轨后续写音';
  modal(
    '整轨换音色 · ' + track.name,
    `<div id="brush-menu">
      <p>${mixed ? '当前为混合音色。' : ''}点音色可更换${scope}的音色。点扬声器仅试听。</p>${groups
        .map(
          ([title, indices]) =>
            `<section><h4>${title}</h4><div class="brush-options">${indices.map(option).join('')}</div></section>`,
        )
        .join('')}</div>`,
    null,
  );
  const menu = document.querySelector<HTMLElement>('#brush-menu')!;
  const footer = dlg.querySelector('.dfoot');
  footer.firstElementChild.textContent = '取消';
  footer.insertAdjacentHTML(
    'afterbegin',
    btn('samples', '音色管理与资源包…') +
      '<div class="fill"></div><label><input type="checkbox" id="keep" checked> 保留调音次数，允许随音色变化八度</label>',
  );
  const choices = Array.from(menu.querySelectorAll<HTMLButtonElement>('[data-voice]'));

  menu.onclick = (event) => {
    const button = (event.target as Element).closest('button');
    if (!button) return;
    if (button.dataset.preview != null) return void preview(Number(button.dataset.preview));
    const value = Number(button.dataset.voice);
    if (!changeTrackVoice(index, value, dlg.querySelector('#keep').checked)) return;
    dlg.close();
    document.querySelector<HTMLButtonElement>('[data-a=brush]')?.focus();
  };
  menu.onkeydown = (event) => {
    const index = choices.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const columns = getComputedStyle(
      menu.querySelector('.brush-options')!,
    ).gridTemplateColumns.split(' ').length;
    const next = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      ArrowUp: index - columns,
      ArrowDown: index + columns,
      Home: 0,
      End: choices.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    choices[next]?.focus();
  };
  choices.find((button) => button.getAttribute('aria-pressed') === 'true')?.focus();
}
