import { readLyrics } from '../domain/codecs.js';
import { blank } from '../domain/score.js';
import { validate } from '../domain/validate.js';
import { compactAudio, ctx, decodeRef, pause } from './audio.js';
import { $, btn, dlg, esc, ic, modal, tip } from './dom.js';
import { update } from './history.js';
import { createProject } from './projects.js';
import { state } from './session.js';

type Selection = { audio?: File; lrc?: File };
export const audioExtensions = ['.mp3', '.wav', '.flac', '.ogg', '.m4a', '.aac', '.opus', '.webm'];
const audioTypes = ['audio/*', ...audioExtensions].join(',');
const proxyLimit = 12 * 1024 * 1024;

export function classify(files: File[], probeAudio = false) {
  if (files.length > 2) throw Error('一次最多导入一首原曲和一份 LRC 歌词');
  const next: Selection = {};
  for (const file of files) {
    if (/\.lrc$/i.test(file.name)) {
      if (next.lrc) throw Error('一次只能选择一份 LRC 歌词');
      if (file.size > 16777216) throw Error('歌词超过 16 MiB');
      next.lrc = file;
    } else {
      if (/\.(mid|midi|nbs|rsn|bak|rsnp)$/i.test(file.name))
        throw Error('乐谱、工程或修改建议请单独导入');
      if (
        !probeAudio &&
        !file.type.startsWith('audio/') &&
        !audioExtensions.some((ext) => file.name.toLowerCase().endsWith(ext))
      )
        throw Error('请选择本地音频或 LRC 歌词');
      if (next.audio) throw Error('一次只能选择一首原曲');
      if (file.size > 134217728) throw Error('音频超过 128 MiB');
      next.audio = file;
    }
  }
  return next;
}

export async function readAudio(file: File, creating = false) {
  const proxy = file.size > proxyLimit;
  const input = proxy ? await compactAudio(file) : file;
  // Reject corrupt input before opening the version picker, without changing live playback.
  if (creating && !proxy) await ctx.decodeAudioData(await file.arrayBuffer());
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(input);
  });
  if (data.length > 110000000) throw Error('原曲试听副本过大，请先截取片段');
  return { name: file.name, data, proxy };
}

function description(current: string, file?: File) {
  if (!file) return current ? '保留 · ' + current : '未添加';
  return current ? '替换 · ' + current + ' → ' + file.name : '添加 · ' + file.name;
}

function currentLyrics() {
  const rows = state.p.lyrics;
  return rows.length ? rows.length + ' 句 · ' + rows[0][1].slice(0, 20) : '';
}

export async function importReference(files: File[]) {
  // The original single-file entry lets the decoder identify audio without a known suffix.
  const next = classify(files, files.length === 1);
  const p = state.p;
  if (p && ((next.audio && p.ref) || (next.lrc && p.lyrics.length))) {
    const audio = description(p.ref?.name, next.audio);
    const lyrics = description(currentLyrics(), next.lrc);
    if (!confirm('原曲与歌词\n原曲　' + audio + '\n歌词　' + lyrics + '\n确认导入？')) return;
  }
  try {
    await applyReference(next, tip);
  } finally {
    if (next.audio) $('#toast').hidden = true;
  }
  if (next.audio?.size > proxyLimit) tip('已载入 24 kHz 单声道试听副本，原文件保持不变');
}

async function applyReference({ audio, lrc }: Selection, progress: (text: string) => void) {
  const p = state.p;
  const lyrics = lrc ? readLyrics(await lrc.text()) : undefined;
  if (audio) progress(audio.size > proxyLimit ? '正在生成本地试听副本…' : '正在读取音频…');
  const ref = audio ? await readAudio(audio, !p) : undefined;
  if (!p) {
    const q = blank();
    q.name = (audio ?? lrc).name.replace(/\.[^.]*$/, '');
    if (ref) q.ref = ref;
    if (lyrics) q.lyrics = lyrics;
    q.buildSoundScheme = 'auto';
    checkImport(q);
    createProject(q, {
      title: '还原「' + q.name + '」',
      ok: '建好工程',
      intro:
        '<section id="score-import">' +
        (audio ? '<b>' + ic('wave') + esc(audio.name) + '<small>原曲</small></b>' : '') +
        (lrc ? '<b>' + ic('file') + esc(lrc.name) + '<small>歌词 · ' + lyrics.length + ' 句</small></b>' : '') +
        (audio
          ? '<p>还没有乐谱。RSNote 不能直接听写录音，建好工程后可以请 AI 助手帮你扒谱。</p>'
          : '') +
        '</section>',
      after: audio ? () => void import('./transcribe-card.ts').then((m) => m.transcribeCard()) : undefined,
    });
    return;
  }
  const changes = { ...(ref && { ref, shift: 0 }), ...(lyrics && { lyrics }) };
  checkImport({ ...p, ...changes });
  // decodeRef publishes the waveform and playback buffer together. Validate everything first.
  if (ref) {
    await decodeRef(ref);
    pause();
  }
  const label = ref ? (lyrics ? '导入原曲与歌词' : '导入参考原曲') : '导入歌词';
  update(label, () => {
    Object.assign(p, changes);
    if (ref) state.mode = 'ref';
    state.collapsed = false;
  });
}

