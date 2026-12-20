import { readParts } from '../domain/materials.ts';
import { readLyrics } from '../domain/codecs.js';
import { bytes } from '../domain/score.js';
import { audioExtensions, classify, importReference, readAudio } from './reference.ts';
import { $, dlg, esc, modal, tip } from './dom.js';
import { ctx } from './audio.js';
import { scoreDialog } from './score-import.ts';

const labels = {
  score: '乐谱',
  audio: '原曲',
  lrc: '歌词',
  single: '工程或修改建议',
  unknown: '其他文件',
};
type Kind = keyof typeof labels;
function kind(file: File): Kind {
  const name = file.name.toLowerCase();
  if (/\.(rsn|bak|rsnp)$/.test(name)) return 'single';
  if (/\.(mid|midi|nbs)$/.test(name)) return 'score';
  if (name.endsWith('.lrc')) return 'lrc';
  if (file.type.startsWith('audio/') || audioExtensions.some((ext) => name.endsWith(ext)))
    return 'audio';
  return 'unknown';
}
type Open = (files: File[]) => Promise<void>;
function choose(groups: Map<Kind, File[]>, open: Open) {
  const choices = [...groups];
  modal(
    '选择导入素材',
    '<section id="material-choice"><p>每类最多选一份，未选文件不会导入。' +
      (groups.has('single') || groups.has('unknown')
        ? '工程、修改建议或未知格式需单独打开。'
        : '') +
      '</p>' +
      choices
        .map(
          ([key, files]) => `<label>${labels[key]} · ${files.length}
      <select required aria-label="${labels[key]}">
        <option value="">请选择…</option><option value="-1">跳过</option>
        ${files.map((f, i) => `<option value="${i}">${i + 1}. ${esc(f.name)} · ${f.size} B</option>`).join('')}
      </select></label>`,
        )
        .join('') +
      '<p role="status"></p></section>',
    () => {
      const selected = choices.flatMap(([, files], i) => {
        const file = files[Number(selects[i].value)];
        return file ? [file] : [];
      });
      if (
        !selected.length ||
        (selected.length > 1 && selected.some((f) => ['single', 'unknown'].includes(kind(f))))
      ) {
        $('#material-choice [role=status]').textContent = selected.length
          ? '工程、修改建议或未知文件请单独选择。'
          : '请至少选择一份素材。';
        return false;
      }
      dlg.close();
      void open(selected);
      return false;
    },
    '继续',
  );
  const selects = document.querySelectorAll<HTMLSelectElement>('#material-choice select');
  choices.forEach(([key, files], i) => {
    if (files.length === 1 && !['unknown', 'single'].includes(key)) selects[i].value = '0';
  });
}

export async function importMaterials(files: File[], open: Open, fresh = false) {
  const groups = new Map<Kind, File[]>();
  for (const f of files) {
    const k = kind(f);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(f);
  }
  if (
    files.length > 1 &&
    (groups.size < files.length || groups.has('single') || groups.has('unknown'))
  )
    return choose(groups, open);
  const score = groups.get('score')?.[0];
  if (!score) return importReference(files);
  if (score.size > 16777216) throw Error('乐谱超过 16 MiB');
  const { audio, lrc } = classify(files.filter((f) => f !== score));
  const rows = readParts(score.name, await score.arrayBuffer());
  const lyrics = lrc ? (readLyrics(await lrc.text()) as [number, string][]) : undefined;
  if (audio) tip('正在准备原曲试听…');
  try {
    const ref = audio ? await readAudio(audio) : undefined;
    const buffer = ref ? await ctx.decodeAudioData(bytes(ref.data).buffer) : undefined;
    scoreDialog({ score, rows, ref, buffer, lyrics, lrc }, fresh);
  } finally {
    if (audio) $('#toast').hidden = true;
  }
}
