import { deliverProject } from '../domain/delivery.ts';
import { requireTarget, writePlacement, writeSchematic } from '../domain/schematic.ts';
import { openSupportMenu, paintSupport } from './support-menu.ts';
import {
  buildCircuit,
  recommendedWidth,
  writeLitematic,
  writeStructures,
} from '../domain/circuit.ts';
import { budgetSettings } from '../domain/optimize.ts';
import { baseId } from '../domain/circuit-check.ts';
import { voiceName } from './instruments.js';
import { fmt, clamp, modify } from '../domain/score.js';
import { dlg, esc, ic } from './dom.js';
import { state } from './session.js';
import { pause, ctx, bank, loadBank, cueBuffer } from './audio.js';
import { update } from './history.js';
import releases from '../domain/releases.json' with { type: 'json' };
import { chooseTrack, changeView, viewWidth } from './workspace.js';
import { D } from './media.js';
import { output } from './projects.js';
import { player } from './engineering-player.ts';
import { viewer, loadTextures, blockIcons } from './engineering-view.ts';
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
type Project = CircuitProject & {
  revision?: string;
  cues?: import('../domain/cues.ts').Cue[];
  stage?: unknown[];
  buildWidth?: number;
  buildLayout?: CircuitOptions['layout'];
  buildRouting?: CircuitRouting;
  buildSupport?: string;
  samples?: import('../domain/samples.ts').Sample[];
  tracks: { name: string }[];
};
type Control<K extends string> = K extends 'canvas' | 'marks'
  ? HTMLCanvasElement
  : K extends 'routing' | 'layer' | 'scope' | 'format' | 'game' | 'mode' | 'layout'
    ? HTMLSelectElement
    : K extends 'follow' | 'space' | 'stack' | 'time' | 'width'
      ? HTMLInputElement
      : K extends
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
function template(q: Project, range: [number, number]) {
  return `<section id="engineering" aria-label="结构编辑器">
    <div class="eng-head">
      <b>结构编辑器</b><span class="eng-title">${esc(q.name)}</span>
      <span class="fill"></span>
      <span class="muted" id="eng-version">${esc(versionLabel(q))}</span>
      <select id="eng-format" aria-label="导出格式">
        <option value="litematic">投影 · .litematic</option>
        <option value="bundle">交付包 · 结构与演出</option>
        <option value="schem">WorldEdit · .schem</option>
        <option value="mcfunction">放置函数 · .mcfunction</option>
        <option value="nbt">原版结构 · .nbt / .zip</option>
        <option value="json">蓝图 · rsnote-plan.json</option>
        <option value="materials">材料表 · .csv</option>
        <option value="tuning">建造与调音 · .csv</option>
      </select>
      <button id="eng-export" class="white">${ic('out')}导出</button>
      <button data-a="dismiss" aria-label="关闭">${ic('close')}</button>
    </div>
    <div class="eng-bar">
      <select id="eng-scope" aria-label="建造范围"><option value="all">全曲 · 可听轨</option>
        ${range ? `<option selected value="range">选区 · ${range[0]} 至 ${range[1]} 刻</option>` : ''}</select>
      <select id="eng-routing" aria-label="分线">
        <option value="track">按音轨分线</option><option value="compact">同刻复用</option>
        <option value="instrument">按音色分线</option><option value="group">按分组分线</option>
      </select>
      <select id="eng-layout" aria-label="布线"><option value="straight">直线布线</option><option value="snake">蛇形布线</option></select>
      <label id="eng-span" hidden>宽度 <input id="eng-width" type="number" required min="1" max="360000"></label>
      <button type="button" id="eng-recommend" data-tip="恢复推荐宽度，随分线、范围和延音调整"></button>
      <select id="eng-mode" aria-label="延音"><option value="full">保留补触发</option><option value="natural">仅自然音</option></select>
      <span class="fill"></span>
      <button id="eng-apply" class="light" data-tip="保存分线、布线、宽度和支撑材料，可在乐谱撤销">${ic('save')}保存到工程</button>
    </div>
    <div class="eng-body">
      <div class="eng-left">
        <nav id="eng-lanes" aria-label="音轨与线路"></nav>
        <div class="eng-scene">
          <canvas id="eng-canvas" tabindex="0" aria-label="三维结构 · 拖动旋转，右键平移，滚轮缩放，空格播放"></canvas>
          <canvas id="eng-marks" aria-hidden="true"></canvas>
          <div class="eng-tools">
            <button id="eng-fit">全景</button><button id="eng-top">俯视</button><button id="eng-home">起点</button>
            <button id="eng-out" aria-label="缩小">${ic('minus')}</button><button id="eng-in" aria-label="放大">${ic('plus')}</button>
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
          <label><input type="checkbox" role="switch" id="eng-space">空间试听</label>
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
  </section>`;
}