export function checkImport(project) {
  const doc = validate({ format: 'RSNote-prototype-1', project: { revision: '0', ...project } });
  if (new Blob([JSON.stringify(doc)]).size > 134217728) throw Error('工程超过 128 MiB');
}

export function referenceDialog() {
  if (!state.p || state.trial) return;
  const selected: Selection = {};
  const kinds = ['audio', 'lrc'] as const;
  const names = { audio: '原曲', lrc: '歌词' };
  const current = { audio: state.p.ref?.name, lrc: currentLyrics() };
  modal(
    '原曲与歌词',
    `<section id="reference-editor">
      <div class="btn-row">
        ${btn({ id: 'reference-browse' }, ic('open') + '选择文件…', '', 'light')}
        <input type="file" hidden multiple accept="${audioTypes},.lrc">
        <span class="muted">也可以把音频和 LRC 一起拖到这里</span>
      </div>
      ${kinds
        .map(
          (kind) => `
        <div class="btn-row" style="margin-top:18px">
          ${ic(kind === 'audio' ? 'wave' : 'file')}<b class="fill">${names[kind]}</b>
          ${btn({ 'data-reset': kind }, '取消选择', '取消选择' + names[kind])}
          ${btn({ 'data-pick': kind }, (current[kind] ? '更换' : '添加') + names[kind] + '…', '', 'light')}
          <input hidden type="file" accept="${kind === 'audio' ? audioTypes : '.lrc'}">
        </div>
        <p id="reference-${kind}" style="overflow-wrap:anywhere;margin:4px 0"></p>`,
        )
        .join('')}
      <p role="status"></p>
    </section>`,
    async (form) => {
      if (submit.disabled) return false;
      const lock = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
      };
      dlg.addEventListener('cancel', lock);
      dlg.addEventListener('click', lock, true);
      form.inert = submit.disabled = true;
      try {
        await applyReference(selected, (text) => (status.textContent = text));
      } catch (err) {
        status.textContent = '无法导入。' + err.message;
        return false;
      } finally {
        dlg.removeEventListener('cancel', lock);
        dlg.removeEventListener('click', lock, true);
        form.inert = submit.disabled = false;
      }
    },
    '导入',
  );
  const root = $('#reference-editor'),
    submit = dlg.querySelector('[type=submit]') as HTMLButtonElement,
    status = root.querySelector('[role=status]');
  function refresh() {
    for (const kind of kinds) {
      $('#reference-' + kind).textContent = description(current[kind], selected[kind]);
      root.querySelector('[data-reset=' + kind + ']').hidden = !selected[kind];
    }
    status.textContent =
      selected.audio && current.audio ? '更换原曲后，起点偏移将归零。' : '未选择的项目保持不变。';
    if (selected.audio?.size > proxyLimit) status.textContent += '将生成 24 kHz 单声道试听副本。';
    submit.disabled = !selected.audio && !selected.lrc;
  }
  function select(files: FileList, kind?: keyof Selection) {
    if (!files.length || root.closest('form').inert) return;
    try {
      const next = classify(Array.from(files));
      if (kind && !next[kind]) throw Error(kind === 'audio' ? '请选择音频文件' : '请选择 LRC 歌词');
      Object.assign(selected, next);
      refresh();
    } catch (err) {
      status.textContent = err.message;
    }
  }
  function bind(button: HTMLButtonElement, kind?: keyof Selection) {
    const input = button.nextElementSibling as HTMLInputElement;
    button.onclick = () => input.click();
    input.onchange = () => {
      select(input.files, kind);
      input.value = '';
    };
  }
  bind($('#reference-browse'));
  for (const kind of kinds) {
    bind(root.querySelector('[data-pick=' + kind + ']'), kind);
    root.querySelector('[data-reset=' + kind + ']').onclick = () => {
      delete selected[kind];
      refresh();
    };
  }
  const drop = (e: DragEvent) => {
    if (dlg.open && root.isConnected) select(e.dataTransfer.files);
  };
  document.addEventListener('drop', drop);
  dlg.addEventListener('close', () => document.removeEventListener('drop', drop), { once: true });
  refresh();
}
