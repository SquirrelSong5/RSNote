import { optionTags } from './choices.js';
import { parseRoot, sampleRoot, sampleKey, selectSample } from '../domain/multisample.ts';
import { articulationLabel, selectRecording, validRecordingLayer, type RecordingLayer } from '../domain/recording-layers.ts';
import { recordingMap } from '../domain/recording-map.ts';
import { midi, keyFor, pitchName } from '../domain/pitch.ts';
import { D } from './media.js';
import { voices } from '../domain/catalog.js';
import { bytes, defaultVelocity } from '../domain/score.js';
import type { Sample } from '../domain/samples.ts';
import { mergeSamples, validateSamples, sourceLimit } from '../domain/samples.ts';
import { slotUsage } from '../domain/voice-slots.ts';
import { mountDownloads } from './sample-downloads.ts';
import { bindDisclosures, disclosure, setExpanded } from './disclosure.ts';
import { btn, tool, modal, esc, dlg, $, on } from './dom.js';
import { state } from './session.js';
import { update, curr } from './history.js';
import { output } from './projects.js';
import { pause, preview, replaceBank } from './audio.js';
import { cube, voiceName } from './instruments.js';

const zoneValue = (s: Sample) => s.layer ? sampleKey(s) : String(sampleRoot(s));
const seconds = (ms: number) => +(ms / 1000).toFixed(2) + ' 秒';
const layerLabel = ({ articulation, velocity, durationMs }: RecordingLayer) =>
  articulationLabel(articulation) + ' · 力度 ' + velocity.map((v) => Math.round(v * 100) + '%').join('–') + ' · ' +
  (durationMs ? durationMs.map((ms) => +(ms / 1000).toFixed(2)).join('–') + ' 秒' : '自然收尾');
const midpoint = ([min, max]: [number, number]) => (min + max) / 2;
// Folds stay as the user left them while the dialog re-renders after each edit.
const open: Record<string, boolean> = {};

