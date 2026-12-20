import { checkProposal } from '../domain/proposal.js';
import { creditsText, hasRecordings } from '../domain/project-credits.ts';
import { validate } from '../domain/validate.js';
import { startTrial, adjust, startProposal } from './trial.js';

import { chooseTrack } from './workspace.js';
import { output, enter } from './projects.js';
import { writeMidi, writeNbs } from '../domain/codecs.js';
import { wav, pause } from './audio.js';
import { importMaterials } from './materials.ts';
import { length, curr } from './history.js';
import { fmt, triggers, heard, uid } from '../domain/score.js';
import { state } from './session.js';
import { modal, $, tip } from './dom.js';
function exportDlg() {
  modal(
    '导出',
    '<label>格式<select id="format"><option value="wav">WAV　红石试听音频</option><option value="mid">MIDI　通用乐谱</option><option value="nbs">NBS　原版音符盒乐谱</option></select></label><label>范围<select id="extent"><option>全曲</option>' +
      (state.range
        ? '<option>时间选区　' + fmt(state.range[0]) + ' – ' + fmt(state.range[1]) + '</option>'
        : '') +
      '</select></label><label><input id="audible" type="checkbox" role="switch"> 遵循当前静音与独奏</label><p id="loss"></p><p>长音按实际触发导出。WAV 包含人声和独立音效，MIDI 与 NBS 仅导出音符。参考原曲不导出。保留 .rsn 工程可继续调整时长。</p>',
    async (f) => {
      const ext = $('#format').value,
        [a, b] = $('#extent').selectedIndex ? state.range : [0, length()],
        ns = Array.from(triggers(state.p, { recordings: ext === 'wav' }))
          .filter((n) => n.t >= a && n.t < b && (!$('#audible').checked || heard(n.r, state.p)))
          .map((n) => ({ ...n, t: n.t - a }));
      if (
        !ns.length &&
        !(ext === 'wav' && state.p.cues?.some((c) => c.t < b && c.t + c.duration * 10 > a))
      ) {
        alert('范围内没有可导出的音符');
        return false;
      }
      const submit = f.querySelector('[type=submit]');
      submit.disabled = true;
      submit.textContent = '处理中…';
      try {
        const warnings = [];
        const data =
          ext === 'wav'
            ? await wav(ns, b - a, a, warnings)
            : ext === 'mid'
              ? writeMidi(ns, state.p)
              : writeNbs(ns, state.p);
        // WAV 听得到工程里的录音，旁边附同名 .CREDITS.txt 署名。
        const credits = ext === 'wav' && hasRecordings(state.p) ? creditsText(state.p) : undefined;
        if (!(await output(state.p.name + '.' + ext, data, credits))) return false;
        tip('已生成 ' + ext.toUpperCase() + ' · ' + ns.length + ' 次触发' +
          (warnings.length ? ' · ' + warnings[0] + (warnings.length > 1 ? '，共 ' + warnings.length + ' 类时值差异' : '') : ''));
      } finally {
        submit.disabled = false;
        submit.textContent = '导出';
      }
    },
    '导出',
  );
  const desc = () =>
    ($('#loss').textContent = [
      '单声道 32 kHz，保留完整实录尾音。旧音色保留两秒余量。',
      '按起音换算，音长固定。音色近似，鼓音转通用打击乐，多于 15 个旋律声部时可能共享通道。',
      'NBS 6 · 每秒 10 刻。同刻和弦拆成多层。片段、标记和自定义音色不写入。',
    ][$('#format').selectedIndex]);
  $('#format').onchange = desc;
  desc();
}
let importing = false;
async function importFile(input) {
  const files = Array.isArray(input) ? input : [input];
  if (importing || !files[0] || state.trial || $('#studio').inert) return;
  importing = true;
  document.querySelectorAll('main').forEach((el) => (el.inert = true));
  try {
    await readInput(files);
  } finally {
    importing = false;
    document.querySelectorAll('main').forEach((el) => (el.inert = false));
  }
}
async function readInput(files) {
  try {
    if (files.length > 1) return await importMaterials(files, importFile);
    const [f] = files,
      ext = f.name.split('.').pop().toLowerCase();
    if (['mid', 'midi', 'nbs', 'rsnp'].includes(ext) && f.size > 16777216)
      throw Error('乐谱或建议超过 16 MiB');
    if (f.size > 134217728) throw Error('文件超过 128 MiB');
    if (ext === 'rsnp') {
      if (!state.p) throw Error('请先打开修改建议对应的工程');
      const a = JSON.parse(await f.text());
      if (a?.format === 'RSNote-proposal-2') {
        pause();
        state.writing = true;
        startProposal(a);
        return;
      }
      const { ns, v } = checkProposal(a, state.p);
      pause();
      state.writing = true;
      chooseTrack(a.track);
      state.folded.delete(curr().group || (curr().aux ? '延音辅助' : ''));
      state.edit = null;
      state.sel = [];
      state.selected = a.ids;
      state.range = [
        Math.max(0, Math.min(...ns.map((n) => n.t)) - 2),
        Math.max(...ns.map((n) => n.t)) + 4,
      ];
      state.scroll = Math.max(0, state.range[0] * state.z - 60);
      startTrial();
      adjust(a.shift, v);
      $('[data-r="' + state.focus + '"]')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (ext === 'rsn' || ext === 'bak') {
      const id = uid();
      const { project, view } =
        (await window.desktop.remember(id, f)) ?? validate(JSON.parse(await f.text()));
      project.id = id;
      await enter(project, view);
      return;
    }
    await importMaterials(files, importFile);
  } catch (err) {
    alert('无法导入。' + err.message);
  }
}

export { exportDlg, importFile };
