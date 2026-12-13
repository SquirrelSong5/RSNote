import { trackRows } from './groups.js';
import { listHeader, trackHead } from './tracks.js';
import { peaks, audioRef, playing } from './audio.js';
import { tint } from './instruments.js';
import { clipSpans, vis, fmt, heard, all, clamp } from '../domain/score.js';
import { $, btn, ic, $$, esc } from './dom.js';
import { length } from './history.js';
import { gridX, viewWidth, render, renderViewport } from './workspace.js';
import { state } from './session.js';
const rail = () => parseInt(getComputedStyle(document.documentElement).getPropertyValue('--rail'));
const x = (t) => t * state.z - state.scroll,
  tickAt = (e) => Math.max(0, Math.round((e.clientX - gridX() + state.scroll) / state.z)),
  bar = (t, w) => 'left:' + x(t) + 'px;width:' + w * state.z + 'px',
  endView = () =>
    Math.max(length() + 70, Math.ceil((state.scroll + viewWidth()) / state.z), state.cursor + 1);
function overview() {
  const cv = $('#navigator canvas'),
    w = cv.clientWidth,
    g = cv.getContext('2d');
  const span = viewWidth() / state.z;
  state.total = Math.max(150, length() + 10, state.scroll / state.z + span);
  cv.width = w;
  cv.height = 26;
  let f = w / state.total;
  const bands = Math.max(1, Math.min(12, state.p.tracks.length)),
    h = 22 / bands;
  for (const [i, r] of state.p.tracks.entries()) {
    g.globalAlpha = i === state.focus ? 1 : 0.63;
    for (const c of r.clips) {
      const spans = clipSpans(c);
      for (const n of c.ns)
        if (vis(c, n)) {
          g.fillStyle = tint(n.i);
          g.fillRect(
            n.t * f,
            2 + (i % bands) * h + (bands === 1 ? (24 - n.k) * 0.72 : 0),
            Math.max(1, f * ((spans.get(n.id) ?? 1) - 0.15)),
            bands === 1 ? 3 : Math.max(1, h - 0.6),
          );
        }
    }
  }
  g.globalAlpha = 1;
  if (peaks && !state.p.tracks.some((r) => r.clips.length)) {
    g.fillStyle = '#777';
    const len = audioRef.duration * 10,
      step = peaks.length / (len * f);
    for (let j = 0; j < len * f; j++) {
      let pk = 0;
      for (let i = Math.floor(j * step); i < (j + 1) * step; i += 3)
        pk = Math.max(pk, peaks[i] || 0);
      g.fillRect(j + state.p.shift * f, 13 - pk / 25, 1, pk / 12.5);
    }
  }
  for (const m of state.p.marks) {
    g.fillStyle = '#ddd';
    g.fillRect(m.t * f, 0, 1, 26);
  }
  $('#window').style.cssText =
    'width:' + Math.min(w, span * f) + 'px;left:' + (state.scroll / state.z) * f + 'px';
  $('#summary').innerHTML =
    btn('fit', ic('arrange', 15) + '全曲', '在编排中显示全曲') +
    '<span>' +
    fmt(!state.p.ref && !state.p.tracks.some((tr) => tr.clips.length) ? 0 : length()) +
    '</span>';
}
function head() {
  if (!state.p) return;
  $('#navigator i').style.left = Math.min(100, (100 * state.cursor) / state.total) + '%';
  const c = $('#clock');
  if (c) c.textContent = fmt(state.cursor);
  $$('.headLine').forEach((el) => (el.style.left = x(state.cursor) + 'px'));
  const pulse = playing ? Math.floor(state.cursor) : -1;
  const grid = $('#grid');
  if (grid && grid.dataset.pulse !== String(pulse)) {
    grid.dataset.pulse = pulse;
    $$('.sounding').forEach((n) => n.classList.remove('sounding'));
    if (playing)
      for (const tile of $$('#grid [data-n]')) {
        const delta = pulse - Number(tile.dataset.tick);
        if (delta < 0 || delta >= +tile.dataset.span || delta % Number(tile.dataset.step)) continue;
        tile.classList.add('sounding');
        $('[data-a="hear:' + tile.dataset.key + '"]')?.classList.add('sounding');
      }
  }
  const b = $('[data-a="play"]');
  if (b && b.dataset.play !== String(playing)) {
    b.dataset.play = playing;
    b.innerHTML = ic(playing ? 'pause' : 'play', 20);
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
function wave() {
  const w = viewWidth(),
    ratio = peaks.length / (audioRef.duration * 10);
  let d = '';
  for (let j = 0; j < w; j += 2) {
    const t = ((state.scroll + j) / state.z - state.p.shift) * ratio;
    if (t < 0 || t >= peaks.length) continue;
    let h = 0;
    for (let u = Math.floor(t); u < t + (2 * ratio) / state.z; u++) h = Math.max(h, peaks[u] || 0);
    h = Math.max(1, (h / 255) * 19);
    d += 'M' + j + ' ' + (20 - h) + 'v' + h * 2;
  }
  return (
    '<svg width="100%" height="40"><path d="' +
    d +
    '" stroke="currentColor" stroke-width="1.3"/></svg>'
  );
}
function axis() {
  const step = [5, 10, 20, 50, 100, 200, 500].find((v) => v * state.z >= 68) || 1000;
  let ticks = '',
    lines = '';
  for (let t = Math.ceil(state.scroll / state.z / step) * step; x(t) < viewWidth(); t += step)
    ticks += '<span style="left:' + x(t) + 'px">' + fmt(t) + '</span>';
  let interval = state.beat ? 600 / state.p.bpm : step,
    baseT = state.beat ? state.p.origin : 0;
  for (
    let j = Math.floor((state.scroll / state.z - baseT) / interval);
    x(baseT + j * interval) < viewWidth();
    j++
  ) {
    const t = baseT + j * interval;
    if (t >= 0)
      lines +=
        '<i class="line ' +
        (state.beat && j % state.p.meter ? 'faint' : '') +
        '" style="left:' +
        x(t) +
        'px"></i>';
  }
  const marks = state.p.marks
    .map(
      (m, i) =>
        '<button class="flag" data-mark="' +
        i +
        '" style="left:' +
        x(m.t) +
        'px">' +
        ic('flag', 13) +
        esc(m.name) +
        '</button>',
    )
    .join('');
  const lyrics = state.p.lyrics
    .map(([t, l], i) => {
      let next = state.p.lyrics[i + 1]?.[0] ?? t + 50;
      return x(next) < 0 || x(t) > viewWidth()
        ? ''
        : '<button class="lyric" data-a="lyric:' +
            i +
            '" data-tip="' +
            esc(l) +
            '" style="' +
            bar(t, next - t) +
            '">' +
            esc(l) +
            '</button>';
    })
    .join('');
  $('#axis').innerHTML =
    '<div class="tr ruler"><div class="rail">' +
    (state.writing ? '' : listHeader()) +
    btn('mark', ic('flag'), '在播放位置添加标记') +
    (state.p.ref || state.p.lyrics.length
      ? btn(
          'collapse',
          ic(state.collapsed ? 'plus' : 'minus'),
          state.collapsed ? '展开参考区' : '折叠参考区',
        )
      : '') +
    '</div><div class="strip" id="ruler" style="background-position:' +
    -state.scroll +
    'px bottom;--steps:' +
    (step * state.z) / 5 +
    'px">' +
    ticks +
    (state.loop
      ? '<b class="loop" style="' + bar(state.loop[0], state.loop[1] - state.loop[0]) + '"></b>'
      : '') +
    selBox() +
    '</div></div>' +
    (state.p.marks.length
      ? '<div class="tr"><div class="rail meta">标记</div><div class="strip labels">' +
        marks +
        selBox() +
        '</div></div>'
      : '') +
    (!state.collapsed && state.p.ref
      ? '<div class="tr reference"><div class="rail">' +
        (state.writing
          ? ''
          : '<span class="source-name">' +
            ic('wave', 16) +
            '<span>' +
            esc(state.p.ref.name || '原曲') +
            '</span></span>') +
        btn(
          'shift',
          state.writing ? ic('wave', 16) : (state.p.shift > 0 ? '+' : '') + state.p.shift + ' 刻',
          '参考音频偏移',
          'sub',
        ) +
        '</div><div class="strip wave" id="refwave" data-tip="单击定位 · 左右拖动对齐原曲">' +
        wave() +
        selBox() +
        '</div></div>'
      : '') +
    (!state.collapsed && state.p.lyrics.length
      ? '<div class="tr"><div class="rail meta">同步歌词</div><div class="strip labels">' +
        lyrics +
        selBox() +
        '</div></div>'
      : '');
  return lines;
}
function graphic(c, r, selected, clips) {
  if (x(c.b) < -2 || x(c.a) > viewWidth()) return '';
  const w = (c.b - c.a) * state.z,
    ns = c.ns.filter((n) => vis(c, n));
  const paths = new Map();
  const ks = ns.map((n) => n.k),
    low = ks.length ? Math.min(...ks) : 0,
    high = ks.length ? Math.max(...ks) : 0,
    mid = (low + high) / 2,
    scale = Math.min(2.8, 21 / Math.max(high - low, 1));
  const spans = clipSpans(c);
  for (const n of ns) {
    const color = selected.has(n.id) ? -1 : n.i;
    paths.set(
      color,
      (paths.get(color) || '') +
        'M' +
        ((n.t - c.a) * state.z + 1) +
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
    ' 个音符 · 双击编辑">' +
    '<svg viewBox="0 0 ' +
    w +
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
function arrange(lines) {
  const arr = $('#arrange'),
    old = arr.scrollTop;
  const source = state.before && state.trial ? state.trial.s : state.p;
  const selected = new Set(state.selected),
    clips = new Set(state.sel);
  const html = trackRows(
    (head) =>
      '<div class="tr aux">' + head + '<div class="strip">' + lines + selBox() + '</div></div>',
    (tr, r) =>
      '<div class="tr lane ' +
      (r === state.focus ? 'focused ' : '') +
      (!heard(r, state.p) ? 'mutedTrack' : '') +
      '" data-r="' +
      r +
      '">' +
      trackHead(r) +
      '<div class="strip laneInner">' +
      lines +
      source.tracks[r].clips.map((c) => graphic(c, r, selected, clips)).join('') +
      selBox() +
      '</div></div>',
  );
  arr.innerHTML =
    html +
    (!all(state.p).length
      ? '<div class="empty" style="left:' +
        rail() +
        'px">' +
        ic('keys', 30) +
        '<p>写下音符后，就能在这里移动和复制乐句</p>' +
        btn('write', '去写音', '', 'light') +
        '</div>'
      : '');
  arr.scrollTop = old;
}
function scale(v, anchor) {
  if (anchor != null) state.followPlayhead = false;
  const ax = anchor ?? clamp(x(state.cursor), 0, viewWidth()),
    t = (ax + state.scroll) / state.z;
  state.z = clamp(Math.round(v * 10) / 10, state.writing ? 7 : 0.025, 64);
  state.scroll = Math.max(0, t * state.z - ax);
  render();
}
function pan(dx) {
  state.followPlayhead = false;
  state.scroll = clamp(state.scroll + dx, 0, Math.max(length() + 80, 1800) * state.z);
  renderViewport();
}

export { head, tickAt, x, scale, pan, selBox, rail, axis, arrange, overview };