export function engineering() {
  if (!state.p || dlg.open) return;
  pause();
  const q: Project = state.p,
    range = state.range;
  dlg.innerHTML = template(q, range);
  dlg.showModal();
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
  if (q.cues?.length || q.stage?.length || q.samples?.length) el('format').value = 'bundle';
  const initial = budgetSettings(q, { start: range?.[0], end: range?.[1] });
  el('layout').value = initial.layout;
  el('routing').value = initial.routing;
  el('support').value = initial.support;
  el('width').value = String(initial.width);
  let autoWidth = q.buildWidth === undefined;
  const scene = viewer(el('canvas'), el('marks'), pick, () => (el('follow').checked = false));
  const audio = player(
    ctx,
    () => bank,
    (b) => (el('space').checked ? scene.sound(b) : { gain: 1, pan: 0 }),
    display,
    onPlay,
    (err) => message(err.message),
  );
  onPlay(false);
  function onPlay(on: boolean, start?: number) {
    // Centre the requested tick even while audio buffers are still decoding.
    scene.follow(on && el('follow').checked ? () => audio.position() ?? start : undefined);
    el('play').innerHTML = ic(on ? 'pause' : 'play');
    el('play').dataset.tip = (on ? '暂停' : '播放') + ' · 空格';
    el('play').setAttribute('aria-label', on ? '暂停' : '播放');
  }
  function message(text: string) {
    el('msg').textContent = text;
  }
  function display(t: number) {
    tick = t;
    el('time').value = String(t);
    el('clock').textContent = fmt(t) + ' · ' + t + ' 刻';
    const group = groups.get(t) ?? [];
    scene.play(el('layer').value === 'all' ? group : group.filter(inLayer));
  }
  const clips = () => (q.cues ?? []).filter((c) => c.t >= from && c.t < options().end);
  function toggle() {
    if (audio.playing) audio.stop();
    else if (notes.length) audio.start(notes, tick >= end ? from : tick, end, clips(), cueBuffer);
  }
  el('play').onclick = toggle;
  el('follow').onchange = () =>
    scene.follow(audio.playing && el('follow').checked ? audio.position : undefined);
  function seek(t: number, restart: boolean) {
    audio.stop();
    display(t);
    if (restart && tick < end) toggle();
    else if (el('follow').checked) scene.follow(tick);
  }
  el('time').oninput = () => seek(+el('time').value, audio.playing);
  el('back').onclick = () => seek(from, false);
  root.onkeydown = (e) => {
    if (
      e.code === 'Space' &&
      !e.repeat &&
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
    selection = b;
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
    el('locate').hidden = !Number.isFinite(b?.t);
    el('up').hidden = el('down').hidden = !b?.noteId;
    el('up').disabled = b?.k === 24;
    el('down').disabled = b?.k === 0;
    const info = el('info');
    if (!b) {
      info.title = '';
      info.textContent = plan.blocks.length
        ? `起点 ${coord(plan.start)}　·　启动延迟 ${plan.latency} 刻　·　复位 ${plan.reset} 刻`
        : '没有可建造的方块';
      return;
    }
    const details = isNote(b)
      ? `${b.t} 刻 · ${trackName(b.r)} · ${index.line(b) + 1} 线 · ${tuning(b, voiceName(b.i))}`
      : index.isBase(b)
        ? '乐器垫块 · 保留音色'
        : states(b);
    info.textContent = (b.id ? label(b.id) : '位置') + '　' + coord(b) + '　' + details;
    info.title = info.textContent;
  }
  function pick(b: Block) {
    inspect(b);
    if (b && isNote(b)) {
      display(b.t);
      audio.preview(b);
    }
  }
  function locate(b: Partial<Block>) {
    audio.stop();
    if (Number.isFinite(b.t)) display(clamp(b.t, from, end));
    if (!Number.isFinite(b.x)) b = groups.get(b.t)?.[0];
    if (!b) return;
    if (!inLayer(b)) {
      el('layer').value = 'all';
      layer();
    }
    const target = b.id ? b : (plan.blocks.find((n) => coord(n) === coord(b)) ?? b);
    scene.focus(target as Point);
    inspect(target);
    if (isNote(target)) audio.preview(target);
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
  el('locate').onclick = () => {
    const b = selection;
    dlg.close();
    if (q.tracks[b.r]) chooseTrack(b.r);
    state.scroll = Math.max(0, b.t * state.z - viewWidth() * 0.25);
    state.followPlayhead = true;
    changeView(true, b.t);
  };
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
      plan.layout === 'straight' || notes.every((b) => b.z <= plan.lanes[index.line(b)].z + 1),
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
        const timbres = instruments.map(voiceName).join('、');
        return tracks
          .map((r) => {
            const name = trackName(r);
            return `<button data-lane="${i}" data-track="${r}" data-tip="${esc(name)} · 入口 Z = ${z} · ${hits} 次触发 · ${esc(timbres)}">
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
    box.hidden = !plan.issues.length;
    box.replaceChildren(
      ...plan.issues.map((b) => {
        const point = [b.x, b.y, b.z].every(Number.isFinite);
        const entrance = !point && Number.isFinite(b.z);
        const pos = point ? coord(b) : entrance ? '入口 Z = ' + b.z : '';
        const time = Number.isFinite(b.t) ? b.t + ' 刻' : '';
        const item = document.createElement(pos || time ? 'button' : 'p');
        item.className = 'eng-' + b.level;
        const severity = { error: '错误', warning: '警告', info: '提示' }[b.level];
        item.textContent = [severity, b.message, time, pos].filter(Boolean).join(' · ');
        if (pos || time) item.onclick = () => locate(entrance ? { ...plan.start, z: b.z } : b);
        return item;
      }),
    );
    box.scrollTop = 0;
  }
  function icon(id: string) {
    return `<span class="eng-icon" data-block="${esc(id)}" role="img"></span>`;
  }
  function paintIcons() {
    for (const cell of el('list').querySelectorAll<HTMLElement>('[data-block]')) {
      const id = cell.dataset.block;
      const url = icons?.get(id);
      const text = label(id) + (url ? '' : icons ? ' · 缺少原版材质' : ' · 读取中');
      cell.setAttribute('aria-label', text);
      cell.dataset.tip = text;
      if (url) {
        const img = new Image();
        img.alt = '';
        img.src = url;
        cell.replaceChildren(img);
      } else cell.textContent = icons ? '缺图' : '加载中';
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
          const base = baseId(b.i);
          return `${icon(b.id)}${icon(base)}<div>${esc(tuning(b, voiceName(b.i)))}
            <small>${esc(label(base))} · ${esc(trackName(b.r))}</small>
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
      layout: el('layout').value === 'snake' ? 'snake' : 'straight',
      routing: el('routing').value as CircuitRouting,
      support: el('support').value,
      width: +el('width').value,
    };
  }
  function suggest(width = recommendedWidth(q, options())) {
    el('recommend').hidden = el('layout').value !== 'snake';
    el('recommend').textContent = '推荐 ' + width;
    if (autoWidth) el('width').value = String(width);
  }
  function saved(opts: CircuitOptions) {
    const settings = budgetSettings(q, { width: q.buildWidth ?? initial.width });
    return (
      opts.layout === settings.layout &&
      (q.buildWidth === undefined ? autoWidth : opts.width === settings.width) &&
      opts.routing === settings.routing &&
      opts.support === settings.support
    );
  }
  el('apply').onclick = () => {
    const opts = options();
    if (state.p !== q || saved(opts) || plan.issues.some((b) => b.level === 'error')) return;
    audio.stop();
    update('保存结构设置', () => {
      q.buildRouting = opts.routing;
      q.buildSupport = opts.support;
      q.buildLayout = opts.layout;
      q.buildWidth = opts.width;
    });
    autoWidth = q.buildWidth === undefined;
    el('apply').disabled = saved(opts);
    message(saved(opts) ? '结构设置已写入工程，可回到乐谱撤销。' : '未能保存结构设置。');
  };
  const download = el('download'),
    game = el('game');
  let downloading = false;
  game.onchange = () => (download.disabled = !game.value);
  download.onclick = async () => {
    if (downloading) return;
    const version = q.gameVersion || game.value;
    if (!version) return;
    downloading = game.disabled = download.disabled = true;
    download.textContent = '正在从 Mojang 下载…';
    message('');
    try {
      await window.desktop.assets('refresh', version);
      if (!root.isConnected || !dlg.open || state.p !== q) return;
      audio.stop();
      const setting = !q.gameVersion;
      if (setting) update('游戏版本', () => (q.gameVersion = version));
      if (setting) rebuild();
      else await textures(++generation);
      await loadBank(version, q.samples);
      el('version').textContent = versionLabel(q);
    } catch (error) {
      message('资源加载失败 · ' + error.message);
    } finally {
      downloading = game.disabled = download.disabled = false;
      download.textContent = q.gameVersion ? '从 Mojang 下载' : '设置版本并从 Mojang 下载';
    }
  };
  async function textures(id: number) {
    const target = el('cache');
    download.hidden = game.hidden = true;
    target.textContent = plan.blocks.length ? '正在读取原版材质…' : '';
    const { images, missing } = await loadTextures(
      q.gameVersion,
      Object.keys(plan.materials),
      (game, ids) => window.desktop.textures(game, ids),
      async (url) => {
        const img = new Image();
        img.src = url;
        await img.decode();
        return img;
      },
    );
    if (generation !== id) return;
    scene.textures(images);
    icons = blockIcons(plan.blocks, images);
    paintSupport(el('support'), icons.get(plan.support));
    paintIcons();
    el('texture').classList.toggle('eng-missing', !!missing.length);
    download.hidden = !missing.length;
    game.hidden = !missing.length || !!q.gameVersion;
    if (!downloading) {
      download.disabled = !q.gameVersion && !game.value;
      download.textContent = q.gameVersion ? '从 Mojang 下载' : '设置版本并从 Mojang 下载';
    }
    target.textContent = missing.length
      ? `缺少 ${missing.length} 种原版材质，仅显示缺失面的轮廓。也可到「文件 → 游戏版本」下载`
      : plan.blocks.length
        ? '原版材质 · ' + q.gameVersion
        : '';
    target.title = missing.map(label).join('、');
  }
  function rebuild(keepView = false) {
    const previous = keepView ? selection : null;
    const level = el('layer').value;
    audio.stop();
    message('');
    const opts = options();
    el('span').hidden = opts.layout !== 'snake';
    if (opts.layout === 'straight' && !el('width').validity.valid) {
      opts.width = q.buildWidth ?? 48;
      el('width').value = String(opts.width);
    }
    plan = buildCircuit(q, opts);
    paintSupport(el('support'));
    ({ notes, groups } = noteIndex(plan.blocks));
    index = laneIndex(plan, notes);
    renderLanes();
    from = opts.start;
    end = Math.max(from + plan.ticks, ...clips().map((c) => c.t + Math.ceil(c.duration * 10)));
    if (!keepView || tick < from || tick >= end)
      tick = state.cursor >= from && state.cursor < end ? Math.floor(state.cursor) : from;
    el('time').min = String(from);
    el('time').max = String(end);
    const bad = plan.issues.find((b) => b.level === 'error');
    for (const id of ['play', 'time', 'back', 'home', 'export'] as const)
      el(id).disabled = !notes.length || !!bad;
    el('empty').hidden = !!plan.blocks.length;
    el('empty').textContent = bad?.message ?? '';
    const { x, y, z } = plan.size;
    el('count').hidden = !plan.blocks.length;
    el('count').textContent =
      `${x} × ${y} × ${z}　·　${plan.lanes.length} 条线　·　${plan.blocks.length.toLocaleString()} 块　·　${notes.length.toLocaleString()} 次触发` +
      (clips().length ? ' · ' + clips().length + ' 段音频' : '');
    renderIssues();
    el('apply').disabled = !!bad || saved(opts);
    el('layer').innerHTML =
      '<option value="all">全部层</option>' +
      [...new Set(plan.blocks.map((b) => b.y))]
        .sort((a, b) => a - b)
        .map((y) => `<option value="${y}">Y = ${y}</option>`)
        .join('');
    icons = null;
    scene.textures(new Map());
    textures(++generation);
    if (keepView && plan.blocks.length) el('layer').value = level;
    layer(!keepView);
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
      q.gameVersion,
      el('support').value,
      (id) => {
        el('support').value = id;
        rebuild(true);
      },
      () => download.click(),
    );
  };
  el('export').onclick = async () => {
    audio.stop();
    const format = el('format').value,
      current = plan,
      button = el('export');
    button.disabled = true;
    message('正在生成文件…');
    try {
      let name = current.name,
        data: Uint8Array;
      if (['bundle', 'nbt', 'litematic'].includes(format) && q.gameVersion)
        requireTarget(current, q.gameVersion);
      if (format === 'bundle') {
        name += '-交付包.zip';
        data = await deliverProject(
          current,
          q,
          options().end,
          (files) => window.desktop.zip(files),
          (pack) => window.desktop.sample('export', pack),
        );
      } else if (format === 'schem') {
        name += '.schem';
        data = await gzip(writeSchematic(current, q.gameVersion));
      } else if (format === 'mcfunction') {
        name += '.mcfunction';
        data = writePlacement(current, q.gameVersion);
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
        data = planJSON(planManifest(current, q, options()));
      } else {
        const materials = format === 'materials';
        name += materials ? '-材料.csv' : '-建造调音.csv';
        data = buildSheet(current, q, materials);
      }
      if (dlg.open && root.isConnected && plan === current)
        message(
          (await output(name, data))
            ? '已导出 ' +
                name +
                ((q.samples?.length || q.cues?.length || q.stage?.length) &&
                ['schem', 'mcfunction', 'nbt', 'litematic'].includes(format)
                  ? ' · 要同时导出音色、人声和演出，请选交付包。'
                  : '')
            : '已取消导出',
        );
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
      scene.close();
      root.remove();
    },
    { once: true },
  );
  rebuild();
  el('canvas').focus();
}
