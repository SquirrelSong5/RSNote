import { checkProposal } from '../domain/proposal.js';
import { validate } from '../domain/validate.js';
import { importTrack } from '../domain/adapt.ts';
import { startTrial, adjust } from './trial.js';

import { chooseTrack, revealTrack } from './workspace.js';
import { output, enter, createProject } from './projects.js';
import { writeMidi, writeNbs, readNbs, readMidi } from '../domain/codecs.js';
import { wav, preview, pause } from './audio.js';
import { importReference } from './reference.ts';
import { length, update, curr } from './history.js';
import { fmt, triggers, heard, voice, oct, blank, uid } from '../domain/score.js';
import { state } from './session.js';
import { modal, $, tip, esc, $$ } from './dom.js';
function exportDlg() {
  modal(
    '导出',
    '<label>格式<select id="format"><option value="wav">WAV　红石试听音频</option><option value="mid">MIDI　通用乐谱</option><option value="nbs">NBS　原版音符盒乐谱</option></select></label><label>范围<select id="extent"><option>全曲</option>' +
      (state.range
        ? '<option>时间选区　' + fmt(state.range[0]) + ' – ' + fmt(state.range[1]) + '</option>'
        : '') +
      '</select></label><label><input id="audible" type="checkbox"> 遵循当前静音与独奏</label><p id="loss"></p><p>长音按实际触发导出。WAV 包含人声和独立音效，MIDI 与 NBS 仅导出音符。参考原曲不导出。保留 .rsn 工程可继续调整时长。</p>',
    async (f) => {
      const ext = $('#format').value,
        [a, b] = $('#extent').selectedIndex ? state.range : [0, length()],
        ns = Array.from(triggers(state.p))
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
        const data =
          ext === 'wav'
            ? await wav(ns, b - a, a)
            : ext === 'mid'
              ? writeMidi(ns, state.p)
              : writeNbs(ns, state.p);
        if (!(await output(state.p.name + '.' + ext, data))) return false;
        tip('已生成 ' + ext.toUpperCase() + ' · ' + ns.length + ' 次触发');
      } finally {
        submit.disabled = false;
        submit.textContent = '导出';
      }
    },
    '导出',
  );
  const desc = () =>
    ($('#loss').textContent = [
      '单声道 32 kHz，保留两秒尾音。使用当前试听音色，未模拟地图中的距离与环境声。',
      '按起音换算，音长固定。音色近似，鼓音转通用打击乐，多于 15 个旋律声部时可能共享通道。',
      'NBS 6 · 每秒 10 刻。同刻和弦拆成多层。片段、标记和自定义音色不写入。',
    ][$('#format').selectedIndex]);
  $('#format').onchange = desc;
  desc();
}
function mapImport(rows, name) {
  if (
    rows.reduce((sum, r) => sum + r.ns.length, 0) > 60000 ||
    rows.some(
      (r) =>
        r.name.length > 1024 ||
        r.ns.some((n) => !Number.isFinite(n.time) || n.time > 359995 || n.time < 0 || n.a > 1),
    )
  )
    throw Error('乐谱超过容量或参数无效');
  if (!rows.length) throw Error('没有找到音符');
  if (rows.length > 256) throw Error('最多预览 256 条音轨');
  modal(
    '导入乐谱 · ' + esc(name),
    '<p>起音就近对齐红石刻，工程保留精确起音与原始音高。取消勾选可跳过该轨。</p><label><input type="checkbox" checked id="adapt-import">按乐句统一移八度，减少旋律跳变（取消则逐音折回）</label><div id="mapping">' +
      rows
        .map(
          (r, j) =>
            '<div><input type="checkbox" checked><span>' +
            esc(r.name) +
            '</span><select><option value="-1">沿用映射 · ' +
            voice[r.ns[0].i] +
            '</option>' +
            voice.map((v, i) => '<option value="' + i + '">' + v + '</option>').join('') +
            '</select><small></small></div>',
        )
        .join('') +
      '</div>',
    async () => {
      let created = [];
      $$('#mapping>div').forEach((d, j) => {
        if (!d.querySelector('input').checked) return;
        created.push(
          importTrack(rows[j], +d.querySelector('select').value, $('#adapt-import').checked),
        );
      });
      if (!created.length) return false;
      if ($('#studio').hidden) {
        let q = blank();
        q.name = name;
        q.tracks = created;
        const micros = created[0].clips[0].ns[0].source.micros;
        if (micros && 60000000 / micros >= 20 && 60000000 / micros <= 350)
          q.bpm = 60000000 / micros;
        return createProject(q);
      } else
        update('导入乐谱', () => {
          state.p.tracks.push(...created);
          chooseTrack(state.p.tracks.length - created.length);
        });
      revealTrack();
    },
    '导入',
  );
  $$('#mapping>div').forEach((d, j) => {
    let select = d.querySelector('select');
    const updateInfo = () => {
      let count = 0,
        shift = 0,
        same = 0,
        seen = new Set();
      const mapped = importTrack(rows[j], +select.value, $('#adapt-import').checked);
      for (const { source: n, k: mappedKey } of mapped.clips.flatMap((c) => c.ns)) {
        let k = n.k + 12 * (oct[n.i] - oct[+select.value < 0 ? n.i : +select.value]);
        if (k > 24 || k < 0) count++;
        shift = Math.max(shift, Math.abs(n.time - Math.round(n.time)));
        let key = Math.round(n.time) + '/' + mappedKey;
        if (seen.has(key)) same++;
        seen.add(key);
      }
      d.querySelector('small').textContent =
        rows[j].ns.length +
        ' 音 · 越界 ' +
        count +
        ' · 重合 ' +
        same +
        ' · 最大偏移 ' +
        Math.round(shift * 100) +
        ' ms';
    };
    select.onchange = () => {
      updateInfo();
      preview(+select.value < 0 ? rows[j].ns[0].i : +select.value);
    };
    updateInfo();
    $('#adapt-import').addEventListener('change', updateInfo);
  });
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
    if (files.length > 1) return await importReference(files);
    const [f] = files,
      name = f.name.replace(/\.[^.]*$/, ''),
      ext = f.name.split('.').pop().toLowerCase();
    if (['mid', 'midi', 'nbs', 'rsnp'].includes(ext) && f.size > 16777216)
      throw Error('乐谱或建议超过 16 MiB');
    if (f.size > 134217728) throw Error('文件超过 128 MiB');
    if (ext === 'rsnp') {
      const a = JSON.parse(await f.text());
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
    if (ext === 'mid' || ext === 'midi' || ext === 'nbs')
      return mapImport(
        ext === 'nbs' ? readNbs(await f.arrayBuffer()) : readMidi(await f.arrayBuffer()),
        name,
      );
    await importReference(files);
  } catch (err) {
    alert('无法导入。' + err.message);
  }
}

export { exportDlg, importFile };
