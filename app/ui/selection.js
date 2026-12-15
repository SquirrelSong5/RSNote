import { preview } from './audio.js';
import { vis, free, uid, moveClip, splitGesture, modify } from '../domain/score.js';
import { update, snap } from './history.js';
import { render } from './workspace.js';
import { tip, modal, dlg, $, esc } from './dom.js';
import { rangeSelection } from '../domain/range-selection.js';
import { fmt } from '../domain/score.js';
import { state } from './session.js';
function selectRange() {
  if (!state.range) return tip('先在时间尺拖出试听范围');
  const range = [...state.range];
  modal(
    '选择轨道与音符',
    '<p>试听范围 ' +
      fmt(range[0]) +
      ' – ' +
      fmt(range[1]) +
      '</p>' +
      '<label>选择方式<select id="range-kind"><option value="notes">起音在范围内的完整音符</option><option value="clips">与范围相交的完整片段</option></select></label>' +
      '<p>只选在范围内起音的音符，保留完整尾音。选择完整片段时，也会包含片段内范围外的音符。</p>' +
      '<div class="range-buttons"><span>参与编辑的轨道</span><button type="button" id="range-every">全选</button><button type="button" id="range-none">清空</button></div>' +
      '<div class="range-tracks">' +
      state.p.tracks
        .map(
          (r, j) =>
            '<label class="choice-row"><input type="checkbox" data-range-track="' +
            j +
            '"><span>' +
            esc(r.name) +
            (r.mute ? ' · 静音' : '') +
            '</span><small data-range-count="' +
            j +
            '">未选择</small></label>',
        )
        .join('') +
      '</div><p id="range-total" aria-live="polite">请选择轨道</p>',
    () => {
      const rows = collect();
      const ids = rows.flatMap((r) => r.ids);
      if (!ids.length) {
        tip('请选择至少一个有可选音符的轨道');
        return false;
      }
      state.selected = $('#range-kind').value === 'clips' ? [] : ids;
      state.sel = rows.flatMap((r) => r.clips);
      render();
    },
    '确认选择',
  );
  function collect() {
    return rangeSelection(
      state.p,
      [...dlg.querySelectorAll('[data-range-track]:checked')].map((el) => +el.dataset.rangeTrack),
      range,
      $('#range-kind').value,
    );
  }

  const boxes = [...dlg.querySelectorAll('[data-range-track]')];
  function count() {
    const rows = rangeSelection(
      state.p,
      boxes.map((_, j) => j),
      range,
      $('#range-kind').value,
    );
    let tracks = 0,
      notes = 0;
    for (const row of rows) {
      const box = boxes[row.j];
      box.disabled = !row.ids.length;
      if (box.disabled) box.checked = false;
      if (box.checked) {
        tracks++;
        notes += row.ids.length;
      }
      dlg.querySelector('[data-range-count="' + row.j + '"]').textContent =
        row.ids.length + ' 个音' + (row.clips.length ? ' / ' + row.clips.length + ' 片段' : '');
    }
    dlg.querySelector('[type=submit]').disabled = !notes;
    $('#range-total').textContent = '已选 ' + tracks + ' 轨 · ' + notes + ' 个完整音符';
  }
  for (const id of ['every', 'none'])
    $('#range-' + id).onclick = () => {
      for (const box of boxes) box.checked = id === 'every' && !box.disabled;
      count();
    };
  dlg.querySelector('.dbody').onchange = count;
  count();
}
function targets() {
  const ids = new Set(state.selected),
    cs = new Set(state.sel);
  return state.p.tracks.flatMap((r, j) =>
    r.clips.flatMap((c) =>
      c.ns
        .filter((n) => vis(c, n) && (ids.size ? ids.has(n.id) : cs.size ? cs.has(c.id) : false))
        .map((n) => ({ n, c, j })),
    ),
  );
}
function pickClips() {
  return state.p.tracks.flatMap((r, j) =>
    r.clips.filter((c) => state.sel.includes(c.id)).map((c) => ({ c, r, j })),
  );
}
function shiftClips(dt, copy = false, target) {
  const list = pickClips();
  if (!list.length) return;
  if (!list.every(({ c, r }) => free(target ?? r, c.a + dt, c.b + dt, copy ? [] : state.sel)))
    return tip('目标位置已有片段或超出起点');
  update(copy ? '复制片段' : '移动片段', () => {
    state.sel = [];
    for (let { c, r } of list) {
      if (copy) {
        c = structuredClone(c);
        c.id = uid();
        c.ns.forEach((n) => (n.id = uid()));
        (target ?? r).clips.push(c);
      } else if (target && target !== r) {
        r.clips.splice(r.clips.indexOf(c), 1);
        target.clips.push(c);
      }
      moveClip(c, dt);
      state.sel.push(c.id);
    }
    if (target) state.focus = state.p.tracks.indexOf(target);
    state.selected = [];
    if (copy) state.edit = null;
  });
}
function split(t) {
  const items = pickClips().filter(({ c }) => t > c.a && t < c.b);
  if (!items.length) return tip('请在选中片段内定位播放头');
  update('拆分片段', () => {
    for (let { c, r } of items) {
      const b = splitGesture(c, t, state.p.samples, state.p.buildSoundScheme, r.soundRoute);
      r.clips.push(b);
      state.sel.push(b.id);
    }
    state.edit = null;
    state.selected = [];
  });
}
function del() {
  if (state.selected.length) {
    update('删除音符', () => {
      const ids = new Set(state.selected);
      for (const r of state.p.tracks) {
        r.clips = r.clips.filter((c) => {
          if (!c.ns.length) return true;
          c.ns = c.ns.filter((n) => !ids.has(n.id));
          return c.ns.length;
        });
      }
      state.selected = [];
    });
    return;
  }
  if (state.sel.length)
    update('删除片段', () => {
      for (let r of state.p.tracks) r.clips = r.clips.filter((q) => !state.sel.includes(q.id));
      if (state.sel.includes(state.edit)) state.edit = null;
      state.sel = [];
    });
}
function moveNotes(dt, dk) {
  const q = snap();
  if (!modify(q, state.selected, dt, dk)) return tip('时间或音高越界，或目标位置已有音符');
  update('移动音符', () => (state.p.tracks = q.tracks));
  let n = targets()[0]?.n;
  if (n) preview(n.i, n.k);
}

export { targets, shiftClips, moveNotes, del, selectRange, pickClips, split };
