import { D } from './media.js';
import { versionDialog } from './versions.js';
import { assistantDialog } from './assistant.js';
import { startTrial, adjust, finishTrial } from './trial.js';
import { durationDialog } from './articulation.js';
import { soundPicker } from './picker.js';
import { openLibrary, applyTone, clearDrop } from './palette.js';
import { viewWidth, chooseTrack, render, changeView, ink } from './workspace.js';
import { selectRange, pickClips, shiftClips, del, split, moveNotes } from './selection.js';
import { loadBank, pause, toggle, refreshAudio, mix, preview, seek } from './audio.js';
import { exportDlg, importFile } from './files.js';
import { update, undo, length, curr } from './history.js';
import { rail, scale } from './timeline.js';
import { blank, sketch, clamp, fmt, pad } from '../domain/score.js';
import { createProject, enter, example, recover, home, save, autosave } from './projects.js';
import { state } from './session.js';
import { $, btn, ic, pop, tip, dlg, promptText, modal, esc } from './dom.js';
function art() {
  const cv = $('#landscape'),
    w = cv.clientWidth,
    h = cv.clientHeight;
  if (!w || !h) return;
  const d = devicePixelRatio;
  cv.width = w * d;
  cv.height = h * d;
  const g = cv.getContext('2d');
  g.scale(d, d);
  const wave = (x, i) =>
    h *
    (0.48 +
      0.075 * Math.sin(x * 6 + i * 0.32) -
      0.12 * Math.cos(x * 4.9 + 1 + i * 1.1) +
      0.025 * Math.sin(13 * x + i * 2) +
      0.016 * Math.sin(22 * x - i * 1.4) +
      0.007 * Math.cos(48 * x + i * 2) +
      i * 0.084);
  g.fillStyle = '#141414';
  g.fillRect(0, 0, w, h);
  let rad = Math.min(w, h) * 0.085,
    cx = 0.67 * w,
    cy = 0.29 * h;
  g.save();
  g.beginPath();
  g.arc(cx, cy, rad, 0, 7);
  g.clip();
  for (let i = 0; i < rad * 2; i += 2.4) {
    g.fillStyle = 'rgba(246,246,241,' + (0.96 - (i / (rad * 2)) * 0.32) + ')';
    g.fillRect(cx - rad, cy - rad + i, rad * 2, 2);
  }
  g.restore();
  for (let i = -1; i < 4; i++) {
    let inc = 5 + i * 0.45;
    for (let j = 0; j < w; j += inc) {
      const y = wave(j / w, i);
      g.fillStyle = '#141414';
      g.fillRect(j, y, inc + 0.6, h);
      for (let k = 0; k < 45; k++) {
        const opacity =
          (1 - k / 45) ** 2 * (0.58 + i * 0.1) * (0.72 + 0.25 * Math.cos(j / 28 + k * 0.18 + i));
        g.fillStyle = 'rgba(238,238,238,' + opacity + ')';
        g.fillRect(j, Math.round(y / inc) * inc + k * inc, inc - 1.4, inc - 1.5);
      }
    }
  }
}
$('#entries').innerHTML = [
  ['new', 'plus', '新建工程', 'Ctrl N'],
  ['import', 'import', '导入素材', '音频 / MIDI / NBS'],
  ['open', 'open', '打开工程', 'Ctrl O'],
  ['sketch', 'keys', '试写四轨小样', '月下小调 · 6 秒'],
]
  .map(([a, i, l, k]) =>
    btn(a, ic(i, 20) + '<span>' + l + '</span><small>' + k + '</small>', '', 'entry'),
  )
  .join('');
