import {
  editStage,
  readStage,
  stageKinds,
  stagePack,
  stageVersions,
  type StageInput,
  type StageEvent,
  type StageProject,
  type StageKind,
} from '../domain/stage.ts';
import { clamp, fmt, heard, triggers } from '../domain/score.js';
import { state } from './session.js';
import { update } from './history.js';
import { optionTags } from './choices.js';
import { dlg, modal, tip, tool, esc } from './dom.js';
import type { ShowOutput } from '../domain/show-pack.ts';
import { pause } from './audio.js';
import { output } from './projects.js';

const width = 40;
const kinds = Object.keys(stageKinds) as StageKind[];
export function stageDialog() {
  if (!state.p || state.trial) return tip('请先打开工程并结束试改');
  const q: StageProject = state.p;
  let events: StageEvent[];
  try {
    events = readStage(q.stage);
  } catch (e) {
    return alert(e.message + '。请用 stage edit --events 修复并另存。');
  }
  pause();
  const layers = q.show?.layers.filter((l) => !l.hidden) ?? [];
  const showOptions =
    layers.length || q.lyrics.length
      ? `
  <details class="stage-layers"><summary>可选演出 · ${layers.length} 层 · Java 1.20.5 起</summary>
  <div class="btn-row"><label><input type="checkbox" class="stage-visual">加入演出图层</label>
  ${q.show?.views.length ? `<label>人物路径<select class="stage-seat">${optionTags(q.show.views.map((v) => [v.id, v.id]))}</select></label>` : ''}
  ${q.lyrics.length ? '<label><input type="checkbox" class="stage-lyrics">含歌词</label><label>歌词位置<input class="stage-pos" value="0,5,0"></label>' : ''}</div>
  <p>播放位置为结构原点。随行按选定路径烘焙，屏幕仅预览。粒子会自然消散。展示实体逐刻重建，忽略点色，灯光只改变自身亮度。外部函数仅限 CLI 显式启用。</p>
  <div class="stage-outputs">${layers
    .map(
      (l) =>
        `<label>${esc(l.id)}<select>${optionTags([
          ['dust', '彩色粒子'],
          ['display', '展示实体 · 玻璃'],
          ['light', '灯光 · 海晶灯'],
          ['skip', '仅预览'],
        ])}</select></label>`,
    )
    .join('')}</div></details>`
      : '';
  const cursor = clamp(Math.floor(state.cursor), 0, 359999);
  let start = 0,
    selected = -1;
  const hits = new Map<number, number>();
  const active = q.tracks.map((_, i) => heard(i, q));
  for (const n of triggers(q)) if (active[n.r] && n.a) hits.set(n.t, (hits.get(n.t) ?? 0) + 1);
  modal(
    '演出 · 红石事件轨道',
    `
 <div id="stage">
 <div class="btn-row">
 <button type="button" data-cmd="prev">前 4 秒</button>
 <button type="button" data-cmd="cursor">回到播放头</button>
 <button type="button" data-cmd="next">后 4 秒</button>
 <strong class="stage-time"></strong>
 <select aria-label="定位事件" class="stage-list"></select>
 </div>
 <div class="stage-grid" role="group" aria-label="舞台事件，方向键移动，回车或空格添加或选中"></div>
 <div class="btn-row">
 <label>红石刻<input type="number" min="0" max="359999" required value="${cursor}" class="stage-t"></label>
 <label>事件<select class="stage-kind">${optionTags(Object.entries(stageKinds))}</select></label>
 <label>强度<input type="number" min="1" max="15" required value="8" class="stage-level"></label>
 <button class="white" type="button" data-cmd="add">新增</button>
 <button class="light" type="button" data-cmd="set">更新选中</button>
 <button type="button" data-cmd="remove">删除</button>
 </div>
 <p>每格 0.1 秒，强度 1–15。点击空白格添加，拖动事件移拍。方向键移动焦点，回车或空格添加或选中。</p>
 ${showOptions}
 <div class="stage-export btn-row"><b>命令数据包 · 非纯红石</b>
 <label>Java<select class="stage-game"><option value="">选择版本</option>${optionTags(
   stageVersions.map((v) => [v, v]),
   q.gameVersion,
 )}</select></label>
 ${tool({ 'data-cmd': 'export' }, '导出 ZIP', { icon: 'out', cls: 'light' })}</div>
 <p>全服播放可听轨的音符盒与粒子灯效。脉冲输出到独立计分板，不放置方块。需命令权限，请先在备份世界测试。独立演出会播放音符盒和人声。自定义声音需另装工程资源包。配合实体线路请改用「放进游戏」导出的交付包。</p>
 <div class="stage-status" role="status"></div>
 </div>`,
  );
  const root: HTMLElement = dlg.querySelector('#stage');
  const get = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s),
    cmd = (k: string) => get<HTMLButtonElement>('[data-cmd="' + k + '"]');
  const grid = get('.stage-grid'),
    list = get<HTMLSelectElement>('.stage-list'),
    tick = get<HTMLInputElement>('.stage-t'),
    kind = get<HTMLSelectElement>('.stage-kind'),
    level = get<HTMLInputElement>('.stage-level'),
    game = get<HTMLSelectElement>('.stage-game');
  const status = (msg: string) => (get('.stage-status').textContent = msg);
  let tabCell: HTMLButtonElement;
  function setTabCell(cell: HTMLButtonElement) {
    if (tabCell === cell) return;
    if (tabCell) tabCell.tabIndex = -1;
    tabCell = cell;
    tabCell.tabIndex = 0;
  }
  function cellAt(t: number, row: string) {
    return grid.querySelector<HTMLButtonElement>(`[data-t="${t}"][data-kind="${row}"]`);
  }
  function draw(t: number, focusKind = tabCell?.dataset.kind ?? kinds[0]) {
    const focused = document.activeElement;
    start = clamp(Math.floor(t / width) * width, 0, 360000 - width);
    const range = Array.from({ length: width }, (_, i) => i + start);
    const row = (name: string, content: string) => '<b>' + name + '</b>' + content;
    const at = (t: number) => (t === cursor ? ' stage-now' : '');
    let html = row(
      '刻',
      range
        .map((t) => '<span class="stage-mark' + at(t) + '">' + (t % 5 ? '' : t) + '</span>')
        .join(''),
    );
    html += row(
      '音符盒',
      range
        .map(
          (t) =>
            '<span class="stage-hit' +
            at(t) +
            '" data-tip="' +
            t +
            ' 刻 · ' +
            (hits.get(t) ?? 0) +
            ' 次触发" style="--h:' +
            Math.min(100, (hits.get(t) ?? 0) * 20) +
            '%"></span>',
        )
        .join(''),
    );
    const positions = new Map(events.map((e, i) => [e.kind + e.t, i]));
    for (const k of kinds)
      html += row(
        stageKinds[k],
        range
          .map((t) => {
            const i = positions.get(k + t),
              e = events[i];
            const label = stageKinds[k] + ' · ' + t + ' 刻 · ' + (e ? '强度 ' + e.level : '添加');
            return `<button type="button" tabindex="-1" data-kind="${k}" data-t="${t}" data-index="${i ?? -1}" data-tip="${label}" aria-label="${label}" aria-pressed="${i === selected}" class="stage-cell${at(t)}" style="--h:${e ? 18 + e.level * 5 : 0}%"></button>`;
          })
          .join(''),
      );
    const inGrid = grid.contains(focused);
    grid.innerHTML = html;
    setTabCell(cellAt(t, focusKind) ?? grid.querySelector<HTMLButtonElement>('.stage-cell'));
    get('.stage-time').textContent = fmt(start) + ' – ' + fmt(start + width);
    cmd('prev').disabled = !start;
    cmd('next').disabled = start + width >= 360000;
    cmd('remove').disabled = cmd('set').disabled = selected < 0;
    cmd('add').className = selected < 0 ? 'white' : 'light';
    cmd('set').className = selected < 0 ? 'light' : 'white';
    list.value = String(selected);
    if (
      inGrid ||
      (focused instanceof HTMLButtonElement && root.contains(focused) && focused.disabled)
    )
      tabCell.focus();
  }
  function refresh() {
    list.innerHTML = optionTags([
      [-1, '全部事件 · ' + events.length],
      ...events.map((e, i) => [i, e.t + ' 刻 · ' + stageKinds[e.kind] + ' · 强度 ' + e.level]),
    ]);
  }
  function select(i: number) {
    selected = i;
    const e = events[i];
    if (e) {
      tick.valueAsNumber = e.t;
      kind.value = e.kind;
      level.valueAsNumber = e.level;
    }
    draw(e?.t ?? Number(tabCell.dataset.t), e?.kind);
  }
  function commit(i: number | null, e: StageInput | null) {
    try {
      if (state.p !== q || state.trial) throw Error('工程已切换，请重新打开演出');
      const next = editStage(events, i, e);
      update(e === null ? '删除舞台事件' : i === null ? '新增舞台事件' : '调整舞台事件', () => {
        q.stage = next;
      });
      if (q.stage !== next) throw Error('事件未写入');
      events = next;
      refresh();
      select(e ? events.findIndex((x) => x.kind === e.kind && x.t === e.t) : -1);
      status(e ? e.t + ' 刻 · ' + stageKinds[events[selected].kind] + '已写入工程' : '已删除事件');
    } catch (err) {
      status(err.message);
    }
  }
  const event = () => ({ t: tick.valueAsNumber, kind: kind.value, level: level.valueAsNumber });
  cmd('add').onclick = () => commit(null, event());
  cmd('set').onclick = () => commit(selected, event());
  cmd('remove').onclick = () => commit(selected, null);
  list.onchange = () => select(+list.value);
  cmd('prev').onclick = () => draw(start - width);
  cmd('next').onclick = () => draw(start + width);
  cmd('cursor').onclick = () => {
    tick.valueAsNumber = cursor;
    selected = -1;
    draw(cursor);
  };
  tick.oninput = () => {
    if (tick.validity.valid) draw(tick.valueAsNumber);
  };
  grid.addEventListener('focusin', (ev) => {
    if (ev.target instanceof HTMLButtonElement) setTabCell(ev.target);
  });
  grid.onkeydown = (ev) => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    let t = Number(tabCell.dataset.t);
    let row = kinds.indexOf(tabCell.dataset.kind as StageKind);
    switch (ev.key) {
      case 'ArrowLeft':
        t--;
        break;
      case 'ArrowRight':
        t++;
        break;
      case 'ArrowUp':
        row--;
        break;
      case 'ArrowDown':
        row++;
        break;
      default:
        return;
    }
    ev.preventDefault();
    if (t < 0 || t >= 360000 || !kinds[row]) return;
    if (t < start || t >= start + width) draw(t, kinds[row]);
    else cellAt(t, kinds[row]).focus();
  };
  grid.onclick = (ev) => {
    if (!(ev.target instanceof Element)) return;
    const cell = ev.target.closest<HTMLButtonElement>('.stage-cell');
    if (!cell) return;
    const { index, t, kind } = cell.dataset;
    if (+index >= 0) select(+index);
    else commit(null, { t: +t, kind, level: level.valueAsNumber });
  };
  grid.onpointerdown = (ev) => {
    if (!(ev.target instanceof Element)) return;
    const cell = ev.target.closest<HTMLButtonElement>('.stage-cell');
    if (!cell || ev.button !== 0 || +cell.dataset.index < 0) return;
    const i = +cell.dataset.index;
    cell.setPointerCapture(ev.pointerId);
    cell.onpointerup = (end) => {
      const target = document
        .elementFromPoint(end.clientX, end.clientY)
        ?.closest<HTMLButtonElement>('.stage-cell');
      if (target && target !== cell)
        commit(i, { ...events[i], t: +target.dataset.t, kind: target.dataset.kind });
    };
  };
  cmd('export').onclick = async () => {
    const button = cmd('export');
    button.disabled = true;
    try {
      const revision = q.revision;
      const show: ShowOutput = get<HTMLInputElement>('.stage-visual')?.checked
        ? {
            version: 1,
            seat: get<HTMLSelectElement>('.stage-seat')?.value,
            layers: Array.from(
              root.querySelectorAll<HTMLSelectElement>('.stage-outputs select'),
              (sel, i) => ({
                id: layers[i].id,
                kind: sel.value as ShowOutput['layers'][number]['kind'],
              }),
            ),
          }
        : undefined;
      if (get<HTMLInputElement>('.stage-lyrics')?.checked) {
        if (!show) throw Error('导出歌词请勾选加入演出图层');
        const parts = get<HTMLInputElement>('.stage-pos').value.split(',');
        if (parts.some((p) => !p.trim())) throw Error('请填写歌词位置 X,Y,Z');
        show.lyrics = parts.map(Number) as ShowOutput['lyrics'];
      }
      const {
        files,
        id,
        play,
        stop,
        notes,
        events: count,
        show: report,
      } = stagePack(q, game.value, { show });
      const data = await window.desktop.zip(files);
      if (!root.isConnected || !dlg.open) return;
      if (q !== state.p || q.revision !== revision) throw Error('工程已变更，请重新导出');
      if (!(await output(id + '.zip', data))) return status('已取消导出');
      status(
        `已导出 ${notes} 次触发、${count} 个事件。放入 datapacks 后 /reload。播放 ${play}　停止 ${stop}` +
          (report ? ` · 演出 ${report.commands} 条指令，${report.warnings.join(' ')}` : ''),
      );
    } catch (err) {
      status(err.message);
    } finally {
      button.disabled = false;
    }
  };
  refresh();
  draw(cursor);
}
