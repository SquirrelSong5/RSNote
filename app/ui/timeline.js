import { trackColor } from './roll-tracks.ts';
import { lightNotes } from './roll.ts';
import { rollPalette } from './roll-canvas.ts';
import { lightBases } from './track-bases.ts';
import { cueRows, bindCues } from './cues.ts';
import { listHeader, referenceHead } from './tracks.js';
import { peaks, audioRef, playing } from './audio.js';
import { tint } from './instruments.js';
import { clipSpans, vis, fmt, clamp } from '../domain/score.js';
import { changeZoom, rulerStep } from './time-zoom.ts';
import { $, $$, btn, ic, esc } from './dom.js';
import { timelineLength as length } from './history.js';
import { mountEffects } from './effects.ts';
import { barNumbers, metadata, timeGrid } from './timeline-layout.ts';
import { gridX, viewWidth, renderViewport } from './workspace.js';
import { dragging } from './timeline-drag.ts';
import { state } from './session.js';
const rail = () => parseInt(getComputedStyle(document.documentElement).getPropertyValue('--rail'));
const x = (t) => t * state.z - state.scroll,
  tickAt = (e) => Math.max(0, Math.round((e.clientX - gridX() + state.scroll) / state.z)),
  bar = (t, w) => 'left:' + x(t) + 'px;width:' + w * state.z + 'px',
  endView = () =>
    Math.max(length() + 70, Math.ceil((state.scroll + viewWidth()) / state.z), state.cursor + 1);
