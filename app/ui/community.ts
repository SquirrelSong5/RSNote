import type {
  CommunityAuth,
  WorkRow,
  WorkDetail,
  WorkSummary,
  Credit,
  CommentEntry,
} from '../domain/community.ts';
import type { community } from '../native/community.ts';
import { choiceButtons, optionTags } from './choices.js';
import { btn, dlg, esc, ic, modal, onModalClose, tip, tool } from './dom.js';
import { state } from './session.js';
import { enter } from './projects.js';
import { audition, pause } from './audio.js';
import { stopShowcase } from './showcase.js';
import { fmt, clip } from '../domain/score.js';
import { ancestry, createWork, editable, excerpt, licenses, summary } from '../domain/community.ts';

const button = (key: string, text: string, style = '') =>
  btn({ 'data-community': key }, text, '', style);
const kind = (r: Pick<WorkSummary, 'kind'>) => (r.kind === 'template' ? '模板' : '作品');
const stats = (r: WorkSummary) => `${r.tracks} 轨 · ${r.notes} 音 · ${fmt(r.ticks)}`;
const credit = (r: Credit) => `${esc(r.author)} · ${esc(r.license)}`;
const sources = (chain: Credit[]) =>
  chain.length
    ? `<h4>改编自</h4>${chain.map((r) => `<p>《${esc(r.title)}》 ${credit(r)}<br><small>${r.id}</small></p>`).join('')}`
    : '';

