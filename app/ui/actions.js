import {toggleOverview,addMenu,newGroup,addTo,newMark} from './track-controls.ts';
import { toggleVisibility, toggleFocus, focusLabel } from './roll-tracks.ts';
import { effectsLaneShown, toggleEffectsLane } from './show-lanes.ts';
import { buildDetailsReady, buildDetailsShown, toggleBuildDetails } from './build-details.ts';
import { applyRailWidth, mountRailResize, railWidthReady } from './rail-width.ts';
import { toggleRange } from './roll-pitch.ts';
import { fitCommand, healthCommand } from './adapt-context.ts';
import { trackMenu, trackMenuKey } from './track-menu.ts';
import { aboutDialog, shortcutsDialog } from './help.ts';
import { feedbackDialog } from './feedback.ts';
import { editKey } from './edit-keys.ts';
import { alignRange } from '../domain/range-selection.js';
import { groupDialog, muteGroup, toggleGroup } from './groups.js';
import { settings, locateProject } from './preferences.js';
import { D } from './media.js';
import { versionDialog } from './versions.js';
import { assistantDialog } from './assistant.ts';
import { finishTrial, pickProposalOps } from './trial.js';
import { lengthMenuAtSelection, setLength } from './note-length.ts';
import { setVelocityLane, velocityLane, velocityReady } from './velocity-lane.ts';
import { soundPicker } from './picker.js';
import { brushMenu } from './brush-menu.ts';
import { nextSilent } from './playback-display.ts';
import { locatePlaybackNote } from './playback-locate.ts';
import { versionsDialog } from './project-history.ts';
import { viewWidth, render, renderViewport, changeView, ink } from './workspace.js';
import { prepareZoom } from './time-zoom.ts';
import { selectRange, pickClips, shiftClips, del, split, moveNotes } from './selection.js';
import { loadBank, pause, toggle, refreshAudio, mix, preview, seek } from './audio.js';
import { exportDlg, importFile } from './files.js';
import { update, undo, timelineLength as length, curr } from './history.js';
import { scale } from './timeline.js';
import { blank, clamp, pad } from '../domain/score.js';
import { createProject, enter, recover, home, save, autosave } from './projects.js';
import { sampleProject } from '../domain/sample.js';
import { showTriggers } from './triggers.js';
import { state } from './session.js';
import { $, btn, ic, pop, tip, dlg, promptText, modal, esc } from './dom.js';
import { drawLandscape } from './landscape.js';
import { stopShowcase } from './showcase.js';
import { guideDirectory, setupOnboarding } from './onboarding.ts';
$('#entries').innerHTML = [
  ['import', 'import', '还原一首曲子', 'MIDI、NBS 或歌曲录音'],
  ['open', 'open', '打开工程', 'Ctrl O'],
]
  .map(([a, i, l, k]) =>
    btn(a, ic(i, 20) + '<span>' + l + '</span><small>' + k + '</small>', '', 'entry'),
  )
  .join('');
