import { preview } from './audio.js';
import { chooseTrack, revealTrack } from './workspace.js';
import { update } from './history.js';
import { bankButton } from './instruments.js';
import { modal, $, $$ } from './dom.js';
import { voice, pad, track } from '../domain/score.js';
import { state } from './session.js';

export function addTrackDialog(group) {
  let v = state.p.tracks[state.focus].i;
  modal(
    '添加音轨',
    '<div class="track-source"><input id="trackName" aria-label="音轨名称" placeholder="音轨名称（选填）" maxlength="24">' +
      '<button id="add-cue" type="button" class="light">添加录音…</button></div>' +
      '<div class="bank">' +
      voice.map((_, i) => bankButton(i)).join('') +
      '</div>',
    () => {
      const name = $('#trackName').value.trim() || '音轨 ' + pad(state.p.tracks.length + 1);
      update('添加 ' + name, () => {
        const added = track(name, v);
        if (group) {
          if (state.p.tracks.some((t) => t.group || t.aux)) added.group = group;
          state.folded.delete(group);
        }
        state.p.tracks.push(added);
        chooseTrack(state.p.tracks.length - 1);
        state.writing = true;
        state.tool = 'pen';
      });
      revealTrack();
    },
    '添加并写音',
  );
  const mark = () =>
    $$('[data-sound]').forEach((b) => b.classList.toggle('on', +b.dataset.sound === v));
  for (const b of $$('[data-sound]'))
    b.onclick = () => {
      v = +b.dataset.sound;
      preview(v);
      mark();
    };
  $('#add-cue').onclick = async () => {
    const { cuesDialog } = await import('./cues.ts');
    cuesDialog();
  };
  mark();
}
