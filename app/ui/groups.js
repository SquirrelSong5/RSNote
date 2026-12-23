import { state } from './session.js';
import { btn, ic, on, esc, pop, promptText } from './dom.js';
import { update } from './history.js';
import { chooseTrack } from './workspace.js';

// Ungrouped tracks keep their original positions and never inherit a neighbouring group.
export const groupName = (tr) => tr.group || (tr.aux ? '延音辅助' : '');
// Group visual rows without changing the stable track indexes used by the score and CLI.
export function trackRows(header, row) {
  const groups = new Map(),
    rows = [];
  state.p.tracks.forEach((tr, r) => {
    const name = groupName(tr);
    if (!name) return rows.push({ members: [r] });
    if (!groups.has(name)) {
      const g = { name, members: [] };
      groups.set(name, g);
      rows.push(g);
    }
    groups.get(name).members.push(r);
  });
  return rows
    .map(({ name, members }) => {
      const head = name ? header(groupHead(name, members)) : '';
      return (
        head +
        (name && state.folded.has(name)
          ? ''
          : members.map((r) => row(state.p.tracks[r], r)).join(''))
      );
    })
    .join('');
}
function groupHead(name, members) {
  const r = members[0],
    muted = members.every((i) => state.p.tracks[i].mute);
  return (
    '<div class="rail group-rail" data-group="' + r + '">' +
    btn(
      { 'data-a': 'fold:' + r, 'aria-expanded': !state.folded.has(name) },
      ic(state.folded.has(name) ? 'down' : 'up', 14) +
        '<span>' +
        esc(name) +
        '</span><small class="group-count">' +
        members.length +
        '</small>',
      name + ' · 折叠或展开',
      state.folded.has(name) ? 'fold' : '',
    ) +
    btn('groupmute:' + r, 'M', '整组静音', on(muted), false, muted, '整组静音') +
    btn({ 'data-a': 'groupoptions:' + r, 'aria-haspopup': 'menu' }, ic('more'), '分组选项', '', !!state.trial) +
    '</div>'
  );
}
export function toggleGroup(r) {
  const tracks = state.p.tracks,
    name = groupName(tracks[r]);
  if (state.folded.delete(name)) return;
  if (groupName(tracks[state.focus]) === name) {
    const other = tracks.findIndex((t) => groupName(t) !== name && !state.folded.has(groupName(t)));
    if (other !== -1) chooseTrack(other);
  }
  state.folded.add(name);
}
export function muteGroup(r) {
  const tracks = state.p.tracks,
    name = groupName(tracks[r]);
  const members = tracks.filter((tr) => groupName(tr) === name),
    muted = members.every((tr) => tr.mute);
  update('整组静音', () => members.forEach((tr) => (tr.mute = !muted)));
}
/** 移进一组。名字为空就移出来。 */
export function moveToGroup(r, name) {
  update(name ? '移到「' + name + '」' : '移出分组', () => {
    const tr = state.p.tracks[r];
    delete tr.aux;
    if (name) tr.group = name;
    else delete tr.group;
    state.folded.delete(name);
  });
}
const taken = (name) => state.p.tracks.some((t) => groupName(t) === name);
/** 用当前这条轨开一个新组，别的轨再拖进来。 */
export function newGroup(r) {
  let n = 1;
  while (taken('分组 ' + n)) n++;
  promptText('新建分组', '分组 ' + n, (name) => {
    if (taken(name)) throw Error('已经有这个分组了');
    moveToGroup(r, name);
  });
}
export function groupMenu(r, trigger) {
  const { x, bottom } = trigger.getBoundingClientRect();
  pop(x, bottom, [['groupname:' + r, '重命名分组'], ['ungroup:' + r, '解散分组']], trigger);
}
export function renameGroup(r) {
  const old = groupName(state.p.tracks[r]);
  promptText('分组名称', old, (name) => {
    if (name === old) return;
    if (taken(name)) throw Error('已经有这个分组了');
    regroup('重命名分组', old, name);
  });
}
export const ungroup = (r) => regroup('解散分组', groupName(state.p.tracks[r]), '');
function regroup(label, old, name) {
  const members = state.p.tracks.filter((t) => groupName(t) === old);
  update(label, () => {
    for (const t of members) {
      delete t.aux;
      if (name) t.group = name;
      else delete t.group;
    }
    if (state.folded.delete(old) && name) state.folded.add(name);
  });
}
