import { modeGuideButton } from './mode-guide.ts';
import { packNeed } from '../domain/pack-need.ts';
import { setSoundScheme, setSoundRoute, soundRoutes, trackSounds,
  type SoundScheme, type SoundRoute } from '../domain/sound-plan.ts';
import type { Sample } from '../domain/samples.ts';
import { slotSample } from '../domain/voice-slots.ts';
import { clock, voice } from '../domain/score.js';
import { btn, dlg, esc, modal, onModalClose } from './dom.js';
import { update } from './history.js';
import { state } from './session.js';
import { targets } from './selection.js';
import { advancedSchemes, legacyScheme, mainScheme, option, pitchIssue, routeLabel, schemes, soundChoice } from './playback-display.ts';
import { locatePlaybackNote } from './playback-locate.ts';
import { modePreview } from './mode-preview.ts';
import { bindDisclosures, disclosure, setExpanded } from './disclosure.ts';

type Note = ReturnType<typeof targets>[number]['n'];
type Row = { n: Note; j: number };

export function playbackPlan(scope?: 'track') {
  if (!state.p || dlg.open || state.trial) return;
  const project = state.p;
  const selected: Row[] = targets();
  const launch = document.activeElement;
  let r = state.focus;
  if (scope !== 'track' && selected.length && !selected.some(row => row.j === r)) r = selected[0].j;
  let handoff = false;
  const routeControl = (kind: string, title: string, inherit: string, automatic: string) =>
    `<label>${title}<select id="playback-${kind}" aria-label="${title}">${option('', inherit)}${
      soundRoutes.map(v => option(v, v === 'auto' ? automatic : routeLabel[v])).join('')
    }${option('mixed', '多种发声方式')}</select></label>`;
  const legacy = !project.buildSoundScheme;
  modal('游戏声音', `<section class="playback-panel">
    ${soundChoice('playback-main', project.buildSoundScheme)}
    <p id="playback-legacy" hidden>这个工程用的是旧版设置，声音和以前一样。选上面任一项就改用新设置，可以撤销。</p>
    ${disclosure('playback-advanced', '进阶', `<div class="mode-choice"><label for="playback-scheme">建造方式</label><select id="playback-scheme">${
      (legacy ? option('', legacyScheme) : '') +
      option('vanilla', schemes.vanilla[0]) + option('auto', '自动安排（推荐）') +
      advancedSchemes.map(s => option(s, schemes[s][0])).join('')}</select>
      ${modeGuideButton('playback-scheme')}</div>
    <p id="playback-help"></p>`)}
    <div id="playback-audition">
      ${btn({ id: 'playback-source' }, '试听乐谱')}
      ${btn({ id: 'playback-output' }, '试听游戏里')}
    </div>
    <p id="preview-message" role="status"></p>
    <p id="playback-summary" aria-live="polite"></p>
    ${disclosure('playback-issues', '需要留意', '<ul></ul>')}
    <div class="playback-controls" hidden>
      <div class="track-context">
        <label>音轨名称<select id="playback-current-track" aria-label="选择要设置的音轨">${project.tracks.map((t, j) =>
          option(String(j), esc('第 ' + (j + 1) + ' 轨 · ' + t.name))).join('')}</select></label>
        <div id="playback-identity"></div>
      </div>
      ${routeControl('track-route', '这条轨的发声方式', '自动安排（默认）', '自动安排（已指定）')}
      <p id="playback-track-hint" aria-live="polite"></p>
      ${routeControl('note-route', '所选音符', '沿用音轨设置', '自动安排（忽略音轨设置）')}
      <p id="playback-inheritance" aria-live="polite"></p>
    </div>
  </section>`);
  const panel = dlg.querySelector('.playback-panel') as HTMLElement;
  bindDisclosures(panel);
  const stop = modePreview(panel);
  const el = <T extends HTMLElement = HTMLElement>(id: string) => panel.querySelector<T>('#playback-' + id);
  const controls = panel.querySelector<HTMLElement>('.playback-controls');
  const choice = controls.querySelector('label');
  const scheme = el<HTMLSelectElement>('scheme');
  const mains = [...panel.querySelectorAll<HTMLInputElement>('input[name=playback-main]')];
  // 只用游戏原声时没有进阶选项可选，这一项只用来显示当前值。
  scheme.querySelector<HTMLOptionElement>('option[value=vanilla]').hidden = true;
  const trackPicker = el<HTMLSelectElement>('current-track');
  const trackRoute = el<HTMLSelectElement>('track-route');
  const noteRoute = el<HTMLSelectElement>('note-route');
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
  function add(list: HTMLElement, text: string, link?: HTMLButtonElement, secondary?: string, hover?: string) {
    const item = document.createElement('li');
    const detail = document.createElement('span');
    detail.textContent = text;
    if (hover) detail.title = hover;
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
    scheme.value = current ?? '';
    for (const radio of mains) radio.checked = radio.value === mainScheme(current);
    el('legacy').hidden = !!current;
    trackPicker.value = String(r);

    const hasNotes = project.tracks.some(tr => tr.clips.some(c => c.ns.length));
    const hasAudio = hasNotes || !!project.cues?.length;
    el('help').textContent = current === 'auto' ? '优先用游戏原声，音域不够时借用其他方块，必要时放头颅。'
      : current ? schemes[current][1] : '保持原工程的音域和音色设置。';
    el('advanced-summary').textContent = current && current !== mainScheme(current) ? schemes[current][0] : '';
    el('audition').hidden = !hasAudio;
    el('summary').textContent = hasAudio && (current || packNeed(project).needsPack) ? packNeed(project).message : '';
    const custom = current === 'custom';
    const trackNotes: Row[] = track.clips.flatMap(c => c.ns
      .filter(n => n.t >= c.a && n.t < c.b).map(n => ({ n, j: r })));
    el('audition').setAttribute('aria-label', state.range ? '试听选区' : '试听全曲');
    controls.hidden = !custom;
    choice.hidden = project.tracks.length === 1;
    const instruments = new Set(trackNotes.map(row => row.n.i));
    const voiceIndex = instruments.size === 1 ? trackNotes[0].n.i : track.i;
    const instrument = instruments.size > 1 ? '多种乐器'
      : slotSample<Sample>(project.samples, voiceIndex)?.name ?? voice[voiceIndex];
    const identity = el('identity');
    identity.innerHTML = (project.tracks.length === 1
      ? `<span>音轨名称 <b>${esc(track.name)}</b></span>` : '') +
      `<span>乐器 <b>${esc(instrument)}</b></span>`;
    noteRoute.parentElement.hidden = !selected.length;
    trackRoute.querySelector<HTMLOptionElement>('option[value=auto]').hidden = track.soundRoute !== 'auto';
    el('track-hint').textContent = !custom ? '' : ({
      vanilla: '只用游戏原声。超出乐器音域时会提示你调整。',
      base: '用资源包替换底座的声音。没有空闲底座时会提示你调整。',
      head: '在每个音符盒上方放头颅。需要配套资源包。',
      auto: '优先用游戏原声。音域不够时先借底座，必要时再加头颅。',
    }[track.soundRoute ?? 'auto']);
    const issues = map.issues.filter(issue => issue.level !== 'info');
    issueBox.hidden = !issues.length;
    el('issues-summary').textContent = String(issues.length) + ' 项';
    const issueList = issueBox.querySelector('ul');
    issueList.replaceChildren();
    for (const issue of issues.slice(0, 100)) {
      const fix = 'fix' in issue ? issue.fix : '';
      const note = map.byId.get(issue.noteId);
      const pitch = pitchIssue(issue, note);
      const located = issue.r != null && Number.isFinite(issue.t);
      const where = located ? project.tracks[issue.r].name + ' · ' + clock(issue.t) + '　' : '';
      add(issueList, where + (pitch?.headline ?? issue.message),
        located ? location({ r: issue.r, t: issue.t, noteId: issue.noteId }) : undefined,
        pitch?.detail ?? fix, located ? issue.t + ' 刻' : undefined);
    }
    if (issues.length > 100) add(issueList, '只显示前 100 项');
    const selectedRoutes = new Set(selected.map(({ n }) => n.soundRoute ?? ''));
    trackRoute.value = track.soundRoute ?? '';
    noteRoute.value = selectedRoutes.size > 1 ? 'mixed' : selectedRoutes.values().next().value ?? '';
    trackRoute.disabled = current !== 'custom';
    noteRoute.disabled = current !== 'custom' || !selected.length;
    const trackCount = new Set(selected.map(row => row.j)).size;
    const selection = trackCount > 1 ? `跨 ${trackCount} 条音轨，共选中 ${selected.length} 个音符`
      : selected.length ? `「${project.tracks[selected[0].j].name}」中选中的 ${selected.length} 个音符` : '';
    el('inheritance').textContent = !custom ? '' : !selected.length
      ? trackNotes.length ? '只改几个音？先在琴卷帘里选中它们，再打开这里。' : ''
      : selection + (noteRoute.value === '' ? '会沿用各自的音轨设置。'
        : noteRoute.value === 'mixed' ? '的发声方式不同。重新选择将同时更改它们。'
        : '会优先使用这里的设置。');
    el('inheritance').hidden = !el('inheritance').textContent;
  }
  const choose = (value: SoundScheme | null) => {
    update('更改游戏声音', () => setSoundScheme(project, value));
    draw();
  };
  scheme.onchange = () => choose((scheme.value || null) as SoundScheme | null);
  for (const radio of mains) radio.onchange = () => choose(radio.value as SoundScheme);
  trackRoute.onchange = () => {
    update('指定轨道发声方式', () => setSoundRoute(project.tracks[r], (trackRoute.value || null) as SoundRoute | null));
    draw();
  };
  noteRoute.onchange = () => {
    const route = (noteRoute.value || null) as SoundRoute | null;
    update('指定所选音符发声方式', () => selected.forEach(({ n }) => setSoundRoute(n, route)));
    draw();
  };
  trackPicker.onchange = () => { r = Number(trackPicker.value); draw(); };
  draw();
  const advanced = (advancedSchemes as readonly string[]).includes(project.buildSoundScheme);
  setExpanded(el('advanced'), advanced);
  setExpanded(issueBox, packNeed(project).silent.length > 0);
  (scope === 'track' && !trackRoute.disabled ? trackRoute
    : mains.find(m => m.checked) ?? mains[0]).focus();
}
