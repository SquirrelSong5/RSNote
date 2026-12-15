import { preview } from './audio.js';
import { changeTrackVoice, outsideRange } from './track-voice.ts';
import { chooseTrack, revealTrack } from './workspace.js';
import { update } from './history.js';
import { bankButton } from './instruments.js';
import { modal, $, $$ } from './dom.js';
import { trackNotes, voice, base, pad, track, pitch } from '../domain/score.js';
import { state } from './session.js';
function soundPicker(kind, r = state.focus, group) {
  const tr = state.p.tracks[r];
  const items = kind === 'instrument' ? tr.clips.flatMap((c) => c.ns) : [];
  let v = tr.i;
  const title =
    kind === 'add'
      ? '添加音轨'
      : '整轨换音色 · ' + tr.name + ' · ' + trackNotes(tr).length + ' 个音';
  modal(
    title,
    (kind === 'add'
      ? '<div class="track-source"><input id="trackName" aria-label="音轨名称" placeholder="音轨名称（选填）" maxlength="24">' +
        '<button id="add-cue" type="button" class="light">添加人声或独立音效…</button></div>'
      : '') +
      '<div class="bank-heading"><b>选择本轨乐器</b><button type="button" id="manageSounds"></button></div>' +
      '<div class="bank">' +
      voice.map((_, i) => bankButton(i)).join('') +
      '</div>' +
      '<p id="det"></p>' +
      (kind === 'add'
        ? ''
        : '<label><input type="checkbox" role="switch" id="keep"> 保留调音次数，允许随音色变化八度</label>'),
    () => {
      if (kind === 'add') {
        let name = $('#trackName').value.trim() || '音轨 ' + pad(state.p.tracks.length + 1);
        update('添加 ' + name, () => {
          const added=track(name,v);
          if (group) {
            if (state.p.tracks.some(t => t.group || t.aux)) added.group = group;
            state.folded.delete(group);
          }
          state.p.tracks.push(added);
          chooseTrack(state.p.tracks.length - 1);
          state.writing = true;
          state.tool = 'pen';
        });
        revealTrack();
        return;
      }
      return changeTrackVoice(r, v, $('#keep').checked);
    },
    kind === 'add' ? '添加并写音' : '应用到整轨',
  );
  function mark() {
    const count = outsideRange(items, v);
    $('#manageSounds').textContent = '修改「' + base[v] + '」的声音（全工程）…';
    $$('[data-sound]').forEach((b) => b.classList.toggle('on', +b.dataset.sound === v));
    $('#det').textContent =
      '单击试听　·　原版 ' +
      pitch(0, v) +
      ' 至 ' +
      pitch(24, v) +
      (count ? '　·　保留原音高会有 ' + count + ' 个音超出原版' : '');
  }
  $$('[data-sound]').forEach(
    (b) =>
      (b.onclick = () => {
        v = +b.dataset.sound;
        preview(v);
        mark();
      }),
  );
  if ($('#add-cue'))
    $('#add-cue').onclick = async () => {
      const { cuesDialog } = await import('./cues.ts');
      cuesDialog();
    };
  if ($('#manageSounds'))
    $('#manageSounds').onclick = async () => {
      const { samplesDialog } = await import('./samples.ts');
      samplesDialog(v);
    };
  mark();
}

export { soundPicker };