export function samplesDialog(index = curr().i, notice = '', selected?: number | string) {
  pause();
  const project = state.p;
  const original = project.samples;
  const list: Sample[] = original ?? [];
  const { affected, notes } = slotUsage(project.tracks, index);
  const current = voices[index],
    id = current.id,
    zones = list.filter((s) => s.id === id).sort((a, b) => sampleRoot(a) - sampleRoot(b)),
    custom = zones.find((s) => zoneValue(s) === String(selected)) ??
      selectSample(zones, index, typeof selected === 'number' ? selected : midi(12, index)).sample ??
      zones[0],
    pitch = custom ? sampleRoot(custom) : midi(12, index);
  const pack = {
    name: project.name,
    gameVersion: project.gameVersion,
    cues: project.cues,
    samples: list,
  };
  const disabled = !list.length && !project.cues?.length;
  const layered = list.some((s) => s.layer);
  const command = (action: string, title: string, cls = '', off = false) =>
    btn({ 'data-op': action }, title, '', cls, off);
  const slots = new Set(list.map((s) => s.id)).size;
  const users = project.tracks.filter((t) => t.i === index || t.clips.some((c) => c.ns.some((n) => n.i === index)));
  const names = users.slice(0, 3).map((t) => '「' + esc(t.name) + '」').join('、') + (users.length > 3 ? ' 等' : '');
  const origin = custom
    ? esc(custom.source || custom.name) + (custom.license ? '' : ' · 没写授权')
    : D.bank?.[id] ? 'Minecraft 原版' : '原版音色（当前用合成声试听）';
  const recordings = zones.length > 1 ? zones.length + ' 条录音' : custom ? '自定义录音' : '原版';
  const fold = (key: string, title: string, content: string) =>
    disclosure(key, title, content).replace('aria-expanded="false"', 'aria-expanded="' + !!open[key] + '"')
      .replace('class="control-fold" inert', open[key] ? 'class="control-fold"' : 'class="control-fold" inert');
  modal(
    '录音详情 · ' + project.name,
    `
 <section id="samples">
  <div class="sample-tools btn-row"><strong>${list.length ? slots + ' 种乐器换了声音' : '全部是游戏原声'}</strong>
   ${command('import', '导入音色包')}${command('pack', layered ? '导出录音 ZIP' : '导出 ZIP', 'light', disabled)}${btn({ 'data-op': 'install', 'data-tip': layered ? '逐音实录层请由结构交付包写入游戏' : '按工程版本安装到单人存档，不覆盖已有文件' }, '安装到存档', '', 'light', disabled || layered)}
  </div>
  <div role="status" id="sample-status">${esc(notice)}</div>
  <div class="sample-main">
   <nav aria-label="原版乐器位">${voices
     .map((v, i) => {
       const count = list.filter((s) => s.id === v.id).length;
       return btn(
         { 'data-op': 'choose', 'data-index': i, 'data-slot': v.id },
         cube(i) +
           '<span>' +
           esc(voiceName(i)) +
           '<small>' +
           v.label +
           (count ? ' · ' + count + ' 条' : '') +
           '</small></span>',
         '',
         on(i === index),
         false,
         i === index,
       );
     })
     .join('')}</nav>
   <div class="sample-panel">
    <div class="sample-title btn-row">${cube(index)}<div><strong>${esc(voiceName(index))}</strong><small>${current.label} · ${recordings}</small></div>${tool({ 'data-op': 'preview' }, '试听', { icon: 'speaker', size: 14, cls: 'light' })}</div>
    <dl class="sample-facts">
     <dt>来源</dt><dd id="sample-origin">${origin}</dd>
     <dt>影响</dt><dd id="sample-usage">${affected ? affected + ' 条轨道 · ' + notes + ' 个音符' + (names ? ' · ' + names : '') : '暂无音轨使用'}</dd>
    </dl>
    <div class="sample-row btn-row sample-replace">${command('local', '换成本地录音', 'white')}${custom ? command('reset', '恢复原版') : ''}</div>
    <div id="sample-downloads"></div>
    ${fold('sample-detail', '录音与音高', `
    <div class="sample-row btn-row">
    ${
      zones.length > 1
        ? '<select id="sample-zone" aria-label="已导入录音">' +
          optionTags(
            zones.map((s) => [zoneValue(s), pitchName(sampleRoot(s)) + ' · ' + (s.layer ? layerLabel(s.layer) : s.name)]),
            custom ? zoneValue(custom) : String(pitch),
          ) +
          '</select>'
        : ''
    }
    <label for="sample-root">录音音高</label><input id="sample-root" type="number" min="0" max="127" value="${pitch}" title="MIDI 编号，60 是 C4"><output id="sample-root-name" for="sample-root">${pitchName(pitch)}</output>
    </div><small id="sample-match" aria-live="polite"></small>
    <div class="sample-row btn-row"><input id="sample-name" aria-label="音色名称" placeholder="音色名称（默认使用文件名）" maxlength="48" value="${esc(custom?.name ?? '')}">${custom ? command('rename', '改名', 'light') : ''}</div>
    <small>WAV、MP3、FLAC 或 Ogg，15 秒、4 MB 以内</small>
    ${
      custom
        ? `<div class="sample-file"><small>${esc(custom.file)}</small>${custom.layer ? '<small>' + esc(layerLabel(custom.layer)) + ' · 录音长 ' + seconds(custom.recordedDurationMs) + '</small>' : ''}<small>${esc(custom.license || '没写授权，确认你能用这段录音')}</small>
    <div class="btn-row">${command('original', '保存原文件')}${zones.length > 1 ? command('drop', '移除此录音') : ''}</div></div>`
        : ''
    }`)}
    ${fold('sample-layer-fields', '高级：分奏法和力度的录音', `
      <small>填好后，「换成本地录音」只在匹配的音上使用这段录音</small>
      <div class="sample-row btn-row">
        <label>奏法 <input id="sample-articulation" placeholder="如 staccato（断奏）" maxlength="48"></label>
        <label>力度 <input id="sample-velocity" placeholder="0 到 1，如 0,0.5"></label>
        <label>音长（毫秒） <input id="sample-duration" placeholder="可留空，如 100,300"></label>
      </div>
      <div class="sample-row btn-row">
        <input id="sample-source" aria-label="录音来源" placeholder="录音来源" maxlength="512">
        <input id="sample-license" aria-label="录音授权" placeholder="录音授权" maxlength="512">
      </div>
      ${command('map', '批量导入录音…')}
      <small>同时选清单 JSON 和其中的录音，格式见帮助文档</small>`)}
   </div>
  </div>
  <input type="file" id="sample-input" hidden>
 </section>`,
  );
  const root = $('#samples'),
    input = $('#sample-input'),
    status = $('#sample-status');
  const field = $('#sample-root') as HTMLInputElement;
  bindDisclosures(root);
  for (const key of ['sample-detail', 'sample-layer-fields'])
    root.querySelector('#' + key + ' .disclosure-toggle').addEventListener('click', (e) => {
      open[key] = (e.currentTarget as HTMLElement).getAttribute('aria-expanded') === 'true';
    });
  function match() {
    try {
      const target = parseRoot(field.value);
      const layer = custom?.layer;
      const request = {
        pitch: target,
        velocity: layer ? midpoint(layer.velocity) : defaultVelocity,
        articulation: layer?.articulation ?? (custom && 'legacy'),
        durationMs: layer?.durationMs && midpoint(layer.durationMs),
      };
      const { sample, root, shift, kind, diagnostic } = selectRecording(zones, index, request);
      $('#sample-root-name').textContent = pitchName(target);
      $('#sample-match').textContent = sample
        ? '试听 ' +
          pitchName(target) +
          ' · ' +
          (kind === 'recording'
            ? layerLabel(sample.layer) + ' · 录音长 ' + seconds(sample.recordedDurationMs)
            : sample.unpitched
            ? '原样播放，不变调'
            : shift
              ? '由 ' + pitchName(root) + ' 的录音' + (shift > 0 ? '升 ' : '降 ') + Math.abs(shift) + ' 个半音'
              : '录音原样')
        : diagnostic ?? (D.bank?.[id]
          ? '游戏原声'
          : '合成试听');
      return request;
    } catch (e) {
      $('#sample-match').textContent = e.message;
    }
  }
  field.oninput = match;
  match();
  const zone = $('#sample-zone');
  if (zone)
    zone.onchange = () => {
      samplesDialog(index, '', zone.value);
      $('#sample-zone').focus();
    };
  const active = () =>
    root.isConnected && dlg.open && state.p === project && project.samples === original;
  root.querySelector('nav .on').scrollIntoView({ block: 'nearest' });
  async function commit(next: Sample[], message: string, focusRoot: string | number = custom ? zoneValue(custom) : pitch) {
    if (!active()) return;
    validateSamples(
      next,
      voices.map((v) => v.id),
    );
    // Decode first. A closed dialog or rejected edit must never publish a stale bank.
    await replaceBank(next, () => {
      if (!active()) return false;
      update(message, () => {
        project.samples = next;
      });
      if (project.samples !== next) throw Error('未能保存修改');
      return true;
    });
    if (project.samples !== next || state.p !== project) return;
    samplesDialog(index, message + ' · 可撤销', focusRoot);
  }
  async function add(items: Sample[], whole = false) {
    if (!active()) return;
    const replaceSlot = whole && items.every((s) => !s.layer);
    const replaced = list.filter((s) => replaceSlot
      ? s.id === id && !s.layer : items.some((x) => sampleKey(x) === sampleKey(s)));
    if (
      replaced.length &&
      !confirm('将替换 ' + replaced.length + ' 份录音（' + replaced[0].name + '），继续吗？')
    )
      return;
    index = voices.findIndex((v) => v.id === items[0].id);
    await commit(
      mergeSamples(replaceSlot ? list.filter((s) => !replaced.includes(s)) : list, items, true),
      '已导入 ' + items.length + ' 份录音 · ' + items[0].name,
      zoneValue(items[0]),
    );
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
  mountDownloads(root, list, id, (items) => add(items, true), !!open['sample-roots'],
    (expanded) => (open['sample-roots'] = expanded));
  async function addMapped(files: File[]) {
    const manifests = files.filter((f) => /\.json$/i.test(f.name));
    if (manifests.length !== 1 || manifests[0].size > 1048576)
      throw Error('选一个 1 MB 以内的清单 JSON');
    const rows = recordingMap(JSON.parse(await manifests[0].text()));
    const names = new Map<string, File>();
    for (const f of files) {
      if (names.has(f.name.toLowerCase())) throw Error('已选择同名文件，请用不同文件名区分');
      names.set(f.name.toLowerCase(), f);
    }
    const entries = rows.map((row) => {
      const f = names.get(row.file.split(/[\\/]/).at(-1).toLowerCase());
      if (!f || f.size > sourceLimit) throw Error('缺少录音或超过 4 MB：' + row.file);
      return { row, f };
    });
    const out: Sample[] = [];
    const ids = voices.map((v) => v.id);
    for (const { row, f } of entries) {
      if (!active()) return;
      out.push(await window.desktop.sample('add', {
        ...row, file: f.name, bytes: new Uint8Array(await f.arrayBuffer()),
      }));
      validateSamples(mergeSamples(list, out, true), ids);
    }
    return add(out);
  }
  input.onchange = () =>
    busy(async () => {
      const f = input.files[0];
      if (!f) return;
      if (input.multiple) return addMapped(Array.from(input.files));
      const importing = input.accept === '.zip';
      if (f.size > (importing ? 32 * 1048576 : sourceLimit)) throw Error('文件超过大小限制');
      const data = new Uint8Array(await f.arrayBuffer());
      if (!active()) return;
      if (importing) return add(await window.desktop.sample('import', data));
      const name = $('#sample-name').value.trim();
      const articulation = $('#sample-articulation').value.trim();
      const license = $('#sample-license').value.trim();
      const source = $('#sample-source').value.trim();
      const range = (field: string) => $(field).value.trim().split(/[,，]/).map((v) => v.trim() ? Number(v) : NaN);
      const duration = $('#sample-duration').value.trim();
      const layer = articulation ? {
        articulation, source, velocity: range('#sample-velocity'),
        durationMs: duration ? range('#sample-duration') : undefined,
      } : undefined;
      if (layer || source || license || duration || $('#sample-velocity').value.trim()) {
        // Point at the one field to fix instead of listing every rule.
        const wrong = (id: string, message: string) => {
          const input = $(id) as HTMLInputElement;
          input.setAttribute('aria-invalid', 'true');
          input.addEventListener('input', () => input.removeAttribute('aria-invalid'), { once: true });
          input.focus();
          return Error(message);
        };
        const pair = (v: number[], max: number) => v.length === 2 && v.every((x) => x >= 0 && x <= max) && v[0] <= v[1];
        if (!layer) throw wrong('#sample-articulation', '先填奏法');
        if (!pair(layer.velocity, 1)) throw wrong('#sample-velocity', '力度填两个 0 到 1 的数，如 0,0.5');
        if (layer.durationMs && !pair(layer.durationMs, 600000)) throw wrong('#sample-duration', '音长填两个毫秒数，如 100,300，或留空');
        if (!source) throw wrong('#sample-source', '填一下录音来源');
        if (!license) throw wrong('#sample-license', '填一下录音授权');
        if (!validRecordingLayer(layer)) throw wrong('#sample-articulation', '奏法或来源里有不能用的字符');
      }
      return add([
        await window.desktop.sample('add', {
          id,
          root: parseRoot(field.value),
          file: f.name,
          name: custom?.name === name ? '' : name,
          layer,
          license,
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
    if (op === 'preview') {
      const request = match();
      if (request) return preview(index, keyFor(request.pitch, index), request);
      setExpanded($('#sample-detail'), true);
      open['sample-detail'] = true;
      return field.focus();
    }
    if (op === 'local' && match() === undefined) {
      setExpanded($('#sample-detail'), true);
      open['sample-detail'] = true;
      return field.focus();
    }
    if (op === 'local' || op === 'import' || op === 'map') {
      input.multiple = op === 'map';
      input.accept = op === 'local' ? '.wav,.mp3,.ogg,.opus,.flac' : op === 'map' ? '.json,.wav,.mp3,.ogg,.opus,.flac' : '.zip';
      input.value = '';
      return input.click();
    }
    busy(async () => {
      if (op === 'rename') {
        const name = $('#sample-name').value.trim();
        if (!name) throw Error('请填写音色名称');
        return commit(
          list.map((x) => (x.id === id ? { ...x, name } : x)),
          '已修改音色名称',
        );
      }
      if (op === 'drop')
        return commit(
          list.filter((x) => x !== custom),
          '已移除 MIDI ' + pitch + ' 的录音',
        );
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
          ? layered ? '录音 ZIP 已保存' : '资源包已保存'
          : '';
      if (op === 'install')
        return (await window.desktop.sample('install', pack))
          ? '已安装，重新进入该存档以加载音色。'
          : '';
    });
  };
}
