import { editSpatialLayout } from './spatial-editor.ts';
import { rangeBar, rangeOutput, outputBank, legacyAssets, recordingLabel, releaseAvailability, releaseLabel } from './engineering-range.ts';
import { eventsFor, setSoundScheme, type SoundMode, type SoundScheme, type Trigger } from '../domain/sound-plan.ts';
import { allocationDisplay, pitchIssue } from './playback-display.ts';
import { packNeed } from '../domain/pack-need.ts';
import { licenseNotices } from '../domain/sound-license.ts';
import { locatePlaybackNote } from './playback-locate.ts';
import { voices } from '../domain/catalog.js';
import { hasHeadSkin } from '../domain/head-skin.ts';
import { deliverProject } from '../domain/delivery.ts';
import { stagePack, type StageProject } from '../domain/stage.ts';
import { requireTarget, writePlacement, writeSchematic } from '../domain/schematic.ts';
import { activeDownload, downloadAssets, progressText } from './asset-download.ts';
import { openSupportMenu, paintSupport } from './support-menu.ts';
import {
  buildCircuit,
  recommendedWidth,
  writeLitematic,
  writeStructures,
} from '../domain/circuit.ts';
import { buildSettings } from '../domain/build-settings.ts';
import { exportIntro } from './engineering-intro.ts';
import { baseId } from '../domain/circuit-check.ts';
import { voiceName } from './instruments.js';
import { fmt, clamp, clock, modify, pitch, midi } from '../domain/score.js';
import { dlg, esc, ic } from './dom.js';
import { state } from './session.js';
import { pause, ctx, bank, loadBank, cueBuffer } from './audio.js';
import { update } from './history.js';
import releases from '../domain/releases.json' with { type: 'json' };
import { D } from './media.js';
import { output } from './projects.js';
import { guideConstruction, guideExport } from './onboarding.ts';
import { deliveryHelp } from './onboarding-lessons.ts';
import { player } from './engineering-player.ts';
import { mountShow, showButton, showTools } from './engineering-show.ts';
import { showPreviewEnd } from '../domain/show.ts';
import { viewer, loadTextures, blockIcons, headTextures } from './engineering-view.ts';
import {
  buildSheet,
  laneIndex,
  coord,
  gzip,
  isNote,
  label,
  noteIndex,
  planJSON,
  planManifest,
  states,
  structures,
  tuning,
  soundId,
} from './engineering-data.ts';

import type {
  CircuitBlock as Block,
  CircuitPlan as Plan,
  CircuitProject,
  CircuitOptions,
  CircuitRouting,
  CircuitPosition as Point,
} from '../domain/circuit.ts';
import type { NoteBlock } from './engineering-data.ts';
type Project = Omit<CircuitProject, 'tracks'> & {
  revision?: string;
  cues?: import('../domain/cues.ts').Cue[];
  stage?: unknown[];
  show?: import('../domain/show.ts').Show;
  buildWidth?: number;
  buildLayout?: CircuitOptions['layout'];
  buildRouting?: CircuitRouting;
  buildSupport?: string;
  samples?: import('../domain/samples.ts').Sample[];
  tracks: (CircuitProject['tracks'][number] & { name: string })[];
};
type Control<K extends string> = K extends 'canvas' | 'marks'
  ? HTMLCanvasElement
    : K extends 'routing' | 'layer' | 'scope' | 'format' | 'game' | 'mode' | 'layout' | 'target' | 'scheme'
    ? HTMLSelectElement
    : K extends 'follow' | 'space' | 'stack' | 'time' | 'width' | 'release' | 'hide-heads'
      ? HTMLInputElement
      : K extends
            | 'closeup'
            | 'support'
            | 'apply'
            | 'play'
            | 'download'
            | 'export'
            | 'next'
            | 'prev'
            | 'up'
            | 'down'
            | 'home'
            | 'back'
        ? HTMLButtonElement
        : HTMLElement;
