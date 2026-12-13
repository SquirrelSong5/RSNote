import { voices } from '../domain/catalog.js';
import { bytes } from '../domain/score.js';
import type { Sample } from '../domain/samples.ts';
import { publicSounds, mergeSamples, validateSamples, sourceLimit } from '../domain/samples.ts';
import { optionTags } from './choices.js';
import { btn, tool, modal, esc, dlg, $, on } from './dom.js';
import { state } from './session.js';
import { update, curr } from './history.js';
import { output } from './projects.js';
import { pause, preview, replaceBank } from './audio.js';
import { cube, voiceName } from './instruments.js';

export function samplesDialog(index = curr().i, notice = '') {
  pause();
  const project = state.p;
  const list: Sample[] = project.samples ?? [];
  const current = voices[index],
    id = current.id,
    custom = list.find((x) => x.id === id);
  const pack = {
    name: project.name,
    gameVersion: project.gameVersion,
    cues: project.cues,
    samples: list,
  };
  const disabled = !list.length && !project.cues?.length;
  const command = (action: string, title: string, cls = '', off = false) =>
    btn({ 'data-op': action }, title, '', cls, off);
  modal(
    '音色管理 · ' + project.name,
    `
 <section id="samples">
  <div class="sample-tools btn-row"><strong>工程音色 · ${list.length} 项自定义</strong>
   ${command('import', '导入音色包')}${command('pack', '导出 ZIP', 'light', disabled)}${btn({ 'data-op': 'install', 'aria-describedby': 'sample-install-hint' }, '安装到存档', '', 'light', disabled)}
  </div>
  <small id="sample-install-hint">按工程版本安装到单人存档。26.1 起放在 resourcepacks 子目录，旧版放在根目录。不会覆盖已有文件。</small>
  <div role="status" id="sample-status">${esc(notice)}</div>
  <div class="sample-main">
   <nav aria-label="原版音符盒槽位">${voices
     .map((v, i) => {
       const s = list.find((x) => x.id === v.id);
       return btn(
         { 'data-op': 'choose', 'data-index': i },
         cube(i) +
           '<span>' +
           esc(voiceName(i)) +
           '<small>' +
           v.label +
           (s ? ' · 自定义' : '') +
           '</small></span>',
         '',
         on(i === index),
         false,
         i === index,
       );
     })
     .join('')}</nav>
   <div class="sample-panel">
    <div class="sample-title btn-row">${cube(index)}<div><strong>${esc(voiceName(index))}</strong><small>${current.name} · ${current.label} · ${id}</small></div>${tool({ 'data-op': 'preview' }, '试听', { icon: 'speaker', size: 14, cls: 'light' })}</div>
    ${
      custom
        ? `<div class="sample-file"><small>${esc(custom.file)} · SHA-256 ${custom.sha256.slice(0, 12)}…</small><small>${esc(custom.source)}</small><small>${esc(custom.license || '未声明授权，请确认使用权限')}</small>
    <div class="btn-row">${command('original', '保存原文件')}${command('reset', '恢复原版')}</div></div>`
        : ''
    }
    <p>此槽位的所有音符都会换声。调音值 12 播放采样原音。</p>
    <div class="sample-row btn-row"><input id="sample-name" aria-label="音色名称" placeholder="音色名称（默认使用文件名）" maxlength="48" value="${esc(custom?.name ?? '')}">${custom ? command('rename', '改名', 'light') : ''}${command('local', custom ? '更换文件' : '添加文件', 'white')}</div>
    <small>WAV、MP3、FLAC 或 Ogg Vorbis · 最长 15 秒 · 最大 4 MiB</small>
    <h4>公共音色 <small>tonejs-instruments · F♯4 · CC BY 3.0</small></h4>
    <div class="sample-row btn-row"><select aria-label="公共音色" id="sample-public">${optionTags(publicSounds.map((s) => [s.key, s.title]))}</select>${command('download', '下载并使用', 'light')}</div>
    <small>仅点击时从 GitHub 下载，原文件和署名随工程保存。</small>
   </div>
  </div>
  <input type="file" id="sample-input" hidden>
 </section>`,
  );
  const root = $('#samples'),
    input = $('#sample-input'),
    status = $('#sample-status');
  const active = () => root.isConnected && dlg.open && state.p === project;
  root.querySelector('nav .on').scrollIntoView({ block: 'nearest' });
  async function commit(next: Sample[], message: string) {
    if (!active()) return;
    validateSamples(
      next,
      voices.map((v) => v.id),
    );
    await replaceBank(next);
    if (!active()) {
      await replaceBank(state.p?.samples);
      return;
    }
    update(message, () => {
      project.samples = next;
    });
    if (project.samples !== next) {
      await replaceBank(project.samples);
      throw Error('未能保存修改');
    }
    samplesDialog(index, message + ' · 可撤销');
  }
  async function add(items: Sample[]) {
    if (!active()) return;
    const replaced = items.filter((s) => list.some((x) => x.id === s.id));
    if (
      replaced.length &&
      !confirm(
        '将替换 ' +
          replaced.map((s) => list.find((x) => x.id === s.id).name).join('、') +
          '，继续吗？',
      )
    )
      return;
    index = voices.findIndex((v) => v.id === items[0].id);
    await commit(mergeSamples(list, items, true), '已添加 ' + items.length + ' 个音色');
  }
  async function busy(task) {
    if (root.inert) return;
    status.textContent = '正在处理…';
    root.inert = true;
    try {
      const notice = await task();
      status.textContent = notice || '操作已取消';
    } catch (e) {
      status.textContent = e.message;
    } finally {
      root.inert = false;
    }
  }
  input.onchange = () =>
    busy(async () => {
      const f = input.files[0];
      if (!f) return;
      const importing = input.accept === '.zip';
      if (f.size > (importing ? 32 * 1048576 : sourceLimit)) throw Error('文件超过大小限制');
      const data = new Uint8Array(await f.arrayBuffer());
      if (importing) return add(await window.desktop.sample('import', data));
      const name = $('#sample-name').value.trim();
      return add([
        await window.desktop.sample('add', {
          id,
          file: f.name,
          name: custom?.name === name ? '' : name,
          bytes: data,
        }),
      ]);
    });
  root.onclick = (e) => {
    const b = e.target.closest('button[data-op]');
    if (!b || b.disabled || root.inert) return;
    const op = b.dataset.op;
    if (op === 'choose') {
      samplesDialog(+b.dataset.index);
      $('#samples nav .on').focus();
      return;
    }
    if (op === 'preview') return preview(index);
    if (op === 'local' || op === 'import') {
      input.accept = op === 'local' ? '.wav,.mp3,.ogg,.flac' : '.zip';
      input.value = '';
      return input.click();
    }
    busy(async () => {
      if (op === 'download')
        return add([await window.desktop.sample('add', { id, key: $('#sample-public').value })]);
      if (op === 'rename') {
        const name = $('#sample-name').value.trim();
        if (!name) throw Error('请填写音色名称');
        return commit(
          list.map((x) => (x.id === id ? { ...x, name } : x)),
          '已修改音色名称',
        );
      }
      if (op === 'reset')
        return commit(
          list.filter((x) => x.id !== id),
          '已恢复原版音色',
        );
      if (op === 'original')
        return (await output(
          custom.file.replace(/\.[^.]+$/, (m) => m.toLowerCase()),
          bytes(custom.original),
        ))
          ? '原文件已保存'
          : '';
      if (op === 'pack')
        return (await output(
          project.name + '-音色.zip',
          await window.desktop.sample('export', pack),
        ))
          ? '资源包已保存'
          : '';
      if (op === 'install')
        return (await window.desktop.sample('install', pack))
          ? '已安装，重新进入该存档以加载音色。'
          : '';
    });
  };
}
