import { state } from './session.js';
import { btn, ic, on, modal, esc, $, $$ } from './dom.js';
import { update } from './history.js';
import { chooseTrack } from './workspace.js';

// A blank score has an implicit group. In mixed projects ungrouped tracks
// keep their original positions and never inherit a neighbouring group.
export const groupName = (tr) => tr.group || (tr.aux ? '延音辅助' :
  state.p.tracks.some(t=>t.group || t.aux) ? '' : '默认分组');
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
    '<div class="rail group-rail">' +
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
    btn({'data-a':'groupplus:'+r,'aria-haspopup':'menu'},ic('plus',16),'添加音轨或在下方新建分组','icon-btn',!!state.trial) +
    btn('groupmute:' + r, 'M', '整组静音', on(muted), false, muted, '整组静音') +
    btn('groupedit:' + r, ic('more'), '编辑分组') +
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
export function groupDialog(r) {
  const tracks = state.p.tracks,
    old = r === undefined ? '' : groupName(tracks[r]);
  const rows = tracks
    .map((t, i) => {
      const name = groupName(t),
        checked = old ? name === old : i === state.focus;
      return (
        '<label class="choice-row"><input type="checkbox" value="' +
        i +
        '" ' +
        (checked ? 'checked' : '') +
        '><span>' +
        esc(t.name) +
        '</span><small>' +
        esc(name) +
        '</small></label>'
      );
    })
    .join('');
  function assign(name, ids) {
    update(old ? '修改分组' : '新建分组', () => {
      tracks.forEach((t, i) => {
        if (ids.has(i)) {
          delete t.aux;
          t.group = name;
        } else if (old && groupName(t) === old) {
          delete t.aux;
          delete t.group;
        }
      });
      state.folded.delete(old);
      state.folded.delete(name);
    });
  }
  modal(
    old ? '编辑分组' : '新建分组',
    '<input required id="group-name" placeholder="分组名称" maxlength="40" value="' +
      esc(old) +
      '"><p>选择成员，已分组的音轨会移入新组。</p><div class="members">' +
      rows +
      '</div>',
    () => {
      const name = $('#group-name').value.trim();
      if (!name) throw Error('请输入分组名称');
      if (name !== old && tracks.some((t) => groupName(t) === name)) throw Error('分组名称已存在');
      const ids = new Set($$('.members input:checked').map((e) => Number(e.value)));
      if (!ids.size) throw Error('请至少选择一条音轨');
      assign(name, ids);
    },
    old ? '保存分组' : '创建分组',
  );
  if (old) {
    $('.dfoot').insertAdjacentHTML(
      'afterbegin',
      '<button type="button" id="ungroup">解散分组</button>',
    );
    $('#ungroup').onclick = () => {
      assign('', new Set());
      $('dialog').close();
    };
  }
}