function versionLabel(q: Project) {
  return (
    'Java ' +
    (q.gameVersion ?? '未设置') +
    ' · ' +
    (q.samples?.length
      ? '工程音色'
      : !D.bank
        ? '合成试听'
        : D.missing?.length
          ? '部分合成'
          : '原版采样')
  );
}
// The full editor opens folded: version, the sound-pack sentence, 只用游戏原声 and the bundle export.
// Routing, width, layouts, the show preview, materials and tuning live under 进阶.
// Remembered per viewer: people who opened 进阶 once get it back next time.
const advancedKey = 'rsnote-structure-advanced';
let advanced = (() => {
  try {
    return localStorage.getItem(advancedKey) === 'on';
  } catch {
    return false;
  }
})();
function template(q: Project, range: [number, number]) {
  return `<section id="engineering" aria-label="放进游戏"${advanced ? '' : ' class="simple"'}>
    <div class="eng-head">
      <b>放进游戏</b><span class="eng-title">${esc(q.name)}</span>
      <span class="fill"></span>
      <select id="eng-target" aria-label="切换工程游戏版本" data-tip="${esc(versionLabel(q))}">
        <option value="" disabled>选择版本</option>
        ${releases.map(v=>'<option value="'+esc(v)+'">Java '+esc(v)+'</option>').join('')}
      </select>
      <select id="eng-format" aria-label="导出格式">
        <option value="bundle" selected>放进游戏 · 结构和资源包</option>
        <option value="litematic">投影 · .litematic</option>
        <option value="pack" hidden>音色资源包 · .zip</option>
        ${q.stage?.length ? '<option value="show">演出数据包 · .zip</option>' : ''}
        <option value="intro">片头音色展示区 · .zip</option>
        <option value="schem">WorldEdit · .schem</option>
        <option value="mcfunction">放置函数 · .mcfunction</option>
        <option value="nbt">原版结构 · .nbt / .zip</option>
        <option value="json">蓝图 · rsnote-plan.json</option>
        <option value="materials">材料表 · .csv</option>
        <option value="tuning">建造与调音 · .csv</option>
      </select>
      <button id="eng-vanilla" type="button" data-tip="听众不用装资源包。点「保存到工程」才会记住">只用游戏原声</button>
      <button id="eng-export" class="white">${ic('out')}<span>${advanced ? '导出' : '导出到游戏'}</span></button>
      <button data-a="dismiss" aria-label="关闭">${ic('close')}</button>
    </div>
    <div class="eng-summary">
      <p id="eng-pack-note" role="status" tabindex="0"></p>
      <p id="eng-problems" hidden><span></span><button type="button" id="eng-problems-open" class="light">去看看</button></p>
      <div id="eng-delivered" hidden></div>
      <p id="eng-summary-msg" role="status"></p>
      <button type="button" id="eng-more" class="eng-more" aria-expanded="${advanced}" aria-controls="eng-advanced">${ic('down', 14)}进阶：布线、宽度、三维预览、演出、材料与调音</button>
    </div>
    <div id="eng-advanced">
    <div class="eng-bar">
      ${showButton()}
      <select id="eng-scope" aria-label="建造范围"><option value="all">全曲 · 可听轨</option>
        ${range ? `<option selected value="range">选区 · ${range[0]} 至 ${range[1]} 刻</option>` : ''}</select>
      <select id="eng-routing" aria-label="分线">
        <option value="track">按音轨分线</option><option value="compact">同刻复用</option>
        <option value="instrument">按音色分线</option><option value="group">按分组分线</option>
      </select>
      <select id="eng-layout" aria-label="布线"><option value="straight">直线布线</option><option value="snake">蛇形布线</option></select>
      <label id="eng-span" hidden>宽度 <input id="eng-width" type="number" required min="1" max="360000"></label>
      <button type="button" id="eng-recommend" data-tip="恢复推荐宽度，随分线、范围和延音调整"></button>
      <button id="eng-library" aria-haspopup="dialog">${ic('arrange')}布局库</button>
      <select id="eng-mode" aria-label="延音" data-tip="保留补触发会把乐谱延音所需的额外敲击也做进结构。仅自然音只在每个音符开头敲一次，适合减少线路。实录的音尾另由录音和淡出设置决定。"><option value="full">保留补触发</option><option value="natural">仅自然音</option></select>
      <span class="fill"></span>
      <button id="eng-apply" class="light" data-tip="保存音域、分线、布线、宽度和支撑材料，可在乐谱撤销">${ic('save')}保存到工程</button>
    </div>
    ${rangeBar(q)}
    <div class="eng-body">
      <div class="eng-left">
        <nav id="eng-lanes" aria-label="音轨与线路"></nav>
        <div class="eng-scene">
          <canvas id="eng-canvas" tabindex="0" aria-label="三维结构 · 拖动旋转，右键平移，滚轮缩放，空格播放"></canvas>
          <canvas id="eng-marks" aria-hidden="true"></canvas>
          <canvas hidden id="eng-frame" tabindex="0" aria-label="演出几何预览 · 空格播放"></canvas>
          <div class="eng-tools">
            <button id="eng-fit">全景</button><button id="eng-top">俯视</button><button id="eng-home">起点</button>
            <button id="eng-out" aria-label="缩小">${ic('minus')}</button><button id="eng-in" aria-label="放大">${ic('plus')}</button>
            <button id="eng-changed" hidden aria-label="定位受影响音符" data-tip="定位下一个发声方式有变化的音符">${ic('zoom')}</button>
          </div>
          <div id="eng-texture">
            <span id="eng-cache" role="status"></span>
            <select id="eng-game" aria-label="设置工程游戏版本" hidden>
              <option value="">选择工程版本</option>
              ${releases.map((v) => '<option>' + esc(v) + '</option>').join('')}
            </select>
            <button id="eng-download" hidden>从 Mojang 下载</button>
          </div>
          <div id="eng-count"></div>
          <div id="eng-empty" hidden></div>
          <div class="eng-guide">拖动旋转 · 右键平移 · 滚轮缩放 · 点选查看</div>
        </div>
        <div class="eng-inspect">
          ${showTools}
          <div id="eng-info"></div>
          <label id="eng-replace" data-tip="统一替换支撑和导电方块，保留音符盒与乐器垫块">
            <span>支撑与导电</span>
            <button type="button" id="eng-support" aria-haspopup="dialog"></button>
          </label>
          <button id="eng-down" hidden title="源音符降低一个半音">降半音</button>
          <button id="eng-up" hidden title="源音符升高一个半音">升半音</button>
          <button id="eng-locate" hidden>回到乐谱</button>
        </div>
        <div class="eng-play">
          <button id="eng-back" aria-label="回到开头">${ic('back')}</button>
          <button id="eng-play" class="white"></button>
          <output id="eng-clock"></output>
          <input id="eng-time" type="range" aria-label="播放位置">
          <label><input type="checkbox" role="switch" id="eng-follow" checked>跟随</label>
          <label><input type="checkbox" role="switch" id="eng-space" data-tip="开启时，「游戏里」试听会根据音符盒的位置改变左右声道，部分音会随距离变轻。关闭时居中播放。只影响试听。">空间试听</label>
        </div>
      </div>
      <div class="eng-side">
        <div class="eng-layers">
          <select id="eng-layer" aria-label="建造层"></select>
          <label><input id="eng-stack" type="checkbox" role="switch">含下层</label>
          <span class="fill"></span>
          <button id="eng-prev" aria-label="下一层" data-tip="下一层">${ic('minus')}</button>
          <button id="eng-next" aria-label="上一层" data-tip="上一层">${ic('plus')}</button>
        </div>
        <section id="eng-issues" aria-label="建造提示" tabindex="0" hidden></section>
        <div class="eng-tabs" role="group" aria-label="建造清单">
          <button data-panel="materials">材料</button><button data-panel="notes">调音</button>
        </div>
        <div id="eng-sub"></div>
        <div id="eng-list"></div>
        <div id="eng-pages"></div>
        <div id="eng-msg" role="status"></div>
      </div>
    </div>
    </div>
  </section>`;
}

