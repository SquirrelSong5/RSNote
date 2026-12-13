import { preview } from './audio.js';
import { vis, free, uid, moveClip, splitGesture, modify } from '../domain/score.js';
import { curr, update, snap } from './history.js';
import { defaultZoom, render } from './workspace.js';
import { tip } from './dom.js';
import { state } from './session.js';
function selectRange() {
  if (!state.range) return tip('先在时间尺拖出范围');
  if (!state.writing) {
    state.writing = true;
    state.library = null;
    if (state.z < 7) {
      state.z = defaultZoom();
      state.scroll = Math.max(0, state.range[0] * state.z - 20);
    }
  }
  state.selected = curr().clips.flatMap((c) =>
    c.ns.filter((n) => vis(c, n) && n.t >= state.range[0] && n.t < state.range[1]).map((n) => n.id),
  );
  state.sel = [];
  if (!state.selected.length) tip('当前轨道在这段没有音符');
  render();
}
function targets() {
  const ids = new Set(state.selected),
    cs = new Set(state.sel);
  return state.p.tracks.flatMap((r, j) =>
    r.clips.flatMap((c) =>
      c.ns
        .filter(
          (n) =>
            vis(c, n) &&
            (ids.size
              ? ids.has(n.id)
              : cs.size
                ? cs.has(c.id)
                : j === state.focus &&
                  state.range &&
                  n.t >= state.range[0] &&
                  n.t < state.range[1]),
        )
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
      const b = splitGesture(c, t);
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
      for (const c of curr().clips) c.ns = c.ns.filter((n) => !state.selected.includes(n.id));
      curr().clips = curr().clips.filter((c) => c.ns.length);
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
  if (!modify(q, state.selected, dt, dk)) return tip('音符越界或冲突');
  update('移动音符', () => (state.p.tracks = q.tracks));
  let n = targets()[0]?.n;
  if (n) preview(n.i, n.k);
}

export { targets, shiftClips, moveNotes, del, selectRange, pickClips, split };
