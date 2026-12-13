import { checkProposal } from '../domain/proposal.js';
import { validate } from '../domain/validate.js';
import { startTrial, adjust } from './trial.js';

import { chooseTrack, revealTrack } from './workspace.js';
import { output, enter, createProject } from './projects.js';
import { writeMidi, writeNbs, readNbs, readMidi, readLyrics } from '../domain/codecs.js';
import { wav, preview, pause, compactAudio, decodeRef } from './audio.js';
import { length, update, curr } from './history.js';
import {
  fmt,
  triggers,
  heard,
  voice,
  track,
  groupNotes,
  note,
  oct,
  blank,
  uid,
} from '../domain/score.js';
import { state } from './session.js';
import { modal, $, tip, esc, $$ } from './dom.js';
function exportDlg() {
  modal(
    '导出',
    '<label>格式<select id="format"><option value="wav">WAV　红石试听音频</option><option value="mid">MIDI　通用乐谱</option><option value="nbs">NBS　原版音符盒乐谱</option></select></label><label>范围<select id="extent"><option>全曲</option>' +
      (state.range
        ? '<option>时间选区　' + fmt(state.range[0]) + ' – ' + fmt(state.range[1]) + '</option>'
        : '') +
      '</select></label><label><input id="audible" type="checkbox"> 遵循当前静音与独奏</label><p id="loss"></p><p>长音按实际触发导出，参考原曲不导出。保留 .rsn 工程可继续调整时长。</p>',
    async (f) => {
      const ext = $('#format').value,
        [a, b] = $('#extent').selectedIndex ? state.range : [0, length()],
        ns = Array.from(triggers(state.p))
          .filter((n) => n.t >= a && n.t < b && (!$('#audible').checked || heard(n.r, state.p)))
          .map((n) => ({ ...n, t: n.t - a }));
      if (!ns.length) {
        alert('范围内没有可导出的音符');
        return false;
      }
      const submit = f.querySelector('[type=submit]');
      submit.disabled = true;
      submit.textContent = '处理中…';
      try {
        const data =
          ext === 'wav'
            ? await wav(ns, b - a)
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
function foldKey(k) {
  while (k < 0) k += 12;
  while (k > 24) k -= 12;
  return k;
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
    '<p>起音就近对齐红石刻。超出音域的音按八度折回。取消勾选可跳过该轨。</p><div id="mapping">' +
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
        const row = rows[j],
          v = +d.querySelector('select').value,
          tr = track(row.name, v < 0 ? row.ns[0].i : v);
        tr.clips = groupNotes(
          row.ns.map((n) => {
            const i = v < 0 ? n.i : v;
            return note(Math.round(n.time), i, foldKey(n.k + 12 * (oct[n.i] - oct[i])), n.a);
          }),
        );
        created.push(tr);
      });
      if (!created.length) return false;
      if ($('#studio').hidden) {
        let q = blank();
        q.name = name;
        q.tracks = created;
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
      for (let n of rows[j].ns) {
        let k = n.k + 12 * (oct[n.i] - oct[+select.value < 0 ? n.i : +select.value]);
        if (k > 24 || k < 0) count++;
        shift = Math.max(shift, Math.abs(n.time - Math.round(n.time)));
        let key = Math.round(n.time) + '/' + foldKey(k);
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
  });
}
let importing = false;
async function importFile(f) {
  if (importing || !f || state.trial) return;
  importing = true;
  document.querySelectorAll('main').forEach((el) => (el.inert = true));
  try {
    await readInput(f);
  } finally {
    importing = false;
    document.querySelectorAll('main').forEach((el) => (el.inert = false));
  }
}
async function readInput(f) {
  if (!f || state.trial) return;
  const name = f.name.replace(/\.[^.]*$/, ''),
    ext = f.name.split('.').pop().toLowerCase(),
    inside = !$('#studio').hidden;
  try {
    if (['mid', 'midi', 'nbs', 'lrc', 'rsnp'].includes(ext) && f.size > 16777216)
      throw Error('乐谱、歌词或建议超过 16 MiB');
    if (f.size > 134217728) throw Error('文件超过 128 MiB');
    if (ext === 'rsnp') {
      const a = JSON.parse(await f.text());
      const { ns, v } = checkProposal(a, state.p);
      pause();
      state.writing = true;
      state.library = null;
      state.z = Math.max(7, state.z);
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
    if (ext === 'lrc') {
      const l = readLyrics(await f.text());
      if (inside) update('导入歌词', () => (state.p.lyrics = l));
      else {
        let q = blank();
        q.lyrics = l;
        q.name = name;
        return createProject(q);
      }
      return;
    }
    const proxy = f.size > 12 * 1024 * 1024;
    tip(proxy ? '正在生成本地试听副本…' : '正在读取音频…');
    const input = proxy ? await compactAudio(f) : f;
    const data = await new Promise((resolve, reject) => {
      let fr = new FileReader();
      fr.onerror = reject;
      fr.onload = () => resolve(fr.result.split(',')[1]);
      fr.readAsDataURL(input);
    });
    if (data.length > 110000000) throw Error('原曲试听副本过大，请先截取片段');
    const ref = { name: f.name, data, proxy };
    if (inside) {
      if (state.p.ref && !confirm('替换当前参考音频？')) return;
      pause();
      await decodeRef(ref);
      update('导入参考原曲', () => {
        state.p.ref = ref;
        state.p.shift = 0;
        state.mode = 'ref';
        state.collapsed = false;
      });
    } else {
      let q = blank();
      q.ref = ref;
      q.name = name;
      createProject(q);
    }
    if (inside && !proxy) $('#toast').hidden = true;
    if (proxy) tip('已载入 24 kHz 单声道试听副本，原文件保持不变');
  } catch (err) {
    alert('无法导入。' + err.message);
  }
}

export { exportDlg, importFile };
