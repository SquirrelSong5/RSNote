import type { Credit, WorkRow } from '../domain/community.ts';
import { optionTags } from './choices.js';
import { ask, btn, dlg, esc, ic, modal, tip, tool } from './dom.js';
import { state } from './session.js';
import { enter } from './projects.js';
import { pause } from './audio.js';
import { stopShowcase } from './showcase.js';
import { clock } from '../domain/score.js';
import { ancestry, createWork, editable, licenses } from '../domain/community.ts';

const credit = (r: Credit) => `${esc(r.author)} · ${esc(r.license)}`;
const sources = (chain: Credit[]) =>
  chain.map((r) => `<small>改编自《${esc(r.title)}》 ${credit(r)}</small>`).join('');

/** 作品库：存一份可编辑副本，以后打开、导出分享文件或删除。只在本机。 */
export function communityDialog() {
  if (state.trial) return tip('请先结束试改');
  stopShowcase();
  if (state.p) pause();
  modal('作品库', '<section class="community"></section>');
  const root = dlg.querySelector('.community') as HTMLElement;
  const field = (name: string) => root.querySelector<HTMLInputElement>('[name=' + name + ']');
  const active = () => root.isConnected && dlg.open;
  let rows: WorkRow[] = [];
  const get = async (id: string) => (await window.desktop.community('get', { id })).work;

  async function list() {
    const result = await window.desktop.community('list', {});
    if (!active()) return;
    rows = result.items;
    root.innerHTML = (state.p ? tool({ 'data-work': 'new' }, '存入当前工程', { icon: 'plus', cls: 'white' }) : '') +
      '<ul>' + rows.map((r) => `<li data-id="${r.id}">
        <div><b>${esc(r.title)}</b><small>${credit(r)}</small><small>${r.tracks} 轨 · ${clock(r.ticks)} · ${new Date(r.date).toLocaleDateString()}</small></div>
        ${btn({ 'data-work': 'open' }, '打开', '', 'light')}
        ${btn({ 'data-work': 'share' }, '导出分享文件', '', 'light')}
        ${tool({ 'data-work': 'remove' }, '', { icon: 'close', hint: '删除「' + r.title + '」' })}
      </li>`).join('') + '</ul>' +
      (rows.length ? '' : '<p>还没有存过作品。</p>');
    if (result.damaged) tip('有 ' + result.damaged + ' 个作品打不开，已跳过');
  }
  function compose() {
    const q = state.p;
    root.innerHTML = `
      <label>标题<input name="title" maxlength="100" value="${esc(q.name.slice(0, 100))}"></label>
      <label>署名<input name="author" maxlength="48" placeholder="作者或团队"></label>
      <label>授权<select name="license">${optionTags([['', '选择授权'], ...licenses.map((l) => [l, l])])}</select></label>
      ${q.lyrics.length ? '<label><input type="checkbox" role="switch" name="lyrics"> 包含歌词</label>' : ''}
      <p>不含原曲和录音。请确认你有权分享。</p>
      ${sources(ancestry(q))}
      <div class="btn-row">${btn({ 'data-work': 'back' }, ic('left', 14) + '返回')}${btn({ 'data-work': 'create' }, '存入', '', 'white')}</div>`;
  }
  async function act(key: string, id?: string) {
    switch (key) {
      case 'back':
        return list();
      case 'new':
        return compose();
      case 'create':
        await window.desktop.community('add', {
          work: createWork(state.p, {
            title: field('title').value,
            author: field('author').value,
            license: field('license').value,
            description: '',
            kind: 'score',
            lyrics: field('lyrics')?.checked,
          }),
        });
        return list();
      case 'open': {
        const { project } = editable(await get(id));
        if (!active()) return;
        dlg.close();
        return enter(project, {}, true);
      }
      case 'share':
        if (await window.desktop.save(editable(await get(id)), true)) tip('已导出分享文件');
        return;
      case 'remove':
        if (!(await ask('删除「' + rows.find((r) => r.id === id).title + '」？', '删除'))) return;
        await window.desktop.community('remove', { id });
        return list();
    }
  }
  root.onclick = async (e) => {
    const b = (e.target as Element).closest('[data-work]') as HTMLButtonElement;
    if (!b || root.inert) return;
    root.inert = true;
    try {
      await act(b.dataset.work, (b.closest('[data-id]') as HTMLElement)?.dataset.id);
    } catch (error) {
      tip(error.message);
    } finally {
      root.inert = false;
      if (active() && !root.contains(document.activeElement)) root.querySelector<HTMLElement>('input,button')?.focus();
    }
  };
  void list().catch((error) => tip(error.message));
}