let overviewCache;
export const forgetOverview = () => {
  overviewCache = undefined;
};
function overview() {
  const cv = $('#navigator canvas'),
    w = cv.clientWidth,
    g = cv.getContext('2d');
  const span = viewWidth() / state.z;
  const events = state.p.stage ?? [];
  const hasAudio =
    state.p.ref || state.p.show?.layers.length || state.p.cues?.length || state.p.tracks.some((tr) => tr.clips.length);
  const end = events.reduce((last, e) => Math.max(last, e.t + 1), hasAudio ? length() : 0);
  state.total = Math.max(150, end + 10, state.scroll / state.z + span);
  const f = w / state.total;
  $('#window').style.cssText =
    'width:' + Math.min(w, span * f) + 'px;left:' + (state.scroll / state.z) * f + 'px';
  const { rest } = rollPalette(cv);
  const key = [cv, w, state.total, state.p, state.p.revision, state.p.tracks, state.focus, state.gallery, end, rest];
  if (key.every((v, i) => overviewCache?.[i] === v)) return;
  overviewCache = key;
  cv.width = w;
  cv.height = 26;
  const bands = Math.max(1, Math.min(12, state.p.tracks.length)),
    h = 22 / bands;
  for (const [i, r] of state.p.tracks.entries()) {
    const tone = state.gallery || i === state.focus ? trackColor(i) : rest;
    for (const c of r.clips) {
      const spans = clipSpans(c);
      for (const n of c.ns)
        if (vis(c, n)) {
          g.fillStyle = tone;
          g.fillRect(
            n.t * f,
            2 + (i % bands) * h + (bands === 1 ? (24 - n.k) * 0.72 : 0),
            Math.max(1, f * ((spans.get(n.id) ?? 1) - 0.15)),
            bands === 1 ? 3 : Math.max(1, h - 0.6),
          );
        }
    }
  }
  if (peaks && !state.p.tracks.some((r) => r.clips.length)) {
    g.fillStyle = '#777';
    const len = audioRef.duration * 10,
      step = peaks.length / (len * f);
    const shift = state.p.shift * f;
    // Crop negative reference offsets before scanning peaks in the navigator.
    for (let j = Math.max(0, Math.floor(-shift)); j < Math.min(len * f, w - shift); j++) {
      let pk = 0;
      const stop = Math.min(peaks.length, (j + 1) * step);
      for (let i = Math.floor(j * step); i < stop; i += 3)
        pk = Math.max(pk, peaks[i] || 0);
      g.fillRect(j + state.p.shift * f, 13 - pk / 25, 1, pk / 12.5);
    }
  }
  for (const m of state.p.marks) {
    g.fillStyle = '#ddd';
    g.fillRect(m.t * f, 0, 1, 26);
  }
  g.fillStyle = '#d49332';
  for (const event of events) g.fillRect(event.t * f, 0, 3, 5);
  $('#summary').innerHTML =
    btn('fit', ic('arrange', 15) + '全曲', '在编排中显示全曲', 'tool-btn') + '<span>' + fmt(end) + '</span>';
}
function head() {
  if (!state.p) return;
  $('#navigator i').style.left = Math.min(100, (100 * state.cursor) / state.total) + '%';
  const c = $('#clock');
  if (c) c.textContent = fmt(state.cursor);
  for (const el of $$('.headLine')) el.style.left = x(state.cursor) + 'px';
  if (state.writing) lightNotes();
  lightBases();
  const b = $('[data-a="play"]');
  if (b && b.dataset.play !== String(playing)) {
    b.dataset.play = playing;
    b.innerHTML = ic(playing ? 'pause' : 'play', 20);
    b.setAttribute('aria-label', playing ? '暂停' : '播放');
    b.dataset.tip = b.getAttribute('aria-label') + ' · 空格';
  }
}
function selBox() {
  return (
    (state.range
      ? '<i class="region" style="' +
        bar(state.range[0], state.range[1] - state.range[0]) +
        '"></i>'
      : '') + '<i class="headLine"></i>'
  );
}
export function wavePath(shift) {
  const w = viewWidth(),
    ratio = peaks.length / (audioRef.duration * 10);
  let d = '';
  for (let j = 0; j < w; j += 2) {
    const t = ((state.scroll + j) / state.z - shift) * ratio;
    if (t < 0 || t >= peaks.length) continue;
    let h = 0;
    const end = Math.min(peaks.length, t + (2 * ratio) / state.z);
    for (let u = Math.floor(t); u < end; u++) h = Math.max(h, peaks[u] || 0);
    h = Math.max(1, (h / 255) * 19);
    d += 'M' + j + ' ' + (20 - h) + 'v' + h * 2;
  }
  return d;
}
function wave() {
  return (
    '<svg width="100%" height="40"><path d="' +
    wavePath(state.p.shift) +
    '" stroke="currentColor" stroke-width="1.3"/></svg>'
  );
}
function referenceRow(lines) {
  return (
    '<div class="tr lane reference">' +
    referenceHead() +
    '<div class="strip wave" id="refwave" data-tip="单击定位 · 左右拖动对齐原曲 · 右键更换原曲或分离声部">' +
    '<i class="reference-span" aria-hidden="true" style="' +
    bar(state.p.shift, audioRef.duration * 10) +
    '"></i>' +
    lines +
    wave() +
    selBox() +
    '</div></div>'
  );
}
function eventLabels(kind, width) {
  const flags = kind === 'flag';
  const events = [];
  // Marks can be inserted or dragged out of order. Keep their original edit indices.
  if (flags) {
    state.p.marks.forEach(({ t, name }, i) => {
      const left = x(t);
      if (left >= 0 && left < width) events.push({ t, name, i, left: Math.floor(left) });
    });
  } else {
    const rows = state.p.lyrics;
    rows.forEach(([t, name], i) => {
      const left = x(t);
      if (left >= width) return;
      const end = x(rows[i + 1]?.[0] ?? t + 50);
      if (left < 0 && end <= 0) return;
      events.push({ t, name, i, left: Math.max(0, Math.floor(left)), end });
    });
  }
  events.sort((a, b) => a.t - b.t);
  let html = '';
  for (let start = 0; start < events.length;) {
    const left = events[start].left;
    let next = start + 1;
    const spacing = events.length > width / 3 ? 8 : 1;
    while (next < events.length && events[next].left - left < spacing) next++;
    const end = events[next]?.left ?? Math.min(width, events[next - 1].end ?? width);
    const space = Math.max(1, end - left);
    const total = next - start;
    const count = total > 3 || spacing > 1 ? 1 : total;
    // Split coincident hit targets vertically instead of covering earlier events.
    for (let j = start; j < start + count; j++) {
      const { name, i } = events[j];
      const text = esc(name + (count < total ? '（共 ' + total + ' 项，放大查看）' : ''));
      const action = flags ? `data-mark="${i}"` : `data-a="lyric:${i}"`;
      const stack = count > 1 ? `top:${((j - start) * 100) / count}%;height:${100 / count}%;` : '';
      const style = `left:${left}px;--space:${space}px;${stack}`;
      const icon = flags && space >= 20 && count === 1 ? ic('flag', 13) : '';
      // Leave room for at least one full character and the ellipsis.
      const label = space >= (flags ? 52 : 36) && count === 1 ? `<span>${text}</span>` : '';
      html += `<button class="${kind}" ${action} data-tip="${text}" aria-label="${text}" style="${style}">${icon}${label}</button>`;
    }
    start = next;
  }
  return html;
}
let cueProject,
  cueScroll = 0;
