import { preview } from './audio.js';
import { adjust } from './trial.js';
import { chooseTrack, defaultZoom, revealTrack } from './workspace.js';
import { update } from './history.js';
import { bankButton } from './instruments.js';
import { modal, $, $$ } from './dom.js';
import { trackNotes, voice, base, pad, track, midi, pitch } from '../domain/score.js';
import { targets } from './selection.js';
import { state } from './session.js';
function soundPicker(kind, r = state.focus, chosen = null) {
  let tr = state.p.tracks[r],
    items = kind === 'instrument' ? tr.clips.flatMap((c) => c.ns) : targets().map((q) => q.n),
    v =
      chosen ??
      (kind === 'trialvoice'
        ? (state.trial.v ?? tr.i)
        : kind === 'instrument'
          ? tr.i
          : (items[0]?.i ?? tr.i));
  if (kind === 'notevoice' && !items.length) return;
  const title =
    kind === 'add'
      ? '添加音轨'
      : kind === 'instrument'
        ? '整轨换音色 · ' + tr.name + ' · ' + trackNotes(tr).length + ' 个音'
        : '所选音符 · ' + (kind === 'trialvoice' ? state.trial.ids.length : items.length) + ' 个音';
  modal(
    title,
    (kind === 'add' ? '<input id="trackName" placeholder="音轨名称（选填）" maxlength="24">' : '') +
      (chosen == null
        ? '<div class="bank">' + voice.map((_, i) => bankButton(i)).join('') + '</div>'
        : '<p>将整条音轨的默认音色和已有音符统一换为 <b>' +
          voice[v] +
          '</b>，底座为' +
          base[v] +
          '。</p>') +
      '<p id="det"></p>' +
      (kind === 'add'
        ? ''
        : '<label><input type="checkbox" id="keep" checked> 保留调音次数，允许随音色变化八度</label>'),
    () => {
      if (kind === 'add') {
        let name = $('#trackName').value.trim() || '音轨 ' + pad(state.p.tracks.length + 1);
        update('添加 ' + name, () => {
          state.p.tracks.push(track(name, v));
          chooseTrack(state.p.tracks.length - 1);
          state.writing = true;
          state.tool = 'pen';
          if (state.z < 7) {
            state.z = defaultZoom();
            state.scroll = Math.max(0, state.cursor * state.z - 60);
          }
        });
        revealTrack();
        return;
      }
      const keep = $('#keep').checked;
      if (
        !keep &&
        items.some((n) => midi(n.k, n.i) - midi(0, v) < 0 || midi(n.k, n.i) - midi(0, v) > 24)
      ) {
        alert('有音超出目标音域，请换音色或勾选保留调音次数');
        return false;
      }
      if (kind === 'trialvoice') {
        adjust(0, v);
        return;
      }
      update('更换音色 · ' + voice[v], () => {
        for (let n of items) {
          if (!keep) n.k = midi(n.k, n.i) - midi(0, v);
          n.i = v;
        }
        if (kind === 'instrument') {
          if (tr.name === voice[tr.i]) tr.name = voice[v];
          tr.i = v;
        }
      });
    },
    kind === 'add' ? '添加并写音' : kind === 'instrument' ? '应用到整轨' : '应用',
  );
  function mark() {
    const count = items.filter(
      (n) => midi(n.k, n.i) - midi(0, v) < 0 || midi(n.k, n.i) - midi(0, v) > 24,
    ).length;
    $$('[data-sound]').forEach((b) => b.classList.toggle('on', +b.dataset.sound === v));
    $('#det').textContent =
      (chosen == null ? '单击试听　·　' : '') +
      pitch(0, v) +
      ' 至 ' +
      pitch(24, v) +
      (count ? '　·　保留原音高会有 ' + count + ' 个音越界' : '');
  }
  if (kind === 'trialvoice') $('#keep').disabled = true;
  $$('[data-sound]').forEach(
    (b) =>
      (b.onclick = () => {
        v = +b.dataset.sound;
        preview(v);
        mark();
      }),
  );
  mark();
}

export { soundPicker };