export function engineering() {
  if (!state.p || dlg.open) return;
  pause();
  const q: Project = state.p,
    range = state.range;
  dlg.innerHTML = template(q, range);
  dlg.removeAttribute('aria-labelledby');
  if (!dlg.open) dlg.showModal();
  const root = dlg.firstElementChild as HTMLElement,
    el = <K extends string>(id: K) => root.querySelector<Control<K>>('#eng-' + id);
  let plan: Plan,
    visible: Block[],
    notes: NoteBlock[],
    groups: Map<number, NoteBlock[]>,
    selection: Partial<Block>,
    tick: number,
    from: number,
    end: number,
    generation = 0,
    index: ReturnType<typeof laneIndex>,
    icons: Map<string, string>,
    activeLane: HTMLElement,
    panel = 'materials',
    page = 0;
  const initial = buildSettings(q, { start: range?.[0], end: range?.[1] });
  const radio = (id:string, value:string) => root.querySelector<HTMLInputElement>(`#eng-${id} input[value="${value}"]`);
  const original = radio('listen','source'), result = radio('listen','output');
  const legacy = legacyAssets(q) ? 'legacy' : 'vanilla';
  let draftRange = q.buildRange ?? (q.samples?.some(sample => sample.layer) ? 'vanilla' : undefined);
  let draftSoundMode = q.buildSoundMode ?? 'legacy', preferSource = false;
  let draftScheme = q.buildSoundScheme;
  const scheme = el('scheme');
  const legacyChoices = el('legacy-range');
  const onlyVanilla = el('vanilla');
  function showScheme() {
    scheme.value = draftScheme ?? '';
    legacyChoices.hidden = !!draftScheme;
    onlyVanilla.hidden = draftScheme === 'vanilla';
  }
  onlyVanilla.onclick = () => {
    scheme.value = 'vanilla';
    scheme.onchange(new Event('change'));
    scheme.focus({ preventScroll: true });
  };
  showScheme();
  let draftRelease = q.buildRelease ?? 'natural';
  const release = el('release');
  release.checked = draftRelease === 'exact';
  const savedChoice = draftSoundMode === 'hybrid' ? 'hybrid'
    : draftSoundMode === 'recordings' ? draftRange === 'heads' ? 'recording-heads' : 'recordings'
    : draftRange ?? legacy;
  radio('range', savedChoice).checked = true;
  if (legacyAssets(q) && draftRange !== 'vanilla') el('format').value = 'bundle';
  let getOutput: ReturnType<typeof outputBank>, getVanilla: ReturnType<typeof outputBank>;
  let heads: Block[], source: Trigger[] = [], needsPack = false;
  let packStatus: ReturnType<typeof packNeed> | undefined, packDetail = '';
  const timbre = (i:number) => plan.pureVanilla ? voices[i].name : voiceName(i);
  el('layout').value = initial.layout;
  el('routing').value = initial.routing;
  el('support').value = initial.support;
  el('width').value = String(initial.width);
  let autoWidth = q.buildWidth === undefined;
  const scene = viewer(el('canvas'), el('marks'), pick, () => (el('follow').checked = false));
  const audio = player(
    ctx,
    () => original.checked ? bank : getOutput(),
    (b) => (el('space').checked ? scene.sound(b) : { gain: 1, pan: 0 }),
    display,
    onPlay,
    (err) => message(err.message),
    () => original.checked,
    q.samples,
    () => !original.checked && plan.sounds.soundScheme ? getVanilla() : undefined,
  );
  const show = mountShow(root, q, () => audio.position() ?? tick, follow, (next) => {
    if (state.p === q) update('更改演出锁定', () => (q.show = next));
  });
  function follow() {
    scene.follow(!show.active && audio.playing && el('follow').checked ? audio.position : undefined);
  }
  onPlay(false);
  function onPlay(on: boolean, start?: number) {
    // Centre the requested tick even while audio buffers are still decoding.
    scene.follow(
      !show.active && on && el('follow').checked ? () => audio.position() ?? start : undefined,
    );
    show.playback(on);
    el('play').innerHTML = ic(on ? 'pause' : 'play');
    el('play').dataset.tip = (on ? '暂停' : '播放') + ' · 空格';
    el('play').setAttribute('aria-label', on ? '暂停' : '播放');
  }
  const simple = () => root.classList.contains('simple');
  // One live region at a time: the first screen's, or the list's under 进阶.
  function message(text: string) {
    el(simple() ? 'summary-msg' : 'msg').textContent = text;
    el(simple() ? 'msg' : 'summary-msg').textContent = '';
  }
  function fold(open: boolean) {
    advanced = open;
    try {
      localStorage.setItem(advancedKey, open ? 'on' : 'off');
    } catch {}
    root.classList.toggle('simple', !open);
    el('more').setAttribute('aria-expanded', String(open));
    el('export').querySelector('span').textContent = open ? '导出' : '导出到游戏';
    el('delivered').hidden = open || !el('delivered').childElementCount;
    showPackNote();
    // The scene had no size while folded. Frame it once it is laid out.
    if (open) requestAnimationFrame(() => root.isConnected && plan && layer(true));
  }
  el('more').onclick = () => fold(!advanced);
  el('problems-open').onclick = () => {
    fold(true);
    requestAnimationFrame(() => el('issues').focus({ preventScroll: false }));
  };
  function display(t: number) {
    tick = t;
    show.draw();
    el('time').value = String(t);
    el('clock').textContent = fmt(t) + ' · ' + t + ' 刻';
    const group = groups.get(t) ?? [];
    scene.play(el('layer').value === 'all' ? group : group.filter(inLayer));
  }
  const clips = () => (q.cues ?? []).filter((c) => c.t >= from && c.t < options().end);
  function toggle() {
    if (audio.playing) {
      const paused = Math.floor((audio.position() ?? tick) * 2) / 2;
      audio.stop();
      if (show.active) display(paused);
    }
    else if (!el('play').disabled) audio.start(original.checked ? source : notes, tick >= end ? from : tick, end, plan.pureVanilla && !original.checked ? [] : clips(), cueBuffer);
  }
  function listening() {
    el('space').disabled = original.checked;
    el('play').disabled = el('time').disabled = el('back').disabled =
      original.checked ? original.disabled : result.disabled;
  }
  el('listen').onchange = () => {
    const playing = audio.playing;
    preferSource = original.checked;
    listening();
    seek(Math.floor(audio.position() ?? tick), playing);
  };
  scheme.onchange = () => {
    draftScheme = (scheme.value || undefined) as SoundScheme | undefined;
    showScheme();
    rebuild(true);
    if (needsPack) el('format').value = 'bundle';
  };
  el('format').addEventListener('change', showPackNote);
  legacyChoices.onchange = () => {
    const value = legacyChoices.querySelector<HTMLInputElement>('input:checked').value;
    const modes: Record<string, [CircuitOptions['range'], SoundMode]> = {
      legacy: [undefined, 'legacy'], vanilla: ['vanilla', 'legacy'],
      extended: ['extended', 'legacy'], heads: ['heads', 'legacy'],
      recordings: ['extended', 'recordings'], hybrid: ['extended', 'hybrid'],
      'recording-heads': ['heads', 'recordings'],
    };
    [draftRange, draftSoundMode] = modes[value];
    rebuild(true);
    if (needsPack) el('format').value='bundle';
  };
  const hideHeads = el('hide-heads');
  function showHeads() {
    scene.hideHeads(hideHeads.checked);
    el('closeup').hidden = !heads.length;
    el('closeup').disabled = hideHeads.checked;
  }
  hideHeads.onchange = showHeads;
  el('closeup').onclick = () => {
    const head = heads.find(h=>h.sound === selection?.sound) ?? heads[0];
    if (!head) return;
    if (show.active) el('show').click();
    if (el('layer').value !== 'all') { el('layer').value='all'; layer(); }
    locate(head);
    scene.closeUp(head);
  };
  release.onchange = () => {
    draftRelease = release.checked ? 'exact' : 'natural';
    rebuild(true);
  };
  el('play').onclick = toggle;
  el('follow').onchange = follow;
  function seek(t: number, restart: boolean) {
    audio.stop();
    display(t);
    if (restart && tick < end) toggle();
    else if (!show.active && el('follow').checked) scene.follow(tick);
  }
  el('time').oninput = () => seek(+el('time').value, audio.playing);
  el('back').onclick = () => seek(from, false);
  root.onkeydown = (e) => {
    if (
      e.code === 'Space' &&
      !e.repeat &&
      !simple() &&
      !el('play').disabled &&
      !(e.target as Element).closest('input,select,button,summary')
    ) {
      e.preventDefault();
      toggle();
    }
  };
  el('fit').onclick = () => scene.fit();
  el('top').onclick = () => scene.overhead();
  el('in').onclick = () => scene.zoom(1.4);
  el('out').onclick = () => scene.zoom(1 / 1.4);
  el('home').onclick = () => locate(plan.start);
  function inspect(b: Partial<Block>) {
    selection = b?.id === 'player_head' ? {...b,...b.sound} : b;
    scene.mark(b as Point);
    const replace = b && b.id === plan.support && !index.isBase(b);
    el('replace').hidden = !!b && !replace;
    el('replace').querySelector('span').textContent = replace
      ? '替换全部支撑与导电块'
      : '支撑与导电';
    activeLane?.classList.remove('on');
    activeLane =
      b && isNote(b)
        ? el('lanes').querySelector(`[data-lane="${index.line(b)}"][data-track="${b.r}"]`)
        : null;
    activeLane?.classList.add('on');
    activeLane?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    el('locate').hidden = !Number.isFinite(selection?.t);
    el('up').hidden = el('down').hidden = !b?.noteId;
    el('up').disabled = isNote(b ?? {}) && midi(b.k,b.i) === 127;
    el('down').disabled = isNote(b ?? {}) && midi(b.k,b.i) === 0;
    const info = el('info');
    if (!b) {
      info.title = '';
      info.textContent = plan.blocks.length
        ? `起点 ${coord(plan.start)}　·　启动延迟 ${plan.latency} 刻　·　复位 ${plan.reset} 刻`
        : '没有可建造的方块';
      return;
    }
    const eventLabel = !b.sound || b.sound.recording || plan.sounds.soundScheme || plan.range === 'vanilla'
      ? '' : ' · ' + soundId(b);
    const details = b.id === 'player_head'
      ? `${b.sound.t} 刻 · ${trackName(b.sound.r)} · ${timbre(b.sound.i)} · ${pitch(b.sound.k,b.sound.i)}` + eventLabel
      : isNote(b)
      ? `${b.t} 刻 · ${trackName(b.r)} · ${index.line(b) + 1} 线 · ${tuning(b, timbre(b.i))}` + eventLabel
      : index.isBase(b)
        ? plan.range==='heads' ? '可见底座 · 实际由头颅事件发声' : '乐器垫块 · 保留音色'
        : states(b);
    const allocation = b.sound && plan.sounds.soundScheme ? allocationDisplay(b.sound) : undefined;
    const source = allocation ? ' · ' + [allocation.actual, allocation.source].filter(Boolean).join(' · ')
      : b.sound && plan.range!=='vanilla'
      ? ' · 底座 '+label(baseId(b.sound.slot))+' · '+recordingLabel(q,b.sound) : '';
    info.textContent = (b.id ? label(b.id) : '位置') + '　' + coord(b) + '　' + details + source;
    if (allocation) {
      const detail = document.createElement('small');
      detail.className = 'eng-detail-text';
      detail.textContent = [allocation.detail, eventLabel ? '' : soundId(b), recordingLabel(q, b.sound)]
        .filter(Boolean).join(' · ');
      info.append(detail);
    }
    info.title = info.textContent;
  }
  function pick(b: Block) {
    inspect(b);
    if (b && (isNote(b) || b.id === 'player_head')) {
      display(selection.t);
      const note = isNote(b) ? b : groups.get(selection.t)?.find(n=>n.noteId===selection.noteId);
      const written = original.checked
        ? source.find(n => n.id === selection.noteId && n.t === selection.t)
          ?? source.find(n => n.id === selection.noteId)
        : undefined;
      audio.preview(original.checked ? written : note);
    }
  }
  function locate(b: Partial<Block>) {
    audio.stop();
    if (Number.isFinite(b.t)) display(clamp(b.t, from, end));
    if (!Number.isFinite(b.x)) {
      const note = b.noteId ? groups.get(b.t)?.find(n=>n.noteId===b.noteId) : groups.get(b.t)?.[0];
      if (!note && b.noteId) return toScore(b);
      b = note;
    }
    if (!b) return;
    if (!inLayer(b)) {
      el('layer').value = 'all';
      layer();
    }
    const target = b.id ? b : (plan.blocks.find((n) => coord(n) === coord(b)) ?? b);
    scene.focus(target as Point);
    pick(target as Block);
  }
  for (const step of [-1, 1]) {
    el(step === 1 ? 'up' : 'down').onclick = () => {
      const { noteId, t } = selection;
      if (!noteId) return;
      audio.stop();
      if (!modify(structuredClone({ tracks: q.tracks }), [noteId], 0, step))
        return message('目标位置已有音符，或超出可用音域。');
      update('在三维视图调音', () => modify(q, [noteId], 0, step));
      rebuild();
      const selected =
        notes.find((n) => n.noteId === noteId && n.t === t) ??
        notes.find((n) => n.noteId === noteId);
      if (selected) locate(selected);
      message('已同步修改谱面及该音符的补音，可在编辑器撤销。');
    };
  }
  el('locate').onclick = () => toScore(selection);
  function toScore(b:Partial<Block>) {
    locatePlaybackNote(b.r, b.t, b.noteId);
  }
  function inLayer(b: Partial<Point>) {
    const v = el('layer').value;
    return v === 'all' || (el('stack').checked ? b.y <= +v : b.y === +v);
  }
  function layer(initial = false) {
    const selector = el('layer');
    el('stack').disabled = selector.value === 'all';
    el('prev').disabled = selector.selectedIndex <= 0;
    el('next').disabled = selector.selectedIndex === selector.length - 1;
    const y = +selector.value,
      stack = el('stack').checked;
    visible =
      selector.value === 'all'
        ? plan.blocks
        : plan.blocks.filter((b) => (stack ? b.y <= y : b.y === y));
    scene.set(
      visible,
      selector.value === 'all' ? groups : noteIndex(visible).groups,
      initial,
      // A wide snake layout can fit all lanes without any actual bends.
      plan.layout === 'straight' || (!plan.rule && !plan.spatial && notes.every((b) => b.z <= plan.lanes[index.line(b)].z + 1)),
    );
    inspect(null);
    display(tick);
    page = 0;
    renderPanel();
  }
  el('layer').onchange = el('stack').onchange = () => layer();
  el('prev').onclick = () => {
    el('layer').selectedIndex--;
    layer();
  };
  el('next').onclick = () => {
    el('layer').selectedIndex++;
    layer();
  };

  function trackName(r: number) {
    return q.tracks[r]?.name || `音轨 ${r + 1}`;
  }
  function renderLanes() {
    const nav = el('lanes');
    nav.innerHTML = index.lanes
      .map(({ tracks, instruments, z, hits }, i) => {
        const timbres = instruments.map(timbre).join('、');
        return tracks
          .map((r) => {
            const name = trackName(r);
            return `<button data-lane="${i}" data-track="${r}" data-tip="${esc(name)} · ${plan.rule ? '局部' : ''}入口 Z = ${z} · ${hits} 次触发 · ${esc(timbres)}">
          <small>${i + 1} 线</small><span>${esc(name)}</span>${plan.routing === 'instrument' ? esc(timbres) : ''}
        </button>`;
          })
          .join('');
      })
      .join('');
    nav.onclick = (e) => {
      const button = (e.target as Element).closest('button');
      if (!button) return;
      const note = index.lanes[+button.dataset.lane].first.get(+button.dataset.track);
      if (note) locate(note);
    };
  }
  function renderIssues() {
    const box = el('issues');
    const events = new Map(plan.sounds.events.map(e => [e.noteId, e]));
    const tails = plan.issues.filter(b => b.code === 'recording-tail');
    const visible = plan.issues.filter(b => b.code !== 'recording-tail');
    if (tails.length) visible.push(tails[0]);
    box.hidden = !visible.length;
    box.replaceChildren(
      ...visible.slice(0,100).map((b) => {
        if (b.code === 'recording-tail') {
          const line = document.createElement('p');
          line.className = 'eng-info';
          line.textContent = `${tails.length} 个音的录音时长与谱面不同`;
          return line;
        }
        const point = [b.x, b.y, b.z].every(Number.isFinite);
        const entrance = !point && Number.isFinite(b.z);
        const pos = point ? coord(b) : entrance ? '入口 Z = ' + b.z : '';
        const general = b.code === 'pack' || b.code === 'target';
        const time = general ? '' : Number.isFinite(b.t) ? b.noteId ? (notes.length ? '定位' : '回到乐谱') : clock(b.t) : '';
        const item = document.createElement(pos || time ? 'button' : 'p');
        if (!general && Number.isFinite(b.t)) item.title = b.t + ' 刻';
        item.className = 'eng-' + b.level;
        const severity = { error: '错误', warning: '警告', info: '提示' }[b.level];
        const pitchProblem = pitchIssue(b, events.get(b.noteId));
        const reason = pitchProblem?.headline ??
          (b.code === 'timing-base' ? b.message.replace('按刻收音', releaseLabel) : b.message);
        const fix = !pitchProblem && 'fix' in b ? b.fix : '';
        item.textContent = [severity, reason, fix && !reason.includes(String(fix)) ? fix : '', time, pos]
          .filter(Boolean).join(' · ');
        if (pitchProblem?.detail) {
          const detail = document.createElement('small');
          detail.className = 'eng-detail-text';
          detail.textContent = pitchProblem.detail;
          item.append(detail);
        }
        if (pos || time) item.onclick = () => locate(entrance ? { ...plan.start, z: b.z } : b);
        return item;
      }),
    );
    if(visible.length>100) box.append('仅显示前 100 项，共 '+visible.length+' 项。');
    box.scrollTop = 0;
  }
  function icon(id: string) {
    return `<span class="eng-icon" data-block="${esc(id)}" role="img"></span>`;
  }
  function paintIcons() {
    for (const cell of el('list').querySelectorAll<HTMLElement>('[data-block]')) {
      const id = cell.dataset.block;
      const url = icons?.get(id);
      const head = id === 'player_head';
      const text = label(id) + (url ? head ? ' · 资源包贴图示意' : '' : icons ? head ? ' · 默认外观仅显示轮廓' : ' · 缺少原版材质' : ' · 读取中');
      cell.setAttribute('aria-label', text);
      cell.dataset.tip = text;
      if (url) {
        const img = new Image();
        img.alt = '';
        img.src = url;
        cell.replaceChildren(img);
      } else cell.textContent = icons ? head ? '轮廓' : '缺图' : '加载中';
    }
  }

  function tab(next: string) {
    panel = next;
    page = 0;
    renderPanel();
  }
  for (const b of root.querySelectorAll<HTMLButtonElement>('[data-panel]'))
    b.onclick = () => tab(b.dataset.panel);
  function renderPanel() {
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-panel]')) {
      b.classList.toggle('on', b.dataset.panel === panel);
      b.setAttribute('aria-pressed', String(b.dataset.panel === panel));
    }
    const sub = el('sub'),
      list = el('list'),
      pages = el('pages');
    if (panel === 'materials') {
      const counts = new Map<string, { b: Block; count: number }>();
      for (const b of visible) {
        if (!counts.has(b.id)) counts.set(b.id, { b, count: 0 });
        counts.get(b.id).count++;
      }
      const rows = [...counts.values()].sort((a, b) => b.count - a.count);
      sub.textContent =
        '当前视图 · ' + visible.length.toLocaleString() + ' 块　/　' + rows.length + ' 种';
      return populate(
        rows,
        ({ b, count }) =>
          `${icon(b.id)}<div>${esc(label(b.id))}<small>${esc(b.id)}</small></div><b>× ${count.toLocaleString()}</b>`,
        (row) => locate(row.b),
      );
    } else {
      const rows = el('layer').value === 'all' ? notes : noteIndex(visible).notes;
      sub.textContent = rows.length + ' 个音符盒 · 从新放置算起，点击试听';
      return populate(
        rows,
        (b) => {
          const base = baseId(b.sound?.slot ?? b.i);
          return `${icon(b.id)}${icon(base)}<div>${esc(tuning(b, timbre(b.i)))}
            <small>${esc(label(base))} · ${esc(trackName(b.r))}</small>
            ${b.sound?.recording ? `<small>${esc(recordingLabel(q, b.sound))}</small>` : ''}
            <small>${index.line(b) + 1} 线 · ${coord(b)}</small></div><b>${b.t} 刻</b>`;
        },
        (b) => locate(b),
      );
    }
    function populate<T>(rows: T[], describe: (row: T) => string, click: (row: T) => void) {
      const limit = 80,
        total = Math.ceil(rows.length / limit);
      page = clamp(page, 0, Math.max(0, total - 1));
      const slice = rows.slice(page * limit, page * limit + limit);
      list.innerHTML = slice.map((row) => '<button>' + describe(row) + '</button>').join('');
      paintIcons();
      list.scrollTop = 0;
      Array.from(list.querySelectorAll('button')).forEach(
        (b, i) => (b.onclick = () => click(slice[i])),
      );
      pages.hidden = total <= 1;
      if (total > 1) {
        pages.innerHTML = `<button>上一页</button>${page + 1} / ${total}<button>下一页</button>`;
        (pages.firstElementChild as HTMLButtonElement).disabled = page === 0;
        (pages.lastElementChild as HTMLButtonElement).disabled = page === total - 1;
        (pages.firstElementChild as HTMLButtonElement).onclick = () => {
          page--;
          renderPanel();
        };
        (pages.lastElementChild as HTMLButtonElement).onclick = () => {
          page++;
          renderPanel();
        };
      }
    }
  }
  function options(): CircuitOptions {
    const [start, end] = el('scope').value === 'range' ? range : [0, Infinity];
    return {
      start,
      end,
      mode: el('mode').value === 'natural' ? 'natural' : 'full',
      range: draftRange,
      soundMode: draftSoundMode,
      soundScheme: draftScheme ?? null,
      layout: el('layout').value === 'snake' ? 'snake' : 'straight',
      routing: el('routing').value as CircuitRouting,
      support: el('support').value,
      width: +el('width').value,
    };
  }
  function suggest(width = recommendedWidth(q, options())) {
    el('recommend').hidden = !!(q.buildRule || q.buildSpatial) || el('layout').value !== 'snake';
    el('recommend').textContent = '推荐 ' + width;
    if (autoWidth) el('width').value = String(width);
  }
  function saved(opts: CircuitOptions) {
    const settings = buildSettings(q, { width: q.buildWidth ?? initial.width });
    return (
      opts.support === settings.support &&
      draftVersion === q.gameVersion &&
      opts.range === q.buildRange &&
      opts.soundMode === (q.buildSoundMode ?? 'legacy') &&
      draftScheme === q.buildSoundScheme &&
      draftRelease === (q.buildRelease ?? 'natural') &&
      (!!(q.buildRule || q.buildSpatial) || (
        opts.layout === settings.layout &&
        (q.buildWidth === undefined ? autoWidth : opts.width === settings.width) &&
        opts.routing === settings.routing
      ))
    );
  }
  el('apply').onclick = async () => {
    const opts = options();
    if (state.p !== q || saved(opts) || el('apply').disabled) return;
    audio.stop();
    const versionChanged = draftVersion !== q.gameVersion;
    update('保存结构设置', () => {
      q.gameVersion = draftVersion;
      q.buildSupport = opts.support;
      q.buildRange = opts.range;
      q.buildSoundMode = opts.soundMode === 'legacy' ? undefined : opts.soundMode;
      setSoundScheme(q, draftScheme ?? null);
      q.buildRelease = draftRelease === 'exact' ? 'exact' : undefined;
      if (q.buildRule || q.buildSpatial) return;
      q.buildRouting = opts.routing;
      q.buildLayout = opts.layout;
      q.buildWidth = opts.width;
    });
    autoWidth = q.buildWidth === undefined;
    el('apply').disabled = saved(opts);
    message(saved(opts) ? '结构设置已写入工程，可回到乐谱撤销。' : '未能保存结构设置。');
    if (versionChanged && saved(opts)) {
      try {
        await loadBank(q.gameVersion, q.samples);
        if (state.p === q && draftVersion === q.gameVersion) {
          getOutput = outputBank(q,plan);
          target.dataset.tip = versionLabel(q);
        }
      } catch(error) { message(error.message); }
    }
  };
  el('library').onclick = () => {
    audio.stop();
    editSpatialLayout(q, options(), ({ rule, spatial }) => {
      if (state.p !== q || state.trial) return false;
      update(rule || spatial ? '应用自定义布局' : '恢复内置布局', () => {
        q.buildRule = rule;
        q.buildSpatial = spatial;
      });
      if (q.buildRule !== rule || q.buildSpatial !== spatial) return false;
      suggest();
      rebuild();
      message('布局已写入工程，可回到乐谱撤销。');
      return true;
    });
  };
  const download = el('download'),
    game = el('game');
  let downloading = false, draftVersion = q.gameVersion;
  const target = el('target');
  target.value = q.gameVersion ?? '';
  target.onchange = () => {
    if (state.p !== q || !target.value || downloading) return;
    draftVersion = target.value;
    rebuild();
  };
  game.onchange = () => (download.disabled = !game.value);
  download.onclick = () => {
    const version = draftVersion || game.value;
    if (version && !downloading) startDownload(version);
  };
  function startDownload(version: string) {
    const job = downloadAssets(version, 'refresh');
    if (!downloading) void followDownload(version, job);
    return job;
  }
  async function followDownload(version: string, job: ReturnType<typeof downloadAssets>) {
    const initial = draftVersion;
    const current = () =>
      root.isConnected && dlg.open && state.p === q && draftVersion === initial;
    downloading = target.disabled = game.disabled = download.disabled = true;
    job.subscribe((progress) => {
      if (current()) download.textContent = progressText(progress);
    });
    message('');
    try {
      await job.done;
      if (!current()) return;
      download.textContent = '正在读取材质…';
      audio.stop();
      const setting = !draftVersion;
      if (setting) draftVersion=version;
      if (setting) rebuild();
      else await textures(++generation);
      getOutput = outputBank(q,plan);
      getVanilla = outputBank(q,plan,true);
      if (!root.isConnected || !dlg.open || state.p !== q || q.gameVersion !== version) return;
      await loadBank(version, q.samples);
      if (state.p === q && q.gameVersion === version) target.dataset.tip = versionLabel(q);
    } catch (error) {
      if (current()) message('资源加载失败 · ' + error.message);
    } finally {
      downloading = target.disabled = game.disabled = download.disabled = false;
      download.textContent = draftVersion ? '从 Mojang 下载' : '预览版本并从 Mojang 下载';
    }
  }
  async function textures(id: number) {
    const version = draftVersion;
    const target = el('cache');
    download.hidden = game.hidden = true;
    target.textContent = plan.blocks.length ? '正在读取原版材质…' : '';
    const { images, missing } = await loadTextures(
      version,
      Object.keys(plan.materials).filter(id=>id!=='player_head'),
      (game, ids) => window.desktop.textures(game, ids),
      async (url) => {
        const img = new Image();
        img.src = url;
        await img.decode();
        return img;
      },
    );
    if (generation !== id || draftVersion !== version || state.p !== q || !root.isConnected)
      return;
    const surfaces = headTextures(images, version, heads);
    scene.textures(surfaces);
    icons = blockIcons(plan.blocks, surfaces);
    paintSupport(el('support'), icons.get(plan.support));
    paintIcons();
    el('texture').classList.toggle('eng-missing', !!missing.length);
    download.hidden = !missing.length;
    game.hidden = !missing.length || !!version;
    if (!downloading) {
      download.disabled = !version && !game.value;
      download.textContent = version ? '从 Mojang 下载' : '预览版本并从 Mojang 下载';
    }
    target.textContent = missing.length
      ? `缺少 ${missing.length} 种原版材质，仅显示缺失面的轮廓。也可到「文件 → 游戏版本」下载`
      : plan.blocks.length
        ? '原版材质 · ' + version
        : '';
    target.title = missing.map(label).join('、');
  }
  // 「原版可用 / 需资源包 / 几个音不响」和工程标题、轨头同一个判定。只导结构时提醒声音会不一样。
  const structureOnly = ['litematic', 'schem', 'mcfunction', 'nbt', 'json'];
  function showPackNote() {
    const note = el('pack-note');
    if (!packStatus) return;
    const { silent, label } = packStatus;
    note.classList.toggle('has-silent', !!silent.length);
    const bare = !silent.length && needsPack && !simple() && structureOnly.includes(el('format').value);
    note.innerHTML = ic(silent.length ? 'alert' : needsPack ? 'pack' : 'check', 14) + '<b>' + esc(label) + '</b> ' +
      esc(bare ? '这个格式只有结构，不含资源包，游戏里听起来会不一样。' : packDetail);
    if (silent.length) {
      note.insertAdjacentHTML('beforeend', ' <button type="button" id="eng-silent" class="light">定位</button>');
      el('silent').onclick = () => locatePlaybackNote(silent[0].r, silent[0].t, silent[0].noteId);
    }
    const [gpl] = licenseNotices(q);
    if (gpl) note.insertAdjacentHTML('beforeend', '<br>' + ic('alert', 14) + esc(gpl.message + '。' + gpl.fix));
    note.dataset.tip = packStatus.message;
    note.setAttribute('aria-label', label + '。' + (bare ? '这个格式只有结构，不含资源包' : packDetail) +
      (packStatus.reasons.length ? '　' + packStatus.reasons.map((r) => r.message).join('、') : ''));
  }
  function rebuild(keepView = false) {
    const previous = keepView ? selection : null;
    const level = el('layer').value;
    audio.stop();
    message('');
    const opts = options();
    el('layout').hidden = el('routing').hidden = !!(q.buildRule || q.buildSpatial);
    el('library').lastChild.textContent = q.buildSpatial ? '立体 · 布局库' : q.buildRule ? '平面 · 布局库' : '布局库';
    el('span').hidden = !!(q.buildRule || q.buildSpatial) || opts.layout !== 'snake';
    if (opts.layout === 'straight' && !el('width').validity.valid) {
      opts.width = q.buildWidth ?? 48;
      el('width').value = String(opts.width);
    }
    const preview = {...q,gameVersion:draftVersion,buildRange:opts.range,buildSoundMode:opts.soundMode,
      buildSoundScheme:draftScheme,
      buildRelease:draftRelease === 'exact' && (draftScheme || opts.soundMode !== 'legacy') ? 'exact' as const : undefined};
    plan = buildCircuit(preview, opts);
    // Invalid layout inputs can stop the build before sound planning.
    plan.sounds ??= { range: opts.range ?? 'vanilla', events: [], issues: [] };
    const { available, help } = releaseAvailability(plan);
    release.parentElement.hidden = !available;
    if (el('release-help').textContent !== help) el('release-help').textContent = help;
    target.value = draftVersion ?? '';
    target.dataset.tip = draftVersion === q.gameVersion ? versionLabel(q) : '预览 Java ' + draftVersion;
    const summary = rangeOutput(plan,preview,opts.end);
    needsPack = summary.pack;
    const packNotes = summary.affected.size;
    packStatus = packNeed(preview);
    packDetail = packStatus.silent.length
      ? packStatus.message.slice(packStatus.label.length + 1)
      : !needsPack
      ? '全部用游戏原声，玩家不用装资源包。'
      : packNotes
        ? '有 ' + packNotes.toLocaleString() + ' 个音需要资源包，玩家装上才能听全。'
        : '声音片段需要资源包，玩家装上才能听全。';
    showPackNote();
    const pack = el('format').querySelector<HTMLOptionElement>('option[value=pack]');
    pack.hidden = draftScheme ? !needsPack : plan.range === 'vanilla' || (opts.soundMode !== 'legacy' && !needsPack);
    if (pack.hidden && el('format').value === 'pack') el('format').value='bundle';
    if (!generation && needsPack) el('format').value='bundle';
    getOutput = outputBank(q,plan);
    getVanilla = outputBank(q,plan,true);
    heads = plan.blocks.filter(b=>b.id==='player_head');
    const canHideHeads = !!heads.length && hasHeadSkin(plan.gameVersion);
    hideHeads.closest('label').hidden = !canHideHeads;
    if (!canHideHeads) hideHeads.checked = false;
    showHeads();
    const raw = eventsFor({...q, buildSoundScheme:undefined},opts.start,opts.end,'full','recordings');
    source = typeof raw === 'string' ? [] : raw;
    show.bind(plan);
    paintSupport(el('support'));
    ({ notes, groups } = noteIndex(plan.blocks));
    const changed = notes.filter(n=>summary.affected.delete(n.noteId));
    let next = 0;
    el('changed').hidden = !changed.length;
    el('changed').onclick = () => {
      if (show.active) el('show').click();
      locate(changed[next++ % changed.length]);
    };
    index = laneIndex(plan, notes);
    renderLanes();
    from = opts.start;
    end = Math.max(from + plan.ticks, Math.min(opts.end, showPreviewEnd(q.show)), ...clips().map((c) => c.t + Math.ceil(c.duration * 10)));
    if (source.length) end = Math.max(end,source.at(-1).t+1);
    if (!keepView || tick < from || tick >= end)
      tick = state.cursor >= from && state.cursor < end ? Math.floor(state.cursor) : from;
    el('time').step = q.show ? '0.5' : '1';
    el('time').min = String(from);
    el('time').max = String(end);
    const bad = plan.issues.find((b) => b.level === 'error');
    el('home').disabled = !notes.length || !!bad;
    el('export').disabled = result.disabled = el('home').disabled || plan.sounds.issues.some(i=>i.code==='target');
    const blocking = plan.issues.filter((b) => b.level === 'error').length || plan.sounds.issues.filter((i) => i.code === 'target').length;
    el('problems').hidden = !el('export').disabled;
    el('problems').querySelector('span').textContent = blocking
      ? blocking + ' 个问题会影响导出'
      : '还没有能放进游戏的音符';
    el('problems-open').hidden = !blocking;
    original.disabled = !source.length && !clips().length;
    if(result.disabled || (preferSource && !original.disabled)) original.checked = true;
    else result.checked = true;
    listening();
    el('empty').hidden = !!plan.blocks.length;
    const blockedSound = bad?.noteId && plan.sounds.events.find(e => e.noteId === bad.noteId);
    el('empty').textContent = pitchIssue(bad, blockedSound)?.headline ?? bad?.message ?? '';
    const { x, y, z } = plan.size;
    el('count').hidden = !plan.blocks.length;
    el('count').textContent =
      `${x} × ${y} × ${z}　·　${plan.lanes.length} 条线　·　${plan.blocks.length.toLocaleString()} 块　·　${notes.length.toLocaleString()} 次触发` +
      (clips().length && !plan.pureVanilla ? ' · ' + clips().length + ' 段音频' : '');
    renderIssues();
    guideConstruction(root, {
      version:draftVersion,
      pack:needsPack,
      silent:packStatus.silent.length,
      heads:heads.length,
      issues:plan.issues.filter(issue=>issue.level==='error').map(issue=>issue.message),
    });
    el('apply').disabled = (!!bad && !plan.sounds.issues.includes(bad)) || saved(opts);
    el('layer').innerHTML =
      '<option value="all">全部层</option>' +
      [...new Set(plan.blocks.map((b) => b.y))]
        .sort((a, b) => a - b)
        .map((y) => `<option value="${y}">Y = ${y}</option>`)
        .join('');
    icons = null;
    scene.textures(new Map());
    textures(++generation);
    if (keepView && plan.blocks.length && [...el('layer').options].some(o=>o.value===level)) el('layer').value = level;
    layer(!keepView || !visible?.length);
    if (previous)
      inspect(
        plan.blocks.find((b) => b.x === previous.x && b.y === previous.y && b.z === previous.z),
      );
  }
  suggest(autoWidth ? initial.width : undefined);
  for (const id of ['scope', 'layout', 'mode', 'routing'])
    el(id).onchange = () => {
      suggest();
      rebuild();
    };
  el('width').oninput = () => (autoWidth = false);
  el('width').onchange = () => rebuild();
  el('recommend').onclick = () => {
    autoWidth = true;
    suggest();
    rebuild();
  };
  el('support').onclick = () => {
    audio.stop();
    openSupportMenu(
      root,
      draftVersion,
      el('support').value,
      (id) => {
        el('support').value = id;
        rebuild(true);
      },
      startDownload,
      () => (state.p === q && dlg.open && root.isConnected ? draftVersion : undefined),
    );
  };
  el('export').onclick = async () => {
    audio.stop();
    const format = simple() ? 'bundle' : el('format').value,
      current = plan,
      project = {...q, gameVersion:current.gameVersion, buildSoundScheme:current.sounds.soundScheme},
      button = el('export');
    button.disabled = true;
    message('正在生成文件…');
    try {
      let name = current.name,
        data: Uint8Array;
      let deliveryFiles: string[] = [];
      if (['bundle', 'nbt', 'litematic'].includes(format) && current.gameVersion)
        requireTarget(current, current.gameVersion);
      if (format === 'intro') {
        const intro = await exportIntro(current, project);
        name += '-片头音色.zip';
        data = intro.data;
        if (dlg.open && root.isConnected && plan === current)
          message((await output(name, data)) ? intro.message : '已取消片头导出');
        return;
      } else if (format === 'show') {
        const { files, play } = stagePack(project as unknown as StageProject, current.gameVersion);
        name += '-演出.zip';
        data = await window.desktop.zip(files);
        if (dlg.open && root.isConnected && plan === current)
          message((await output(name, data)) ? '已导出演出数据包。放进存档的 datapacks，在游戏里输入 /reload，再输入 ' + play + ' 播放。' : '已取消导出');
        return;
      } else if (format === 'bundle') {
        name += '-放进游戏.zip';
        data = await deliverProject(
          current,
          project,
          options().end,
          (files) => {
            if (Object.hasOwn(files, '使用说明.txt')) deliveryFiles = Object.keys(files);
            return window.desktop.zip(files);
          },
          (pack) => window.desktop.sample('export', pack),
          (plan,pack) => window.desktop.circuitPack(plan,pack),
          undefined,
          hideHeads.checked,
        );
      } else if (format === 'pack') {
        name += '-音色资源包.zip';
        data = await window.desktop.circuitPack(current, {
          name:current.name, gameVersion:current.gameVersion, samples:q.samples ?? [], cues:clips(),
          hideHeads:hideHeads.checked,
        });
      } else if (format === 'schem') {
        name += '.schem';
        data = await gzip(writeSchematic(current, current.gameVersion));
      } else if (format === 'mcfunction') {
        name += '.mcfunction';
        data = writePlacement(current, current.gameVersion);
      } else if (format === 'litematic') {
        name += '.litematic';
        data = await gzip(writeLitematic(current));
      } else if (format === 'nbt') {
        const result = await structures(writeStructures(current), (files) =>
          window.desktop.zip(files),
        );
        name += '.' + result.ext;
        data = result.data;
      } else if (format === 'json') {
        name = 'rsnote-plan.json';
        data = planJSON(planManifest(current, project, options()));
      } else {
        const materials = format === 'materials';
        name += materials ? '-材料.csv' : '-建造调音.csv';
        data = buildSheet(current, q, materials);
      }
      if (dlg.open && root.isConnected && plan === current) {
        const saved = await output(name, data);
        if (saved && format === 'bundle' && deliveryFiles.length) {
          guideExport({ version: current.gameVersion, files: deliveryFiles });
          // The folded panel turns into the three placement steps.
          el('delivered').innerHTML = '<b>放进存档</b>' + deliveryHelp({ version: current.gameVersion, files: deliveryFiles });
          el('delivered').hidden = !simple();
        }
        message(
          saved
            ? '已导出 ' +
                name +
                ((needsPack || (!current.pureVanilla && legacyAssets(q))) &&
                ['schem', 'mcfunction', 'nbt', 'litematic'].includes(format)
                  ? ' · 要同时导出音色、人声和演出，请选「放进游戏」。'
                  : '')
            : '已取消导出',
        );
      }
    } catch (err) {
      message(err.message);
    } finally {
      if (plan === current) button.disabled = false;
    }
  };
  dlg.addEventListener(
    'close',
    () => {
      generation++;
      audio.stop();
      show.close();
      scene.close();
      root.remove();
    },
    { once: true },
  );
  rebuild();
  const pending = activeDownload(q.gameVersion);
  if (pending) void followDownload(q.gameVersion, pending);
  if (simple()) el('export').focus();
  else el('canvas').focus();
}