function axis() {
  const stack = $('.cue-stack');
  if (cueProject !== state.p.id) {
    cueProject = state.p.id;
    cueScroll = 0;
  } else if (stack) cueScroll = stack.scrollTop;
  const width = viewWidth();
  const lines = timeGrid(width);
  $('#axis').innerHTML =
    '<div class="tr ruler"><div class="rail">' +
    listHeader() +
    '</div><div class="strip" id="ruler" data-tip="拖动选一段 · 右键添加标记"></div></div>' +
    (state.p.marks.length
      ? '<div class="tr" role="group" aria-label="标记" data-tip="双击空白处添加标记">' + metadata('标记', state.p.marks.length) + '<div class="strip labels">' +
        lines +
        eventLabels('flag', width) +
        selBox() +
        '</div></div>'
      : '') +
    (!state.collapsed && state.p.ref ? referenceRow(lines) : '') +
    (!state.collapsed && state.p.lyrics.length
      ? '<div class="tr" role="group" aria-label="同步歌词">' + metadata('同步歌词', state.p.lyrics.length) + '<div class="strip labels">' +
        '<i class="reference-span" aria-hidden="true" style="' +
        bar(state.p.lyrics[0][0], state.p.lyrics.at(-1)[0] + 50 - state.p.lyrics[0][0]) +
        '"></i>' +
        lines +
        eventLabels('lyric', width) +
        selBox() +
        '</div></div>'
      : '');
  if (!state.collapsed && state.p.cues?.length) {
    $('#axis').insertAdjacentHTML(
      'beforeend',
      '<div class="cue-stack">' + cueRows(lines, x, selBox()) + '</div>',
    );
    $('.cue-stack').scrollTop = cueScroll;
    bindCues($('#axis'));
  }
  if (!state.collapsed) mountEffects($('#axis'), lines, selBox(), x, width);
  ruler();
  drawn = { scroll: state.scroll, z: state.z };
  return lines;
}
function ruler() {
  const width = viewWidth(), step = rulerStep(state.z), el = $('#ruler');
  let ticks = barNumbers(width, x);
  for (let t = Math.ceil(state.scroll / state.z / step) * step; x(t) < width; t += step)
    ticks += '<span style="left:' + x(t) + 'px">' + fmt(t) + '</span>';
  el.style.backgroundPosition = -state.scroll + 'px bottom';
  el.style.setProperty('--steps', (step * state.z) / 5 + 'px');
  el.innerHTML = ticks + (state.loop ? '<b class="loop" style="' + bar(state.loop[0], state.loop[1] - state.loop[0]) + '"></b>' : '') + selBox() +
    (state.range ? ['a', 'b'].map((end, i) => '<i data-range-end="' + end + '" style="left:' + x(state.range[i]) + 'px"></i>').join('') : '');
}

