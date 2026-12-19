// 「文件 → 历史版本」和打开工程时的「已找回未保存的修改」提示。
import { $, dlg, esc, ic, modal, tip } from './dom.js';
import { state } from './session.js';
import { push, snap, changed } from './history.js';
import { decodeRef, loadBank, pause } from './audio.js';
import { enter, envelope, flushDraft, save } from './projects.js';

type Entry = import('../native/project-history.ts').VersionEntry;
const kinds: Record<Entry['kind'], string> = {
  save: '保存',
  file: '较早的文件',
  cli: 'AI 或命令行修改',
  bak: '上一次保存前',
  autosave: '自动备份',
};
const stamp = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const when = (at: number) =>
  `<time datetime="${new Date(at).toISOString()}">${esc(stamp.format(at))}</time>`;

function line(e: Entry) {
  const detail = [kinds[e.kind], e.name, e.tracks + ' 轨', e.notes + ' 个音'].join(' · ');
  const label = stamp.format(e.at);
  return `<li class="project-line version-line">
 <span>${ic('clock', 18)}<span><b>${when(e.at)}</b><small>${esc(detail)}</small></span></span>
 <button type="button" data-restore="${e.id}" aria-label="恢复 ${esc(label)} 的版本" data-tip="恢复为当前内容，可撤销">${ic('undo', 16)}恢复</button>
 <button type="button" data-copy="${e.id}" aria-label="把 ${esc(label)} 的版本另存为新文件" data-tip="另存为新文件，当前工程不变">${ic('save', 16)}另存为…</button></li>`;
}

export async function versionsDialog() {
  if (!state.p) return;
  if (state.trial) return tip('请先结束试改');
  const id = state.p.id;
  await flushDraft();
  let list: Entry[];
  try {
    list = await window.desktop.history('list', id);
  } catch (err) {
    console.error(err);
    return tip('历史版本读取失败');
  }
  if (state.p?.id !== id) return;
  modal(
    '历史版本',
    `<div id="versions">${
      list.length
        ? `<ol id="version-list" aria-label="历史版本">${list.map(line).join('')}</ol>`
        : '<p class="muted">还没有更早的版本。每次保存都会留一份。</p>'
    }</div>`,
  );
  const box = $('#version-list');
  if (!box) return;
  (box as HTMLElement).onclick = async (e: MouseEvent) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b || state.p?.id !== id) return;
    const { restore, copy } = b.dataset;
    const entry = list.find((x) => x.id === (restore || copy));
    if (!entry) return;
    try {
      if (restore) {
        const doc = await window.desktop.history('read', id, restore);
        dlg.close();
        await adopt(doc.project, '恢复 ' + stamp.format(entry.at) + ' 的版本');
      } else if (await window.desktop.history('copy', id, copy)) tip('已另存为新文件');
    } catch (err) {
      console.error(err);
      tip(restore ? '恢复失败，当前内容没有变化' : '另存失败，请换个位置再试');
    }
  };
}

// 恢复为当前：内容换成那个版本，工程身份和保存位置不变，可以撤销。
async function adopt(q: any, label: string) {
  if (!state.p || state.trial) return;
  const keys = Object.keys(snap()) as (keyof ReturnType<typeof snap>)[];
  if (JSON.stringify(q.ref) !== JSON.stringify(state.p.ref)) await decodeRef(q.ref);
  if (q.gameVersion !== state.p.gameVersion || JSON.stringify(q.samples) !== JSON.stringify(state.p.samples)) {
    pause();
    await loadBank(q.gameVersion, q.samples);
  }
  push(label);
  for (const k of keys) (state.p as any)[k] = q[k];
  if (!state.p.ref) state.mode = 'rs';
  state.focus = Math.min(state.focus, state.p.tracks.length - 1);
  if (!state.p.tracks[state.guide]) state.guide = -1;
  state.sel = [];
  state.selected = [];
  state.edit = null;
  changed();
  tip(label + ' · 可撤销');
}

const notice = () => $('#recovery-notice') as HTMLElement;
export function hideRecovery() {
  const n = notice();
  if (n) n.hidden = true;
}
// 打开带未保存修改的工程时提示一次。kept：文件没变；changed：文件在离开后被改过。
export function showRecovery(kind: 'kept' | 'changed', digest?: string) {
  const n = notice();
  const id = state.p?.id;
  if (!n || !id) return;
  const changedFile = kind === 'changed';
  $('#recovery-text').textContent = changedFile ? '文件在你离开后被改过' : '已找回上次没保存的修改';
  const keep = $('#recovery-keep') as HTMLButtonElement,
    drop = $('#recovery-drop') as HTMLButtonElement;
  keep.textContent = changedFile ? '继续我的修改' : '保存';
  drop.textContent = changedFile ? '看文件里的' : '丢弃，回到文件里的样子';
  keep.onclick = async () => {
    if (state.p?.id !== id) return hideRecovery();
    if (!changedFile) {
      if (await save()) hideRecovery();
      return;
    }
    try {
      await window.desktop.accept(id, digest!);
      hideRecovery();
    } catch (err) {
      console.error(err);
      tip('文件又被改过，请另存为');
    }
  };
  drop.onclick = async () => {
    if (state.p?.id !== id) return hideRecovery();
    if (state.trial) return tip('请先结束试改');
    try {
      await flushDraft();
      const view = envelope().view;
      const data = await window.desktop.discard(id);
      hideRecovery();
      await enter(data.project, view, false);
      tip('已回到文件里的样子，丢掉的修改在「历史版本」里');
    } catch (err) {
      console.error(err);
      tip('文件打不开，已保留你的修改');
    }
  };
  n.hidden = false;
}
