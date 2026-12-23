import { importTrack, type ScoreTrack } from '../domain/adapt.ts';
import { partKey, scoreTempo, type Part } from '../domain/materials.ts';
import { blank, clock, fmt, midi, oct, voice } from '../domain/score.js';
import { voiceName } from './instruments.js';
import { decodeRef, pause, preview } from './audio.js';
import { $, dlg, esc, ic, modal, onModalClose } from './dom.js';
import { bindDisclosures, disclosure } from './disclosure.ts';
import { update } from './history.js';
import { previewBar, previewPlayer } from './import-preview.ts';
import { createProject } from './projects.js';
import { checkImport } from './reference.ts';
import { state } from './session.js';
import { chooseTrack, revealTrack } from './workspace.js';

interface Materials {
  score: File;
  rows: Part[];
  ref?: { name: string; data: string; proxy: boolean };
  buffer?: AudioBuffer;
  lyrics?: [number, string][];
  lrc?: File;
}
function stats(row: Part, track: ScoreTrack, forced: number) {
  let count = 0,
    shift = 0,
    same = 0;
  const seen = new Set<string>();
  for (const n of track.clips.flatMap((c) => c.ns)) {
    const { time, i, k } = n.source;
    const key = Number(k) + 12 * (oct[Number(i)] - oct[forced < 0 ? Number(i) : forced]);
    if (key > 24 || key < 0) count++;
    shift = Math.max(shift, Math.abs(time - Math.round(time)));
    const id = n.t + '/' + midi(n.k,n.i);
    if (seen.has(id)) same++;
    seen.add(id);
  }
  const ms = Math.round(shift * 100);
  return [
    row.ns.length + ' 个音',
    count && count + ' 个超出原版音域',
    same && same + ' 个重复',
    ms && '最多偏 ' + ms + ' 毫秒',
  ].filter(Boolean).join(' · ');
}
export function scoreDialog({ score, rows, ref, buffer, lyrics, lrc }: Materials, fresh = false) {
  // fresh: always restore into a new project, even when one is open (used by the guide).
  const p = fresh ? undefined : state.p;
  const existing = new Set<string>((p?.tracks ?? []).map(partKey));
  const options = voice
    .map((_, i) => `<option value="${i}">${esc(voiceName(i))}</option>`)
    .join('');
  const shiftRow = ref
    ? `<div class="btn-row"><label>原曲偏移<input id="material-shift" type="number" value="0" required min="-360000" max="360000">刻</label><small>负值提前，正值延后 · 每刻 0.1 秒</small></div>`
    : '';
  const lyricRows = lyrics
    ? `<b>${ic('file')}${p?.lyrics.length ? '替换现有歌词 → ' : ''}${esc(lrc.name)} · ${lyrics.length} 句</b>
      <div id="material-line"></div>`
    : '';
  const tracks = `<div class="btn-row">
      <label class="choice-row"><input type="checkbox" id="material-all" aria-label="全选音轨"><strong></strong></label>
      <div class="segmented" role="group" aria-label="音域适配">
        <label><input type="radio" checked name="fit" id="full-import">保留原音高</label>
        <label><input type="radio" name="fit" id="adapt-import">整句移八度</label>
        <label><input type="radio" name="fit">单个音移八度</label>
      </div>
    </div>
    <div id="mapping">${rows
      .map(
        (row, j) => `<div>
      <label class="choice-row"><input type="checkbox" checked><span>${j + 1}　${esc(row.name)}<em></em></span><small></small></label>
      <select aria-label="音轨 ${j + 1} 配器"><option value="-1">自动选的：${esc(voiceName(row.ns[0].i))}</option>${options}</select>
    </div>`,
      )
      .join('')}</div>`;
  const title = score.name.replace(/\.[^.]*$/, '');
  let card: { update(): void } | undefined;
  let items: { toggle: HTMLInputElement; track: ScoreTrack; map(): ScoreTrack }[];
  if (p)
    modal(
      '导入素材',
      `<section id="score-import">
    <b>${ic('file')}${esc(score.name)}</b>
    ${ref ? `<b>${ic('wave')}${p.ref ? '替换 ' + esc(p.ref.name) + ' → ' : ''}${esc(ref.name)} · ${fmt(buffer.duration * 10)}${ref.proxy ? ' · 试听用副本' : ''}</b>${shiftRow}` : ''}
    ${lyricRows}
    ${previewBar(!!buffer)}
    ${tracks}
    <p role="status"></p></section>`,
      apply,
      '导入当前工程',
    );
  else
    // One card: files, a version that stays visible, and the optional track details folded.
    card = createProject(
      { ...blank(), name: title, buildSoundScheme: 'auto' },
      {
        title: '还原「' + title + '」',
        ok: '开始还原',
        intro: `<section id="score-import">
      <b>${ic('file')}${esc(score.name)}<small>${rows.length} 条轨</small></b>
      ${ref ? `<b>${ic('wave')}${esc(ref.name)}<small>原曲 · ${clock(buffer.duration * 10)}${ref.proxy ? ' · 试听用副本' : ''}</small></b>` : ''}
      ${lyricRows}
      ${previewBar(!!buffer)}
    </section>`,
        advanced: `<section id="import-adjust">${disclosure('import-more', '调整音轨、八度和乐器', shiftRow + tracks)}</section>`,
        blocked: () => (items && !selected().length ? '请至少选一条音轨。' : ''),
        project: () => {
          const project = { ...blank(), ...changes(), name: title };
          project.bpm = scoreTempo(selected()[0]) ?? project.bpm;
          return project;
        },
        check: checkImport,
      },
    );
  if (card) {
    bindDisclosures($('#import-adjust'));
    $('#import-more-summary').textContent = '（可选）';
  }
  const all = $('#material-all') as HTMLInputElement;
  const offset = $('#material-shift') as HTMLInputElement;
  const submit = dlg.querySelector('button[type=submit]') as HTMLButtonElement;
  const listen = previewPlayer(buffer, lyrics);
  // The shared dialog normally retains its last form. Release the staged buffer on cancellation.
  const form = submit.form;
  onModalClose(() => form.remove());
  items = Array.from(document.querySelectorAll<HTMLElement>('#mapping>div'), (d, j) => {
    const toggle = d.querySelector('input'),
      select = d.querySelector('select');
    function map() {
      const track = importTrack(rows[j], +select.value, $('#full-import').checked?'preserve':$('#adapt-import').checked);
      d.querySelector('small').textContent = stats(rows[j], track, +select.value);
      return track;
    }
    const item = { toggle, track: map(), map };
    if (existing.has(partKey(item.track))) {
      toggle.checked = false;
      d.querySelector('em').textContent = ' · 已有声部';
    }
    toggle.onchange = refresh;
    select.onchange = () => {
      item.track = map();
      refresh();
      preview(+select.value < 0 ? rows[j].ns[0].i : +select.value);
    };
    return item;
  });
  const selected = () => items.filter((x) => x.toggle.checked).map((x) => x.track);
  const shift = () => (offset?.validity.valid ? offset.valueAsNumber : 0);
  function refresh() {
    const tracks = selected();
    all.checked = tracks.length === items.length;
    all.indeterminate = !!tracks.length && !all.checked;
    all.nextElementSibling.textContent = '全选 · ' + tracks.length + ' / ' + items.length + ' 轨';
    listen(tracks, shift());
    if (card) return card.update();
    submit.disabled = !tracks.length && (!p || (!ref && !lyrics));
    const message = submit.disabled
      ? '请至少选择一轨。'
      : p
        ? '追加 ' +
          tracks.length +
          ' 轨到「' +
          p.name +
          '」' +
          (ref ? ' · 导入原曲' : '') +
          (lyrics ? ' · 导入歌词' : '')
        : '将新建工程 · ' + tracks.length + ' 轨';
    $('#score-import [role=status]').textContent = message;
  }
  all.onchange = () => {
    for (const { toggle } of items) toggle.checked = all.checked;
    refresh();
  };
  $('.segmented[aria-label="音域适配"]').onchange = () => {
    for (const item of items) item.track = item.map();
    refresh();
  };
  if (offset) offset.oninput = refresh;
  refresh();

  function changes() {
    return {
      tracks: [...(p?.tracks ?? []), ...selected()],
      ...(ref && { ref, shift: shift() }),
      ...(lyrics && { lyrics }),
    };
  }
  async function apply() {
    if (submit.disabled || state.p !== p || state.trial) return false;
    const tracks = selected();
    const next = changes();
    checkImport({ ...p, ...next });
    const first = p.tracks.length;
    if (ref) {
      // Already decoded in isolation. No asynchronous work remains before the history update.
      pause();
      await decodeRef(ref, buffer);
    }
    update('导入素材', () => {
      Object.assign(p, next);
      if (tracks.length) chooseTrack(first);
      if (ref) state.mode = tracks.length ? 'mix' : 'ref';
      if (ref || lyrics) state.collapsed = false;
    });
    if (tracks.length) revealTrack();
  }
}
