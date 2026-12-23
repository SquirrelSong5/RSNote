import { readLyrics } from '../domain/codecs.js';
import { blank } from '../domain/score.js';
import { validate } from '../domain/validate.js';
import { compactAudio, ctx, decodeRef, pause } from './audio.js';
import { ask, esc, hideTip, ic, tip } from './dom.js';
import { update } from './history.js';
import { createProject } from './projects.js';
import { state } from './session.js';

type Selection = { audio?: File; lrc?: File };
export const audioExtensions = ['.mp3', '.wav', '.flac', '.ogg', '.m4a', '.aac', '.opus', '.webm'];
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

export async function importReference(files: File[]) {
  // The original single-file entry lets the decoder identify audio without a known suffix.
  const next = classify(files, files.length === 1);
  const p = state.p;
  const replaced = [
    p?.ref && next.audio && '原曲换成「' + next.audio.name + '」',
    p?.lyrics.length && next.lrc && '歌词换成「' + next.lrc.name + '」',
  ].filter(Boolean);
  if (replaced.length && !(await ask(replaced.join('，') + '？', '换掉'))) return;
  if (next.audio) tip('正在读取音频…');
  try {
    await applyReference(next);
  } finally {
    if (next.audio) hideTip();
  }
}

async function applyReference({ audio, lrc }: Selection) {
  const p = state.p;
  const lyrics = lrc ? readLyrics(await lrc.text()) : undefined;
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
  const label = ref ? (lyrics ? '导入原曲和歌词' : '导入原曲') : '导入歌词';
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