// While the view moves, rows slide as they are. They are redrawn as often as
// their own cost allows, and once more when the movement ends.
let drawn = { scroll: 0, z: 0 };
let due = 0;
let settle;
/** @param {string} rows @param {() => void} redraw */
function follow(rows, redraw) {
  clearTimeout(settle);
  const strips = $$(rows);
  if (!strips.length) return;
  const now = performance.now();
  if (now >= due || dragging()) {
    redraw();
    for (const el of $$(rows)) slide(el, 0);
    drawn = { scroll: state.scroll, z: state.z };
    const cost = performance.now() - now;
    due = cost < 4 ? 0 : performance.now() + cost * 8;
    return;
  }
  if (drawn.z === state.z) for (const el of strips) slide(el, drawn.scroll - state.scroll);
  settle = setTimeout(function rest() {
    // Redrawing the rows would close an effect that is being edited.
    if ($('.fx-editor')) return void (settle = setTimeout(rest, 120));
    due = 0;
    if (state.p && !$('#studio').hidden) renderViewport();
  }, 120);
}
function slide(el, dx) {
  el.style.setProperty('--slide', dx + 'px');
}
/** Pan and zoom. Edits go through axis() and arrange(). */
function moveTime() {
  ruler();
  if (state.writing) {
    follow('#axis .tr:not(.ruler) .strip', () => {
      state.timeLines = axis();
    });
  } else {
    follow('#axis .tr:not(.ruler) .strip, #trackList .laneInner', () => {
      state.timeLines = axis();
      arrange(state.timeLines);
    });
  }
}
export function graphic(c, r, selected, clips, width, dx = 0) {
  const project = (t) => x(t) + dx;
  if (project(c.b) < -2 || project(c.a) > width) return '';
  const w = (c.b - c.a) * state.z,
    ns = c.ns.filter((n) => vis(c, n));
  const paths = new Map();
  // Avoid spreading large clips into a call with one argument per note.
  let low = ns[0]?.k ?? 0, high = low;
  for (const { k } of ns) {
    low = Math.min(low, k);
    high = Math.max(high, k);
  }
  const mid = (low + high) / 2,
    scale = Math.min(2.8, 21 / Math.max(high - low, 1));
  const spans = clipSpans(c);
  const columns = ns.length > width ? new Set() : null;
  const offset = Math.max(0, -project(c.a));
  const visible = Math.max(1, Math.min(w - offset, width - Math.max(0, project(c.a))));
  for (const n of ns) {
    const end = project(n.t + (spans.get(n.id) ?? 1));
    if (project(n.t) > width || end < 0) continue;
    const color = selected.has(n.id) ? -1 : n.i;
    if (columns) {
      const bucket = Math.floor(project(n.t)) * 8 + Math.floor(n.k / 7) + (color === -1 ? 4 : 0);
      if (columns.has(bucket)) continue;
      columns.add(bucket);
    }
    paths.set(
      color,
      (paths.get(color) || '') +
        'M' +
        ((n.t - c.a) * state.z + Math.min(1, state.z / 2)) +
        ' ' +
        (13.5 + (mid - n.k) * scale) +
        'h' +
        Math.max(1, state.z * (spans.get(n.id) ?? 1.9)),
    );
  }
  return (
    '<div class="clip ' +
    (clips.has(c.id) ? 'picked ' : '') +
    (state.edit === c.id ? 'editing' : '') +
    '" data-id="' +
    c.id +
    '" style="--tone:' +
    tint(paths.size === 1 ? ns[0].i : state.p.tracks[r].i) +
    ';' +
    bar(c.a, c.b - c.a) +
    '" data-tip="' +
    fmt(c.a) +
    ' – ' +
    fmt(c.b) +
    '　' +
    ns.length +
    ' 个音符 · 拖动整轨，Shift 拖单段，双击编辑">' +
    '<svg style="position:relative;left:' + offset + 'px;width:' + visible + 'px" viewBox="' + offset + ' 0 ' +
    visible +
    ' 27" preserveAspectRatio="none">' +
    Array.from(
      paths,
      ([i, path]) =>
        '<path d="' +
        path +
        '" vector-effect="non-scaling-stroke" stroke="' +
        (i === -1 ? 'currentColor' : tint(i)) +
        '" stroke-width="' +
        (i === -1 ? 4 : 2.6) +
        '"/>',
    ).join('') +
    '</svg>' +
    (w > 21 ? '<i data-edge="a"></i><i data-edge="b"></i>' : '') +
    '</div>'
  );
}
let filled = new Set();
/** Draws the clips of the lanes in view. The rest follow when scrolled to. */
function fillLanes() {
  const box = $('.trackRows');
  if (!box || state.writing) return;
  const source = state.before && state.trial ? state.trial.s : state.p;
  const selected = new Set(state.selected), clips = new Set(state.sel), width = viewWidth();
  const { top, bottom } = box.getBoundingClientRect();
  for (const lane of $$('#trackList .laneInner')) {
    const r = Number(lane.parentElement.dataset.r);
    if (filled.has(r)) continue;
    const at = lane.getBoundingClientRect();
    if (at.bottom < top - 200 || at.top > bottom + 200) continue;
    filled.add(r);
    lane.innerHTML = source.tracks[r].clips.map((c) => graphic(c, r, selected, clips, width)).join('');
  }
}
document.addEventListener('scroll', (e) => {
  if (e.target.classList?.contains('trackRows')) fillLanes();
}, true);
function arrange(lines) {
  const arr = $('#arrange');
  filled = new Set();
  fillLanes();
  arr.innerHTML =
    lines +
    selBox() +
    (!state.p.tracks.some((tr) => tr.clips.some((c) => c.ns.some((n) => vis(c, n)))) && !state.p.cues?.length
      ? '<div class="empty" style="left:0">' +
        ic('keys', 30) +
        '<p>写下音符后，就能在这里移动和复制乐句</p>' +
        btn('write', '去写音', '', 'light') +
        '</div>'
      : '');
}
function scale(v, anchor, navTick) {
  if (changeZoom(v, anchor, navTick)) renderViewport();
}
export function scrollTime(dx) {
  state.followPlayhead = false;
  const previous = state.scroll;
  state.scroll = clamp(state.scroll + dx, 0, Math.max(length() + 80, 1800) * state.z);
  return state.scroll !== previous;
}
function pan(dx) {
  scrollTime(dx);
  renderViewport();
}

export { moveTime, head, tickAt, x, scale, pan, selBox, rail, axis, arrange, overview };