const referenceCommand = ['reference', '原曲与歌词…'];
export function referenceMenu(trigger, x, y) {
  if (!state.p?.ref || state.trial) return;
  pop(
    x,
    y,
    [
      referenceCommand,
      null,
      ['stems', '分离声部'],
    ],
    trigger,
  );
}
function menus(j, el) {
  const save = window.desktop.platform === 'darwin' ? '⌘ S' : 'Ctrl S';
  // data-a="menu:N" keeps its meaning; 声音 is menu:4 but sits before 帮助.
  const items = [
    [
      ['import', '还原一首曲子…'],
      ['new', '新建空白工程', 'Ctrl N'],
      ['open', '打开工程', 'Ctrl O'],
      null,
      ['save', '保存工程文件', save],
      ['saveas', '另存为…', window.desktop.platform === 'darwin' ? '⌘ Shift S' : 'Ctrl Shift S'],
      ['versions', '历史版本…'],
      ['rename', '重命名'],
      ['locate', '打开工程所在文件夹'],
      null,
      ['engineering', '放进游戏…', '', !!state.trial],
      ['export', '导出试听音频或乐谱…'],
      ['community', '作品与分享…'],
      null,
      ['game', '游戏版本', state.p.gameVersion ?? '未设置'],
      ['settings', '设置', 'Ctrl ,'],
      ['home', '返回开始页'],
    ],
    [
      ['undo', '撤销', 'Ctrl Z', !state.historyList.length],
      ['redo', '重做', 'Ctrl Shift Z', !state.future.length],
      ['history', '历史记录'],
      null,
      ['dup', '复制片段', 'Ctrl D', !state.sel.length],
      ['split', '在播放头处拆分', 'S', !state.sel.length],
      ['del', '删除所选', 'Del', !state.sel.length && !state.selected.length],
      ['selectrange', '选择范围内的轨道与音符', '', !state.range],
      null,
      fitCommand,
      ['tempo', '速度和拍号…'],
      null,
      ['mark', '添加标记', 'M'],
      ['origin', '将播放位置设为第一拍'],
    ],
    [
      ['write', '写音'],
      ['arrange', '编排'],
      ['fit', '在编排中显示全曲'],
      null,
      ['isolate', focusLabel(), '', !state.writing || state.p.tracks.length < 2 || state.gallery],
      ['fxlane', effectsLaneShown() ? '隐藏特效轨' : '显示特效轨'],
      ['builddetails', buildDetailsShown() ? '隐藏建造细节' : '显示建造细节'],
      ['collapse', state.collapsed ? '显示参考区与特效' : '折叠参考区与特效'],
      null,
      ['beat', state.beat ? '时间线改用红石刻' : '时间线改用节拍'],
      ['pro', state.pro ? '隐藏调音次数' : '显示调音次数'],
      ['triggers', '这一刻敲了哪些音符盒'],
    ],
    [
      ['onboarding', '我想… · 新手引导'],
      ['help', '操作与快捷键'],
      ['feedback', '反馈问题'],
      null,
      ['patch', '让 AI 帮忙编曲或扒谱…'],
      ['proposal', '导入 AI 的修改建议…'],
      null,
      ['about', '关于 RSNote'],
    ],
    [
      ['playback-plan', '游戏声音…', '', !!state.trial],
      healthCommand,
      null,
      ['instrument:' + state.focus, '更换当前轨音色…'],
      ['samples', '录音详情…'],
      null,
      ['reference', '原曲与歌词…', '', !state.p.ref],
      ['stems', '分离原曲声部…', '', !state.p.ref],
    ],
  ][j];
  const rect = el.getBoundingClientRect();
  pop(rect.x, rect.bottom + 5, items, el);
}
function act(action, el) {
  if (!$('#home').hidden) stopShowcase();
  const [a, b] = action.split(':'),
    r = +b;
  if (
    state.trial &&
    ![
      'play',
      'mode',
      'trialops',
      'before',
      'after',
      'discard',
      'accept',
      'more',
      'less',
      'back',
      'dismiss',
      'hear',
      'pro',
      'mute',
      'solo',
      'large',
    ].includes(a)
  )
    return tip('请先采用或放弃当前试改');
  if(state.gallery&&state.writing&&['brush','pencil','pointer','del','dup','split','selectrange','rollRange','isolate'].includes(a))return tip('先选择音轨')
  switch (a) {
    case 'overview':return toggleOverview();
    case 'groupplus':return addMenu(r,el);
    case 'inGroup':return addTo(r);
    case 'below':return newGroup(r);
    case 'visibility':
      return toggleVisibility(r);
    case 'rollRange':
      return toggleRange();
    case 'isolate':
      return toggleFocus();
    case 'fxlane':
      return toggleEffectsLane();
    case 'builddetails':
      return toggleBuildDetails().then(render, (e) => tip(e.message));
    case 'engineering':
      return import('./engineering.ts').then((m) => m.engineering());
    case 'silent': {
      const note = nextSilent();
      return note && locatePlaybackNote(note.r, note.t, note.noteId);
    }
    case 'pack-status':
    case 'playback-plan':
    case 'playback-track':
      return import('./playback-plan.ts').then(({ playbackPlan }) =>
        playbackPlan(a === 'playback-track' ? 'track' : undefined));
    case 'referenceOptions': {
      const rect = el.getBoundingClientRect();
      return referenceMenu(el, rect.x, rect.bottom);
    }
    case 'stems':
      return import('./stems.ts').then((m) => m.stemsDialog());
    case 'adapt':
      return import('./adapt.ts').then((m) => m.adaptDialog(b));
    case 'samples':
      return import('./samples.ts').then((m) => m.samplesDialog());
    case 'cues':
      return import('./cues.ts').then((m) => m.cuesDialog(r, b === 'effect' ? 'effect' : 'vocal'));
    case 'stage':
      return import('./stage.ts').then((m) => m.stageDialog());
    case 'community':
      return import('./community.ts').then((m) => m.communityDialog());
    case 'triggers':
      return showTriggers();
    case 'game':
      pause();
      return versionDialog(
        state.p,
        async (version) => {
          await loadBank(version, state.p.samples);
          update('游戏版本', () => (state.p.gameVersion = version));
          tip('Java ' + version + ' · ' + Object.keys(D.bank ?? {}).length + ' 个原版音色');
        },
        false,
      );
    case 'new':
      return createProject({ ...blank(), buildSoundScheme: 'auto' });
    case 'sample': {
      const z = clamp(Math.floor((innerWidth - 310) / 120), 7, 24);
      // Same game sound setting as a new project, so the sample never opens on the legacy setting.
      return enter({ ...sampleProject(), gameVersion: '26.1.2', buildSoundScheme: 'auto' }, { z });
    }
    case 'recent':
      return recover(b);
    case 'home':
      return home();
    case 'open':
    case 'import':
      $('#file').value = '';
      $('#file').multiple = a === 'import';
      $('#file').oncancel = (e) => (e.target.multiple = false);
      $('#file').accept =
        a === 'open' ? '.rsn,.rsn.bak' : 'audio/*,.mp3,.wav,.flac,.ogg,.m4a,.aac,.opus,.webm,.mid,.midi,.nbs,.lrc';
      return $('#file').click();
    case 'menu':
      return menus(r, el);
    case 'dismiss':
      return dlg.close();
    case 'settings':
      return settings();
    case 'locate':
      return locateProject();
    case 'saveas':
      return save(true);
    case 'versions':
      return versionsDialog();
    case 'save':
      return save();
    case 'rename':
      return promptText('工程名称', state.p.name, (v) =>
        update('重命名工程', () => (state.p.name = v)),
      );
    case 'undo':
      return undo();
    case 'redo':
      return undo(true);
    case 'export':
      return exportDlg();
    case 'play':
      return toggle();
    case 'back':
      state.followPlayhead = true;
      state.cursor = state.loop?.[0] ?? 0;
      state.scroll = Math.max(0, state.cursor * state.z - 60);
      refreshAudio();
      break;
    case 'mode':
      state.autoReference = false;
      state.mode = b;
      mix();
      break;
    case 'loop':
      if (state.loop && (!state.range || state.loop.join() === state.range.join()))
        state.loop = null;
      else {
        state.loop = state.range ? [...state.range] : [0, length()];
        if (state.cursor >= state.loop[1] || state.cursor < state.loop[0])
          state.cursor = state.loop[0];
      }
      refreshAudio();
      break;
    case 'beat':
      state.beat = !state.beat;
      break;
    case 'tempo':
      return modal(
        '速度与拍号',
        '<label>每分钟拍数<input type="number" id="bpm" min="20" max="350" required value="' +
          state.p.bpm +
          '"></label><label>每小节拍数（四分音符）<input type="number" id="meter" min="2" max="8" required value="' +
          state.p.meter +
          '"></label><p>改变网格不移动已写入的音符。</p>',
        () =>
          update('调整节拍', () => {
            state.beat = true;
            state.p.bpm = +$('#bpm').value;
            state.p.meter = +$('#meter').value;
          }),
      );
    case 'origin':
      update('设定第一拍', () => {
        state.p.origin = b ? r : Math.round(state.cursor);
        state.beat = true;
      });
      return;
    case 'pro':
      state.pro = !state.pro;
      break;
    case 'mark':
      return newMark(b!==undefined ? r : Math.round(state.cursor));
    case 'markname':
      return promptText('标记名称', state.p.marks[r].name, (n) =>
        update('重命名标记', () => (state.p.marks[r].name = n)),
      );
    case 'markdel':
      return update('删除标记', () => state.p.marks.splice(r, 1));
    case 'collapse':
      state.collapsed = !state.collapsed;
      break;
    case 'shift':
      return modal(
        '对齐原曲',
        '<label>起点偏移 · 红石刻<input id="offset" required type="number" value="' +
          state.p.shift +
          '"></label><p>负值提前，正值推迟。也可以直接左右拖动波形。</p>',
        () => update('对齐原曲', () => (state.p.shift = +$('#offset').value)),
      );
    case 'lyric': {
      const a = Math.round(state.p.lyrics[r][0]),
        b = Math.round(state.p.lyrics[r + 1]?.[0] ?? a + 50);
      state.range = [a, Math.max(a + 1, b)];
      state.selected = [];
      state.sel = [];
      state.cursor = a;
      refreshAudio();
      break;
    }
    case 'clear':
      state.range = null;
      break;
    case 'alignrange':
      if (state.range) {
        state.range = alignRange(state.p, state.range);
        state.sel = [];
        state.selected = [];
        if (state.loop) {
          state.loop = [...state.range];
          state.cursor = state.loop[0];
          refreshAudio();
        }
      }
      break;
    case 'selectrange':
      pause();
      return selectRange();
    case 'more':
    case 'less':
      return scale(state.z * (a === 'more' ? 1.35 : 0.74));
    case 'fit':
      state.writing = false;
      state.gallery = true;
      state.selected = [];
      state.sel = [];
      prepareZoom(true);
      break;
    case 'reference':
      return import('./reference.ts').then((m) => m.referenceDialog());
    case 'group':
      return groupDialog();
    case 'groupedit':
      return groupDialog(r);
    case 'fold':
      toggleGroup(r);
      break;
    case 'groupmute':
      return muteGroup(r);
    case 'solo':
    case 'mute':
      if (!state.trial)
        return update(a === 'mute' ? '静音' : '独奏', () => {
          state.p.tracks[r][a] = !state.p.tracks[r][a];
        });
      state.p.tracks[r][a] = !state.p.tracks[r][a];
      refreshAudio();
      break;
    case 'instrument':
      return soundPicker('instrument', r);
    case 'brush':
      return brushMenu();
    case 'options':
      return trackMenu(r, el);
    case 'add':
      return soundPicker(a);
    case 'trackname':
      return promptText('音轨名称', curr().name, (v) =>
        update('重命名音轨', () => (curr().name = v)),
      );
    case 'droptrack':
      if (state.p.tracks.length > 1 && confirm('删除「' + curr().name + '」及其片段？'))
        update('删除音轨', () => {
          state.p.tracks.splice(state.focus, 1);
          state.focus = 0;
          state.sel = [];
          state.edit = null;
          state.selected = [];
          state.guide = -1;
        });
      return;
    case 'write':
      if (state.writing) return;
      return changeView(true);
    case 'arrange':
      if (!state.writing) return;
      return changeView(false);
    case 'cancel':
      state.selected = [];
      state.sel = [];
      state.range = null;
      state.tool = 'pen';
      break;
    case 'pencil':
    case 'pointer':
      if (!state.writing) changeView(true);
      state.tool = a === 'pencil' ? 'pen' : 'select';
      break;
    case 'hear':
      preview(ink(), r);
      return;
    case 'dup': {
      const list = pickClips();
      if (!list.length) return tip('请先选择片段');
      return shiftClips(
        Math.max(...list.map((o) => o.c.b)) - Math.min(...list.map((o) => o.c.a)),
        true,
      );
    }
    case 'length':
      return b ? setLength(b) : lengthMenuAtSelection();
    case 'velocity':
      return setVelocityLane({ shown: !velocityLane().velocityShown }, renderViewport).catch((e) => tip(e.message));
    case 'del':
      return del();
    case 'split':
      return split(b ? r : Math.round(state.cursor));
    case 'trialops':
      return pickProposalOps();
    case 'before':
    case 'after':
      state.before = a === 'before';
      mix();
      break;
    case 'accept':
    case 'discard':
      return finishTrial(a === 'accept');
    case 'history':
      return modal(
        '历史记录',
        state.historyList.length
          ? state.historyList
              .map((h, i) => '<p>' + pad(i + 1) + '　' + esc(h.label) + '</p>')
              .reverse()
              .join('')
          : '还没有修改。',
      );
    case 'proposal':
      $('#file').value = '';
      $('#file').accept = '.rsnp';
      return $('#file').click();
    case 'patch':
      return assistantDialog();
    case 'feedback':
      return feedbackDialog();
    case 'about':
      return aboutDialog(state.p.gameVersion);
    case 'help':
      return shortcutsDialog();
    case 'onboarding':
      return guideDirectory();
  }
  render();
  autosave();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-a]');
  if (!b) {
    if (e.target === dlg) dlg.close();
    return;
  }
  $('#popup').hidden = true;
  act(b.dataset.a, b);
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'file') {
    const files = Array.from(e.target.files);
    e.target.value = '';
    e.target.multiple = false;
    importFile(files);
  }
});
document.addEventListener('dblclick', (e) => {
  if (e.target.id === 'zoom') scale(0);
});
document.addEventListener('input', (e) => {
  if (e.target.id !== 'zoom') return;
  state.followPlayhead = false;
  scale(e.target.valueAsNumber);
});
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.target.isContentEditable) return;
  if ($('#studio').inert || dlg.open || e.target.closest('input,select,textarea')) return;
  let k = e.key.toLowerCase(),
    mod = e.ctrlKey || e.metaKey;
  if (mod && k === ',') {
    e.preventDefault();
    return act('settings');
  }
  if (mod && ['o', 'n'].includes(k)) {
    e.preventDefault();
    return act(k === 'o' ? 'open' : 'new');
  }
  if ($('#studio').hidden) return;
  if (trackMenuKey(e)) return;
  if ((k === 'contextmenu' || (k === 'f10' && e.shiftKey)) && state.writing && state.selected.length && !state.trial) {
    e.preventDefault();
    return act('length');
  }
  if (
    (k === 'enter' || k === ' ') &&
    e.target.closest('[data-a="brush"], [data-a="isolate"], .ruler [data-a="overview"], .reference button, #trackList .rail button, #transport button, #structure-launch button, [data-a="velocity"], #menus button')
  ) return;
  if (k === 'escape' && !$('#popup').hidden) {
    $('#popup').hidden = true;
    return;
  }
  if (k === ' ' && e.repeat) {
    e.preventDefault();
    return;
  }
  if (k.startsWith('arrow') && !state.trial) {
    e.preventDefault();
    let dt = k === 'arrowleft' ? -1 : k === 'arrowright' ? 1 : 0,
      dk = k === 'arrowup' ? 1 : k === 'arrowdown' ? -1 : 0;
    if (state.selected.length) moveNotes(dt, dk);
    else if (dt) seek(state.cursor + dt);
    return;
  }
  if (mod && !e.altKey && k === 's') {
    e.preventDefault();
    if (!e.repeat && !state.drag) act(e.shiftKey ? 'saveas' : 'save');
    return;
  }
  if (e.target.closest('.effects') && mod && ['a', 'c', 'x', 'v', 'd', 'k'].includes(k)) {
    e.preventDefault();
    return tip('请先回到音符或片段区域');
  }
  if (!mod && !e.altKey && !e.shiftKey && (k === 'home' || k === 'end')) {
    e.preventDefault();
    if (!state.drag && !state.trial) {
      const tick = k === 'home' ? 0 : length();
      state.scroll = Math.max(0, tick * state.z - viewWidth() + 60);
      seek(tick);
    }
    return;
  }
  if (mod && e.shiftKey && !e.altKey && k === 'a') {
    e.preventDefault();
    if (!state.drag) act('cancel');
    return;
  }
  if (!e.altKey && !e.shiftKey && (mod ? k === 'k' || k === 'l' : k === 'm')) {
    e.preventDefault();
    if (!e.repeat && !state.drag) act({ k: 'split', l: 'loop', m: 'mark' }[k]);
    return;
  }
  if(state.gallery&&state.writing&&(mod&&['a','x','c','v','d','k'].includes(k)||['delete','backspace','p','v','d'].includes(k))){e.preventDefault();return tip('先选择音轨')}
  if (editKey(e, k, mod)) return;
  let action = mod
    ? { z: e.shiftKey ? 'redo' : 'undo', y: 'redo', d: 'dup' }[k]
    : {
        ' ': 'play',
        d: 'length',
        l: 'loop',
        v: 'pointer',
        p: 'pencil',
        s: 'split',
        delete: 'del',
        backspace: 'del',
        enter: 'write',
        escape: 'cancel',
        '-': 'less',
        '=': 'more',
      }[k];
  if (action) {
    e.preventDefault();
    act(action);
  }
});
const redrawStudio = () => {
  if (state.p && !$('#studio').hidden) render();
};
let resized;
window.onresize = () => {
  applyRailWidth();
  if ($('#studio').hidden) return drawLandscape();
  render();
  // A canvas resized in this frame can stay blank until something draws again.
  clearTimeout(resized);
  resized = setTimeout(() => {
    if (state.p && !$('#studio').hidden) renderViewport(true);
  }, 120);
};
mountRailResize(redrawStudio);

document.ondragover = (e) => e.preventDefault();
document.ondrop = (e) => {
  e.preventDefault();
  if (!dlg.open) importFile(Array.from(e.dataTransfer.files));
};
setupOnboarding(act);
home();
buildDetailsReady.then(redrawStudio);
railWidthReady.then(redrawStudio);
velocityReady.then(redrawStudio);
document.addEventListener('lane-resize', () => renderViewport());

export { act };