function menus(j, el) {
  const items = [
    [
      ['new', '新建工程', 'Ctrl N'],
      ['open', '打开工程', 'Ctrl O'],
      ['import', '导入音频、歌词或乐谱'],
      ['proposal', '导入外部修改…'],
      null,
      ['rename', '重命名'],
      ['game', '游戏版本', state.p.gameVersion ?? '未设置'],
      ['save', '保存工程文件', 'Ctrl S'],
      ['saveas', '另存为…'],
      ['export', '导出…'],
      null,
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
      null,
      ['selectrange', '选中本轨范围内的音符', '', !state.range],
      ['trial', '试改所选'],
      ['mark', '添加标记'],
      ['origin', '将播放位置设为第一拍'],
    ],
    [
      ['write', '写音'],
      ['arrange', '编排'],
      ['fit', '在编排中显示全曲'],
      ['pro', state.pro ? '隐藏调音次数' : '显示调音次数'],
      ['beat', '切换节拍 / 红石刻'],
      ['tempo', '速度和拍号'],
      state.p.ref || state.p.lyrics.length
        ? ['collapse', state.collapsed ? '显示参考区' : '折叠参考区']
        : null,
    ],
    [
      ['help', '操作与快捷键'],
      ['about', '关于 RSNote'],
      ['patch', '命令行与 Skill'],
    ],
  ][j];
  const rect = el.getBoundingClientRect();
  pop(rect.x, rect.bottom + 5, items);
}
function act(action, el) {
  const [a, b] = action.split(':'),
    r = +b;
  if (
    state.trial &&
    ![
      'play',
      'mode',
      'early',
      'late',
      'trialvoice',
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
  switch (a) {
    case 'game':
      pause();
      return versionDialog(
        state.p,
        async (version) => {
          await loadBank(version);
          update('游戏版本', () => (state.p.gameVersion = version));
          tip('Java ' + version + ' · ' + Object.keys(D.bank ?? {}).length + ' 个原版音色');
        },
        false,
      );
    case 'new':
      return createProject(blank());
    case 'demo':
    case 'sketch':
      return enter(sketch(), {
        guide: 1,
        z: clamp(Math.floor((innerWidth - rail() - 8) / 62), 8, 40),
      });
    case 'sample': {
      if (!D.notes.length) return tip('本地素材包未包含宿敌');
      const z = clamp(Math.floor((innerWidth - 310) / 120), 7, 24);
      return enter(example(), { z, cursor: 616, scroll: z * 600 });
    }
    case 'recent':
      return recover(b);
    case 'home':
      return home();
    case 'open':
    case 'import':
      $('#file').value = '';
      $('#file').accept =
        a === 'open' ? '.rsn,.rsn.bak' : 'audio/*,.mp3,.wav,.flac,.ogg,.m4a,.mid,.midi,.nbs,.lrc';
      return $('#file').click();
    case 'menu':
      return menus(r, el);
    case 'dismiss':
      return dlg.close();
    case 'saveas':
      return save(true);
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
      return promptText('添加标记 · ' + fmt(b ? r : state.cursor), '', (name) =>
        update('添加标记', () => state.p.marks.push({ t: b ? r : Math.round(state.cursor), name })),
      );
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
    case 'selectrange':
      return selectRange();
    case 'more':
    case 'less':
      return scale(state.z * (a === 'more' ? 1.35 : 0.74));
    case 'fit':
      state.writing = false;
      state.library = null;
      state.selected = [];
      state.sel = [];
      state.scroll = 0;
      state.z = clamp(viewWidth() / (length() + 5), 0.025, 40);
      break;
    case 'fold':
      state.fold = !state.fold;
      if (state.fold && curr().aux) chooseTrack(0);
      break;
    case 'auxmute': {
      const list = state.p.tracks.filter((t) => t.aux),
        m = list.every((t) => t.mute);
      list.forEach((t) => (t.mute = !m));
      refreshAudio();
      break;
    }
    case 'solo':
    case 'mute':
      state.p.tracks[r][a] = !state.p.tracks[r][a];
      refreshAudio();
      break;
    case 'instrument':
      return openLibrary(r);
    case 'brush':
      if (state.library == null) return openLibrary(state.focus);
    case 'libraryBack':
      state.library = null;
      render(true);
      return;
    case 'applyTone':
      return applyTone();
    case 'options': {
      const rect = el.getBoundingClientRect();
      chooseTrack(r);
      render();
      return pop(rect.x, rect.bottom, [
        ['trackname', '重命名音轨'],
        ['instrument:' + r, '更换整轨音色'],
        ['droptrack', '删除音轨', '', state.p.tracks.length === 1],
      ]);
    }
    case 'add':
    case 'notevoice':
    case 'trialvoice':
      return soundPicker(a);
    case 'trackname':
      return promptText('音轨名称', curr().name, (v) =>
        update('重命名音轨', () => (curr().name = v)),
      );
    case 'droptrack':
      if (state.p.tracks.length > 1 && confirm('删除「' + curr().name + '」及其片段？'))
        update('删除音轨', () => {
          state.p.tracks.splice(state.focus, 1);
          state.library = null;
          state.focus = 0;
          state.sel = [];
          state.edit = null;
          state.selected = [];
          state.guide = -1;
        });
      return;
    case 'write':
      if (state.writing && state.library == null) return;
      return changeView(true);
    case 'arrange':
      if (!state.writing) return;
      return changeView(false);
    case 'cancel':
      if (state.library != null) {
        state.library = null;
        render(true);
        return;
      }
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
    case 'duration':
      return durationDialog();
    case 'del':
      return del();
    case 'split':
      return split(b ? r : Math.round(state.cursor));
    case 'trial':
      return startTrial();
    case 'early':
    case 'late':
      return adjust(a === 'early' ? -1 : 1);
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
    case 'about':
      return modal(
        'RSNote 1.2',
        (D.bank ? '本地原版采样' : '内置合成试听 · 示意方块') +
          ' · Java 26.1.2 音符盒。草稿自动保存，关闭前会写盘。',
      );
    case 'help':
      return modal(
        '操作与快捷键',
        '<p>左侧选轨，点琴键试听，点右侧格子写音。每格为一红石刻（0.1 秒）。拖动音符可移位，右键删除。拖音符右边缘延长，拖回一格恢复自然发声。选一个音后按 D 或点底部「时长」设置延音、渐弱或轮奏，展开「实际触发」查看补音。V 框选，P 画笔，Esc 取消选择。</p><p>点画笔旁的音色试听，选好后直接写音。返回音轨时画笔恢复轨道默认音色。要更换整轨，点音色列表底部的按钮。拖到琴格只写一个音，拖到已有音符上只替换该音。点「添加音轨」可叠加新声部。M 静音，S 独奏，可组合使用。</p><p>切到「编排」移动片段，拖边缘裁剪或恢复。按住 Alt 拖动复制，Ctrl D 向后复制，S 在播放头拆分。双击片段返回写音。</p><p>空格播放，滚轮横移，Ctrl 加滚轮缩放。拖时间尺选段，L 循环，右键手动标记。试改后可切换试听改前与改后，采用或放弃。</p><p>草稿自动保存在本机，Ctrl S 保存工程文件。macOS 可用 ⌘ 代替 Ctrl。</p>',
      );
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
  if (e.target.id === 'ghost') {
    state.guide = +e.target.value;
    render();
    autosave();
  }
  if (e.target.id === 'file') {
    const file = e.target.files[0];
    e.target.value = '';
    importFile(file);
  }
  if (e.target.id === 'zoom') scale(+e.target.value);
});
document.addEventListener('keydown', (e) => {
  if ($('#studio').inert || dlg.open || e.target.matches('input,select,textarea')) return;
  let k = e.key.toLowerCase(),
    mod = e.ctrlKey || e.metaKey;
  if (mod && ['o', 'n'].includes(k)) {
    e.preventDefault();
    return act(k === 'o' ? 'open' : 'new');
  }
  if ($('#studio').hidden) return;
  if (state.drag?.kind === 'resizeNote') {
    e.preventDefault();
    if (k === 'escape') {
      state.drag = null;
      clearDrop();
      render();
    }
    return;
  }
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
  let action = mod
    ? { s: 'save', z: e.shiftKey ? 'redo' : 'undo', y: 'redo', d: 'dup' }[k]
    : {
        ' ': 'play',
        d: 'duration',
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
window.onresize = () => ($('#studio').hidden ? art() : render());

document.ondragover = (e) => e.preventDefault();
document.ondrop = (e) => {
  e.preventDefault();
  if (!dlg.open) importFile(e.dataTransfer.files[0]);
};
home();

export { act, art };