export function communityDialog() {
  if (state.trial) return tip('请先结束试改');
  stopShowcase();
  if (state.p) pause();
  modal('作品库与社区', '<section class="community"></section>');
  const root = dlg.querySelector('.community') as HTMLElement;
  const find = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s);
  const active = () => root.isConnected && dlg.open;
  let auth: CommunityAuth,
    remote = false,
    rows: WorkRow[] = [],
    detail: WorkDetail,
    query = '',
    filter = '',
    busy = false,
    player: Awaited<ReturnType<typeof audition>>,
    timer: ReturnType<typeof setTimeout>;
  function stop() {
    clearTimeout(timer);
    player?.stop();
    player = null;
    const b = find('[data-community="play"]');
    if (b) b.innerHTML = ic('speaker', 14) + '试听';
  }
  onModalClose(() => {
    stop();
    auth = null;
    root.replaceChildren();
  });
  const call: typeof community = (action, payload = {}) =>
    window.desktop.community(action, payload);
  function page(html: string) {
    stop();
    root.innerHTML = html + '<p role="status"></p>';
    root.parentElement.scrollTop = 0;
  }
  function notice(text: string) {
    if (active()) find('[role=status]').textContent = text;
  }
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    busy = true;
    root.setAttribute('aria-busy', 'true');
    try {
      await fn();
    } catch (e) {
      notice(e.message);
    } finally {
      busy = false;
      root.removeAttribute('aria-busy');
    }
  }
  const back = () => button('back', ic('left', 14) + '返回列表', 'light');
  function emptyMessage() {
    if (rows.length) return '没有匹配的作品';
    if (remote) return '社区还没有作品';
    return state.p
      ? '这里还没有作品。点击右上角「存入作品库」保存可编辑副本。'
      : '作品库为空。打开工程后，选择「存入作品库」创建可编辑副本。';
  }
  function results() {
    const matches = rows.filter(
      (r) =>
        (!filter || (filter === 'stars' ? r.favorite : r.kind === filter)) &&
        [r.title, r.author, r.id].some((v) => v.toLowerCase().includes(query.trim().toLowerCase())),
    );
    find('.community-list').innerHTML =
      matches
        .map(
          (r) => `
      <button type="button" data-community="view" data-id="${r.id}">
        <span class="community-kind">${r.favorite ? ic('star', 14) : ''}${kind(r)}</span>
        <span><b>${esc(r.title)}</b><small>${credit(r)}</small></span>
        <span>${stats(r)}<small>${new Date(r.date).toLocaleDateString()} · ${r.count} 条评论</small></span>
      </button>`,
        )
        .join('') || `<p class="community-empty">${emptyMessage()}</p>`;
  }
  function listPage() {
    detail = null;
    page(`<div class="community-bar btn-row">
      <div class="community-sources btn-row" role="group" aria-label="作品来源">
        ${choiceButtons(
          [
            ['local', '本机作品'],
            ['remote', '自托管社区'],
          ],
          remote ? 'remote' : 'local',
          'data-community',
        )}
      </div>
      <span></span>${button('refresh', '刷新')}
      ${state.p ? tool({ 'data-community': 'new' }, '存入作品库', { icon: 'plus', cls: 'white' }) : ''}
    </div>
    <div class="community-bar btn-row">
      <input type="search" aria-label="搜索" placeholder="搜索作品、署名或编号" value="${esc(query)}">
      <select aria-label="筛选">${optionTags([['', '全部'], ['score', '作品'], ['template', '模板'], ...(remote ? [] : [['stars', '已收藏']])], filter)}</select>
    </div>
    <div class="community-list"></div>
    <div class="community-bar btn-row"><small>${auth ? '当前社区 · ' + esc(auth.server) : '仅本机 · 不自动联网或上传'}</small>${auth ? button('disconnect', '断开') : ''}</div>`);
    const select = find<HTMLSelectElement>('select');
    select.onchange = () => {
      filter = select.value;
      results();
    };
    const search = find<HTMLInputElement>('input');
    search.oninput = () => {
      query = search.value;
      results();
    };
    results();
  }
  async function load(next: boolean) {
    const result = await (next ? call('remote.list', auth) : call('list'));
    if (!active()) return;
    if (next !== remote) {
      filter = '';
      query = '';
    }
    remote = next;
    rows = result.items;
    listPage();
    if (result.damaged) notice('已跳过 ' + result.damaged + ' 个损坏的本机条目');
  }
  function connect() {
    page(`${back()}<h3>连接自托管社区</h3>
      <label>服务器<input name="server" placeholder="https://music.example.org" maxlength="300" autocomplete="off"></label>
      <label>访问密钥<input name="token" type="password" autocomplete="off" maxlength="128"></label>
      <p>只连接你信任的服务器。连接会发送密钥并获取列表，关闭窗口即忘记密钥。仅本机 127.0.0.1 可用 HTTP。</p>
      ${button('connect', '连接并浏览', 'white')}`);
  }
  function compose() {
    const q = state.p,
      chain = ancestry(q);
    page(`${back()}<h3>存入本机作品库</h3>
      <label>标题<input name="title" maxlength="100" value="${esc(q.name.slice(0, 100))}"></label>
      <label>署名<input name="author" maxlength="48" placeholder="作者或团队"></label>
      <label>简介<input name="description" maxlength="500" placeholder="可选 · 创作说明或改动"></label>
      <label>授权<select name="license">${optionTags([['', '选择授权'], ...licenses.map((l) => [l, l])])}</select></label>
      <label><input type="checkbox" role="switch" name="template"> 作为模板</label>
      ${q.lyrics.length ? '<label><input type="checkbox" role="switch" name="lyrics"> 包含歌词（默认移除）</label>' : ''}
      <p>副本移除原曲、人声、独立音效和自定义音色（${q.samples?.length ?? 0} 个），试听可能不同。保留全部音轨、裁剪隐藏的音符、舞台事件、标记及署名。请确认有权分享。</p>
      ${sources(chain)}${button('create', '保存本机副本', 'white')}`);
  }
  function detailPage() {
    const { work: w, comments, favorite } = detail;
    page(`<div class="community-bar btn-row">${back()}<span></span><small>${remote ? esc(auth.server) : '本机副本'}</small></div>
      <h3>${esc(w.title)}</h3><p>${credit(w)} · ${kind(w)} · ${stats(summary(w))}<br><small>${w.id}</small></p>
      ${w.description ? '<p>' + esc(w.description) + '</p>' : ''}
      <div class="community-bar btn-row">
        ${button('open', w.kind === 'template' ? '使用模板' : '打开副本', 'white')}
        ${tool({ 'data-community': 'play' }, '试听', { icon: 'speaker', size: 14, cls: 'light' })}
        ${button('download', '下载 .rsn', 'light')}
        ${remote ? button('collect', '收藏到本机') : button('star', ic('star', 14) + (favorite ? '取消收藏' : '收藏')) + button('publish', '发布到社区') + button('remove', '移除')}
      </div>
      <small>试听前 30 秒 · 无原曲、人声、独立音效和自定义音色 · ${w.project.lyrics.length} 行歌词</small>
      ${sources(w.parents)}
      <h4>${remote ? '社区评论' : '本机评论'} · ${comments.length}</h4>
      <div class="community-bar btn-row">
        <input name="author" placeholder="署名" aria-label="评论署名" maxlength="48">
        <input name="text" placeholder="写下评论" aria-label="评论内容" maxlength="500">
        ${button('comment', remote ? '发送到社区' : '添加评论', 'light')}
      </div>${comments
        .slice()
        .reverse()
        .map((c) => `<p><b>${esc(c.author)}</b>　${esc(c.text)}</p>`)
        .join('')}`);
  }
  async function view(id: string) {
    detail = await call(remote ? 'remote.get' : 'get', { ...(remote ? auth : {}), id });
    if (active()) detailPage();
  }
  const val = (k: string) => find<HTMLInputElement | HTMLSelectElement>('[name=' + k + ']').value;
  async function act(key: string, id?: string) {
    const w = detail?.work;
    if (key !== 'play') stop();
    switch (key) {
      case 'local':
        return load(false);
      case 'remote':
        return auth ? load(true) : connect();
      case 'connect':
        auth = { server: val('server').trim(), token: val('token') };
        try {
          await load(true);
        } catch (e) {
          auth = null;
          throw e;
        }
        return;
      case 'disconnect':
        auth = null;
        return load(false);
      case 'refresh':
        return load(remote);
      case 'back':
        return listPage();
      case 'view':
        return view(id);
      case 'new':
        return compose();
      case 'create': {
        const work = createWork(state.p, {
          title: val('title'),
          author: val('author'),
          license: val('license'),
          description: val('description'),
          kind: find<HTMLInputElement>('[name=template]').checked ? 'template' : 'score',
          lyrics: find<HTMLInputElement>('[name=lyrics]')?.checked,
        });
        await call('add', { work });
        filter = query = '';
        await load(false);
        if (active()) await view(work.id);
        return;
      }
      case 'play': {
        if (player) return stop();
        const { ns, ticks } = excerpt(w.project);
        player = await audition({ tracks: [{ clips: [clip(0, ticks, ns)] }] }, 0);
        if (!active()) return stop();
        find('[data-community="play"]').innerHTML = ic('pause', 14) + '停止';
        timer = setTimeout(stop, ticks * 100 + 2000);
        return;
      }
      case 'open': {
        const { project } = editable(w);
        dlg.close();
        await enter(project, {}, true).catch((e) => alert(e.message));
        return;
      }
      case 'download':
        if (await window.desktop.save(editable(w), true)) notice('已另存可编辑工程');
        return;
      case 'star':
        await call('favorite', { id: w.id, favorite: !detail.favorite });
        detail.favorite = !detail.favorite;
        rows.find((r) => r.id === w.id).favorite = detail.favorite;
        return detailPage();
      case 'collect':
        await call('add', { work: w, favorite: true });
        return notice('已收藏到本机，未复制社区评论');
      case 'remove':
        if (confirm('移除本机副本及其评论？')) {
          await call('remove', { id: w.id });
          await load(false);
        }
        return;
      case 'publish':
        if (!auth) return notice('请先在「自托管社区」连接服务器，再回到本机作品发布。');
        if (
          confirm(
            '确认有权发布《' +
              w.title +
              '》到 ' +
              auth.server +
              '？\n可编辑工程含署名、来源、全部轨道、舞台事件、标记和 ' +
              w.project.lyrics.length +
              ' 行歌词。无原曲、人声、独立音效、自定义音色和本机评论。发布后需管理员删除。',
          )
        ) {
          await call('remote.publish', { ...auth, work: w });
          notice('已发布到 ' + auth.server);
        }
        return;
      case 'comment': {
        const entry: CommentEntry = { author: val('author'), text: val('text') };
        if (remote && !confirm('将署名和评论发送到 ' + auth.server + '？')) return;
        await call(remote ? 'remote.comment' : 'comment', {
          ...(remote ? auth : {}),
          id: w.id,
          entry,
        });
        detail.comments.push(entry);
        rows.find((r) => r.id === w.id).count++;
        detailPage();
      }
    }
  }
  root.onclick = (e) => {
    if (!(e.target instanceof Element)) return;
    const b = e.target.closest<HTMLButtonElement>('[data-community]');
    if (b) run(() => act(b.dataset.community, b.dataset.id));
  };
  page('正在读取本机作品…');
  run(() => load(false));
}
