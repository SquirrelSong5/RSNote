import { voices } from '../domain/catalog.js';
import { voice } from '../domain/score.js';
import { publicSounds, validateSamples, type Sample } from '../domain/samples.ts';
import { recommendedPublicSound } from '../domain/sample-catalog.ts';
import { recordingSlot, retargetTrack, trackNotes, trackRoots } from '../domain/voice-slots.ts';
import { preview, replaceBank } from './audio.js';
import { btn, dlg, esc, ic, modal, on, tip } from './dom.js';
import { optionTags } from './choices.js';
import { update } from './history.js';
import { cube, customVoice, instrumentMark, tint, voiceName } from './instruments.js';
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
  const { label } = voices[i];
  const custom = customVoice(i);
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
        .join('')}
      <section class="recorded-voices"><h4>录音乐器</h4>
        <div class="btn-row"><select id="recorded-voice" aria-label="录音乐器">${optionTags(
          publicSounds.map((item) => [item.key, item.title]),
          recommendedPublicSound.key,
        )}</select>
        ${btn({ 'data-recorded': '' }, '用在这条轨', '下载录音并用在本轨，不改其他轨的声音', 'light')}
        ${btn({ 'data-own': '' }, '用自己的录音…', 'WAV、MP3、FLAC 或 Ogg，15 秒、4 MB 以内', 'light')}</div>
        <small role="status" id="recorded-status">会占用一个其他轨没用的原版乐器位，导出时一起给资源包。</small>
        <input type="file" id="recorded-file" hidden accept=".wav,.mp3,.ogg,.opus,.flac">
      </section></div>`,
    null,
  );
  const menu = document.querySelector<HTMLElement>('#brush-menu')!;
  const footer = dlg.querySelector('.dfoot');
  footer.firstElementChild.textContent = '取消';
  footer.insertAdjacentHTML(
    'afterbegin',
    btn('samples', '录音详情…') +
      '<div class="fill"></div><label><input type="checkbox" role="switch" id="keep"> 保留调音次数，允许随音色变化八度</label>',
  );
  const choices = Array.from(menu.querySelectorAll<HTMLButtonElement>('[data-voice]'));

  const status = menu.querySelector<HTMLElement>('#recorded-status');
  const file = menu.querySelector<HTMLInputElement>('#recorded-file');
  // 一步换成录音：挑乐器位、导入录音、整轨移过去，合成一次撤销。
  async function useRecording(name: string, load: (id: string) => Promise<Sample[]>) {
    const project = state.p;
    const track = project.tracks[index];
    const slot = recordingSlot(project, index);
    if (slot === undefined) {
      status.textContent = '原版乐器位都被别的轨占用了。到「录音详情」里替换一种乐器';
      return;
    }
    const id = voices[slot].id;
    menu.inert = true;
    status.textContent = '正在准备录音…';
    try {
      const items = await load(id);
      if (state.p !== project || !dlg.open) return;
      const next = [...(project.samples ?? []).filter((s: Sample) => s.id !== id), ...items];
      validateSamples(next, voices.map((v) => v.id));
      const named = track.name === voice[track.i];
      let done = false;
      await replaceBank(next, () => {
        if (state.p !== project) return false;
        update('整轨换成录音 · ' + name, () => {
          project.samples = next;
          retargetTrack(track, slot, voice[track.i]);
          if (named) track.name = name;
        });
        return (done = project.samples === next);
      });
      if (!done) return;
      dlg.close();
      document.querySelector<HTMLButtonElement>('[data-a=brush]')?.focus();
      tip(project.buildSoundScheme === 'vanilla'
        ? '已换成' + name + '。游戏声音是「只用游戏原声」，游戏里听不到录音'
        : '已换成' + name + ' · 可撤销');
    } catch (error) {
      status.textContent = error.message;
    } finally {
      menu.inert = false;
    }
  }
  file.onchange = () => {
    const f = file.files[0];
    if (!f) return;
    if (f.size > 4 * 1048576) return void (status.textContent = '文件超过 4 MB');
    const name = f.name.replace(/\.[^.]+$/, '').slice(0, 48) || '自己的录音';
    void useRecording(name, async (id) => [
      await window.desktop.sample('add', { id, root: 60, file: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }),
    ]);
  };
  menu.onclick = (event) => {
    const button = (event.target as Element).closest('button');
    if (!button || menu.inert) return;
    if (button.hasAttribute('data-own')) {
      file.value = '';
      return file.click();
    }
    if (button.hasAttribute('data-recorded')) {
      const item = publicSounds.find((s) => s.key === menu.querySelector<HTMLSelectElement>('#recorded-voice').value);
      const track = state.p.tracks[index];
      return void useRecording(item.title, (id) => window.desktop.sample('instrument', {
        id, key: item.key, ...(item.revision ? { roots: trackRoots(track), notes: trackNotes(track) } : {}),
      }));
    }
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
