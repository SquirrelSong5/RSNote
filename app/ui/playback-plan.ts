import { setSoundScheme, setSoundRoute, requestedSoundRoute, soundRoutes, trackSounds,
  type SoundScheme, type SoundRoute } from '../domain/sound-plan.ts';
import { base, pitch } from '../domain/score.js';
import { btn, dlg, esc, ic, modal, onModalClose } from './dom.js';
import { update } from './history.js';
import { state } from './session.js';
import { targets } from './selection.js';
import { allocationDisplay, option, pitchIssue, routeLabel, creationModeOptions, schemeOptions, schemes, sourceLabel } from './playback-display.ts';
import { locatePlaybackNote } from './playback-locate.ts';
import { modePreview } from './mode-preview.ts';
import { bindDisclosures, disclosure, setExpanded } from './disclosure.ts';

type Note = ReturnType<typeof targets>[number]['n'];
type Row = { n: Note; j: number };

export function playbackPlan(scope?: 'track' | 'selection') {
  if (!state.p || dlg.open || state.trial) return;
  const project = state.p;
  const selected: Row[] = targets();
  const launch = document.activeElement;
  let r = state.focus;
  let onlySelected = scope !== 'track' && selected.length > 0;
  let page = 0;
  let handoff = false;
  const pageSize = 12;
  const routeControl = (kind: string, title: string, inherit: string, automatic: string) =>
    `<label>${title}<select id="playback-${kind}" aria-label="${title}">${option('', inherit)}${
      soundRoutes.map(v => option(v, v === 'auto' ? automatic : routeLabel[v])).join('')
    }${option('mixed', '多种指定')}</select></label>`;
  modal('创作模式', `<section class="playback-panel">
    <label class="mode-choice">发声方式<select id="playback-scheme" aria-label="创作模式">${project.buildSoundScheme ? creationModeOptions() : schemeOptions()}</select></label>
    <p id="playback-help"></p>
    <div id="playback-audition">
      ${btn({ id: 'playback-source' }, '试听原谱')}
      ${btn({ id: 'playback-output' }, '试听游戏效果')}
    </div>
    <p id="preview-message" role="status"></p>
    <p id="playback-summary" aria-live="polite"></p>
    ${disclosure('playback-issues', '需要留意', '<ul></ul>')}
    ${disclosure('playback-details', '音符明细', `
    <div class="playback-controls">
      <label>音轨<select id="playback-current-track" aria-label="检查音轨">${project.tracks.map((t, j) =>
        option(String(j), esc(t.name))).join('')}</select></label>
      ${routeControl('track-route', '整轨', '跟随工程', '自动分配')}
      ${routeControl('note-route', '所选音符', '跟随音轨', '自动分配（跳过音轨）')}
    </div>
    <p id="playback-inheritance"></p>
    <label id="playback-filter" hidden><input id="playback-selected" type="checkbox">只看所选音符</label>
    <ul id="playback-notes" aria-label="音符实际分配"></ul>
    <div class="btn-row" id="playback-pages">
      ${btn({ id: 'playback-prev' }, '上一页')}<output></output>${btn({ id: 'playback-next' }, '下一页')}
    </div>`)}
  </section>`);
  const panel = dlg.querySelector('.playback-panel') as HTMLElement;
  bindDisclosures(panel);
  const stop = modePreview(panel);
  const el = <T extends HTMLElement = HTMLElement>(id: string) => panel.querySelector<T>('#playback-' + id);
  const scheme = el<HTMLSelectElement>('scheme');
  const trackPicker = el<HTMLSelectElement>('current-track');
  const trackRoute = el<HTMLSelectElement>('track-route');
  const noteRoute = el<HTMLSelectElement>('note-route');
  const filter = el<HTMLInputElement>('selected');
  const issueBox = el('issues');
  for (const select of [trackRoute, noteRoute])
    select.querySelector<HTMLOptionElement>('option[value=mixed]').disabled = true;
  onModalClose(() => {
    stop();
    if (!handoff && state.p === project) {
      if (launch instanceof HTMLElement && launch.isConnected) launch.focus({ preventScroll: true });
      else document.querySelector<HTMLElement>('[data-a=playback-plan]')?.focus({ preventScroll: true });
    }
  });
  function location(row: { r: number; t: number; noteId?: string }) {
    const link = document.createElement('button');
    link.type = 'button';
    link.textContent = '定位';
    link.onclick = () => { handoff = true; locatePlaybackNote(row.r, row.t, row.noteId); };
    return link;
  }
  function add(list: HTMLElement, text: string, link?: HTMLButtonElement, secondary?: string) {
    const item = document.createElement('li');
    const detail = document.createElement('span');
    detail.textContent = text;
    if (secondary) {
      const small = document.createElement('small');
      small.textContent = secondary;
      detail.append(small);
    }
    item.append(detail);
    if (link) item.append(link);
    list.append(item);
  }
  function draw() {
    stop();
    const current = project.buildSoundScheme;
    const track = project.tracks[r];
    const map = trackSounds(project);
    const stats = map.stats;
    scheme.value = current ?? '';
    trackPicker.value = String(r);
    trackPicker.disabled = onlySelected;
    const hasNotes = project.tracks.some(tr => tr.clips.some(c => c.ns.length));
    const hasAudio = hasNotes || !!project.cues?.length;
    el('help').textContent = current ? schemes[current][1] : '保持原工程的音域和音色设置。';
    el('audition').hidden = !hasAudio;
    el('summary').textContent = !hasAudio ? '写下第一个音后，就可以对比原谱和游戏效果。'
      : stats ? [stats.vanilla && `原声 ${stats.vanilla}`, stats.bases && `借底座 ${stats.bases}`,
        stats.heads && `头颅 ${stats.heads}`, stats.unassigned && `未分配 ${stats.unassigned}`,
        (stats.bases || stats.heads || current !== 'vanilla' && project.cues?.length) && '需资源包']
        .filter(Boolean).join(' · ') : '';
    const custom = current === 'custom';
    el('details').hidden = !custom && !hasNotes;
    el('audition').setAttribute('aria-label', state.range ? '试听选区' : '试听全曲');
    el('details').querySelector('strong').textContent = custom ? '音轨与音符设置' : '音符明细';
    trackRoute.parentElement.hidden = !custom;
    noteRoute.parentElement.hidden = !custom || !selected.length;
    const issues = map.issues.filter(issue => issue.level !== 'info');
    issueBox.hidden = !issues.length;
    el('issues-summary').textContent = String(issues.length) + ' 项';
    const issueList = issueBox.querySelector('ul');
    issueList.replaceChildren();
    for (const issue of issues.slice(0, 100)) {
      const fix = 'fix' in issue ? issue.fix : '';
      const note = map.byId.get(issue.noteId);
      const pitch = pitchIssue(issue, note);
      add(issueList, pitch?.headline ?? [issue.message, fix && !issue.message.includes(String(fix)) ? fix : '']
        .filter(Boolean).join(' · '),
        issue.r != null && Number.isFinite(issue.t) ? location({ r: issue.r, t: issue.t, noteId: issue.noteId }) : undefined,
        pitch?.detail);
    }
    if (issues.length > 100) add(issueList, '显示前 100 项。');
    const selectedRoutes = new Set(selected.map(({ n }) => n.soundRoute ?? ''));
    trackRoute.value = track.soundRoute ?? '';
    noteRoute.value = selectedRoutes.size > 1 ? 'mixed' : selectedRoutes.values().next().value ?? '';
    trackRoute.disabled = current !== 'custom';
    noteRoute.disabled = current !== 'custom' || !selected.length;
    el('inheritance').textContent = current === 'custom'
      ? selected.length ? `已选 ${selected.length} 音` : state.range ? '可先在选区工具栏选择轨道与音符。' : ''
      : '';
    el('inheritance').hidden = !el('inheritance').textContent;
    el('filter').hidden = !selected.length;
    filter.checked = onlySelected;
    const rows: Row[] = onlySelected ? selected : track.clips.flatMap(c => c.ns
      .filter(n => n.t >= c.a && n.t < c.b).map(n => ({ n, j: r })));
    const list = el('notes');
    list.replaceChildren();
    const multipleTracks = onlySelected && new Set(rows.map(({ j }) => j)).size > 1;
    if (!rows.length) add(list, '当前音轨没有音符。');
    for (const { n, j } of rows.slice(page * pageSize, (page + 1) * pageSize)) {
      const e = map.byId.get(n.id);
      const requested = current && requestedSoundRoute(current, project.tracks[j].soundRoute, n.soundRoute);
      const display = e && current ? allocationDisplay(e) : undefined;
      const actual = display?.actual ?? (e ? e.slot < 0 ? '未分配' : base[e.slot] : '未参与预估');
      const source = display?.source ?? (requested && sourceLabel[requested.source]);
      const headline = [`${n.t} 刻`, pitch(n.k, n.i), actual, source].filter(Boolean).join(' · ');
      const detail = [multipleTracks && project.tracks[j].name, display?.detail,
        !e && requested && routeLabel[requested.route]].filter(Boolean).join(' · ');
      add(list, headline, location({ r: j, t: n.t, noteId: n.id }), detail);
    }
    const pages = Math.ceil(rows.length / pageSize);
    el('pages').hidden = pages < 2;
    el('pages').querySelector('output').textContent = `${page + 1} / ${pages}`;
    el<HTMLButtonElement>('prev').disabled = page === 0;
    el<HTMLButtonElement>('next').disabled = page + 1 >= pages;
  }
  scheme.onchange = () => {
    setExpanded(el('details'), scheme.value === 'custom');
    update('更改工程播放方案', () => setSoundScheme(project, (scheme.value || null) as SoundScheme | null));
    draw();
  };
  trackRoute.onchange = () => {
    update('指定轨道发声方式', () => setSoundRoute(project.tracks[r], (trackRoute.value || null) as SoundRoute | null));
    draw();
  };
  noteRoute.onchange = () => {
    const route = (noteRoute.value || null) as SoundRoute | null;
    update('指定所选音符发声方式', () => selected.forEach(({ n }) => setSoundRoute(n, route)));
    draw();
  };
  trackPicker.onchange = () => { r = Number(trackPicker.value); page = 0; draw(); };
  filter.onchange = () => { onlySelected = filter.checked; page = 0; draw(); };
  el('prev').onclick = () => { page--; draw(); };
  el('next').onclick = () => { page++; draw(); };
  draw();
  setExpanded(el('details'), !!scope || project.buildSoundScheme === 'custom');
  (scope === 'track' && !trackRoute.disabled ? trackRoute :
    scope === 'selection' && !noteRoute.disabled ? noteRoute : scheme).focus();
}
