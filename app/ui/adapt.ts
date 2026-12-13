import { disclosure, bindDisclosures } from './disclosure.ts';
import { state } from './session.js';
import { dlg, modal, tip, esc, ic } from './dom.js';
import { update, length } from './history.js';
import { chooseTrack, revealTrack } from './workspace.js';
import { autosave } from './projects.js';
import { audioRef, ctx, decodeRef, pause, seek, preview, audition } from './audio.js';
import { fmt, voice, trackNotes, pitch, clamp } from '../domain/score.js';
import { validate } from '../domain/validate.js';
import { adaptScore, health, precise, scaleView, suggest } from '../domain/adapt.ts';
import { analyze, segment, transform, wave } from '../domain/adapt-audio.ts';
import { guideTrack, promptFor } from '../domain/adapt-guide.ts';

import type { Score, ScoreTrack, View } from '../domain/adapt.ts';
import type { Analysis } from '../domain/adapt-audio.ts';
import type { Candidates } from '../domain/adapt-guide.ts';
const action = (id: string, text: string, cls = 'light') =>
  `<button type="button" class="${cls}" id="ad-${id}">${text}</button>`;
function number(
  id: string,
  label: string,
  value: number,
  min: number,
  max: number,
  unit = '',
  step: number | 'any' = 1,
) {
  return `<label class="ad-field"><span>${label}</span><span class="ad-input"><input id="ad-${id}" type="number" min="${min}" max="${max}" step="${step}" required value="${value}">${unit}</span></label>`;
}
const check = (id, text, on = false) =>
  `<label><input id="ad-${id}" type="checkbox" ${on ? 'checked' : ''}>${text}</label>`;
function controls(prefix, max) {
  return `<div class="ad-fields">${number(prefix + 'speed', '速度', 1, 0.5, 2, '倍', 'any')}${number(prefix + 'pitch', '移调', 0, -max, max, '半音')}</div>`;
}
function layout(p: Score, report: ReturnType<typeof health>, start: number, end: number) {
  const tabs = ['整曲适配', '原曲练习', '辅助扒谱', '音乐体检', 'AI 辅助'];
  const ref = p.ref ? esc(p.ref.name) : '未导入原曲';
  const changes = Object.entries(report.counts)
    .map(([k, n]) => `<span>${k} <b>${n}</b></span>`)
    .join('');
  return `<div id="adapt">
    <nav aria-label="音乐工具">${tabs.map((s, i) => action('tab' + i, s, '')).join('')}</nav>
    <div class="ad-row ad-source">
      <strong id="ad-scope"></strong>
      <span id="ad-file">${ic('wave', 16)}<span title="${ref}">${p.ref ? '原曲 · ' : ''}${ref}</span></span>
    </div>
    <section>
      ${controls('', 24)}
      <div class="ad-row ad-hint"><span id="ad-advice"></span>${action('suggest', '采用推荐', '')}</div>
      ${p.ref ? check('sync', '同步调整原曲（移调限 ±12 半音）', true) : ''}
      <div id="ad-error" role="alert"></div>
      ${disclosure(
        'ad-options',
        '起音与音域',
        `
        <div class="ad-row">${check('exact', '使用精确起音', true)}${check('phrases', '按乐句移八度', true)}${number('gap', '分句间隔', 8, 1, 100, '刻')}</div>
        ${report.imported ? check('original', '从导入音高重新适配（忽略手动改调）') : ''}
        <p>变速同步调整长音、片段、歌词、标记和节拍。移调跳过鼓组，保留重合音。</p>`,
      )}
      ${disclosure('ad-diagnostics', '适配详情', '<div id="ad-metrics"></div>')}
      <div class="ad-actions">
       <p>从 ${fmt(state.cursor)} 试听乐谱 · 最多 15 秒 · 应用后可撤销</p>
       <div class="ad-row">${action('before', ic('speaker', 14) + '适配前')}${action('hear', ic('speaker', 14) + '适配后')}${action('apply', '应用整曲适配', 'white')}</div>
      </div>
    </section>
    <div id="ad-bounds" hidden>
      <div class="ad-row">${action('previous', '上一段')}${action('next', '下一段')}${action('loop', ic('loop') + '设为循环')}</div>
      ${disclosure('ad-range', '调整选段', `<div class="ad-fields">${number('start', '起点', start, 0, 359999, '刻')}${number('end', '终点', end, 1, 360000, '刻')}</div>`)}
    </div>
    <section hidden>
      ${p.ref ? controls('ref', 12) : '<p>在「原曲与歌词」导入音频后即可变速练习。当前可设置乐谱循环。</p>'}
      <div class="ad-row" id="ad-practice">${action('originalListen', ic('speaker', 14) + '听原速')}${action('listen', ic('loop') + '循环试听', 'white')}<span id="ad-duration"></span></div>
      <div class="ad-row ad-actions" id="ad-replacement">
        <div><strong>替换整首原曲</strong><p>保留起点、乐谱和歌词 · 24 kHz 单声道 · 可撤销</p></div>
        ${action('replace', '仅更新原曲')}
      </div>
    </section>
    <section hidden>
      <div class="ad-row" ${p.ref ? '' : 'hidden'}>${action('analyze', '本地分析', 'white')}${action('raw', ic('loop') + '循环听原曲')}</div>
      <div class="ad-row"><p id="ad-result">${p.ref ? '分析选段的节拍、旋律与和弦，最长 5 分钟。' : '在「原曲与歌词」导入音频后即可分析，或前往「AI 辅助」粘贴参考音。'}</p>
      ${action('bpm', '采用 BPM')}</div>
    </section>
    <section hidden>
      <div class="ad-row ad-health">${changes || `<strong>${report.notes ? '未发现明显问题' : '暂无音符，添加音符后即可检查'}</strong>`}</div>
      ${report.notes ? `<p>触发 ${report.hits} 次 · 峰值 ${report.peak} 次 / 刻（${fmt(report.peakAt)}）</p>` : ''}
      ${report.issues.length ? `<p>按距光标 ${fmt(state.cursor)} 由近到远 · 含静音轨 · 最多 100 处</p>` : ''}
      <div id="ad-issues">${report.issues.map(({ type, t, track }, i) => action('issue' + i, `<span>${fmt(t)}</span><span>${track ? '轨 ' + track + ' · ' + esc(p.tracks[track - 1].name) : '全曲'}</span><b>${type}</b><span>定位</span>`, '')).join('')}</div>
    </section>
    <section hidden>
      <div class="ad-row">${action('copy', ic('copy') + '复制片段提示')}<p>粘贴到外部助手，本页不会自动联网。</p></div>
      ${disclosure('ad-request', '片段提示', '<textarea id="ad-prompt" readonly aria-label="给助手的片段提示"></textarea>')}
      <label for="ad-answer">粘贴助手返回的 JSON</label>
      <textarea id="ad-answer" placeholder='{"notes":[{"t":0,"midi":60,"a":0.6}]}' aria-label="助手返回的参考音"></textarea>
      ${action('parse', '预览助手建议', 'white')}
    </section>
    <div id="ad-guide" hidden>
      <div class="ad-fields"><label id="ad-mode-field" class="ad-field">声部<select id="ad-mode"><option value="melody">主旋律</option><option value="chords">和弦</option></select></label>
      <label class="ad-field">参考音色<select id="ad-voice">${voice.map((name, i) => `<option value="${i}">${name}</option>`).join('')}</select></label>
      ${number('threshold', '最低置信度', 0.6, 0, 1, '', 0.01)}</div>
      <div id="ad-roll"></div>
      <div class="ad-row"><p id="ad-caption"></p>${action('write', '确认写入新轨', 'white')}</div>
    </div>
    <output role="status"></output>
  </div>`;
}

export function adaptDialog(
  source?: {
    analysis: Analysis;
    start: number;
    end: number;
    label: string;
  },
  initialTab = 0,
) {
  if (!state.p || state.trial) return tip('请先打开工程并结束试改');
  pause();
  const p = state.p,
    revision = p.revision,
    report = health(p);
  const start = clamp(Math.floor(state.cursor), 0, 359999);
  const [a, b] = state.range ??
    state.loop ?? [
      start,
      Math.min(360000, length() > start + 1 ? Math.min(start + 300, length()) : start + 300),
    ];
  report.issues.sort((x, y) => Math.abs(x.t - state.cursor) - Math.abs(y.t - state.cursor));
  modal('音乐适配与辅助扒谱', layout(p, report, a, b));
  const root = dlg.querySelector('#adapt'),
    get = (id) => root.querySelector('#ad-' + id);
  const status = root.querySelector('output');
  const active = () => root.isConnected && dlg.open && p === state.p && p.revision === revision;
  let tab = 0,
    analysis: Analysis,
    answer: Candidates,
    guide: ScoreTrack,
    player: { stop(): void },
    timer: ReturnType<typeof setTimeout>;
  const stop = () => {
    clearTimeout(timer);
    if (player) status.textContent = '';
    player?.stop();
    player = null;
    stopButton.hidden = true;
  };
  const stopButton = document.createElement('button');
  stopButton.type = 'button';
  stopButton.textContent = '停止试听';
  stopButton.hidden = true;
  stopButton.onclick = stop;
  bindDisclosures(root);
  dlg.querySelector('.dfoot').replaceChildren(status, stopButton);
  get('diagnostics-summary').setAttribute('aria-live', 'polite');
  get('request-summary').textContent = '节拍、音符与分析候选';
  dlg.addEventListener('close', stop, { once: true });
  function bind(id: string, fn: () => void | Promise<void>) {
    get(id).onclick = async () => {
      stop();
      status.textContent = '';
      try {
        const pending = fn();
        if (pending) {
          root.inert = true;
          await pending;
        }
      } catch (e) {
        status.textContent = e.message;
      } finally {
        root.inert = false;
      }
    };
  }
  function value(id) {
    const el = get(id);
    if (!el.checkValidity())
      throw Error(
        el.closest('label').firstElementChild.textContent +
          '须在 ' +
          el.min +
          ' 至 ' +
          el.max +
          ' 之间' +
          (el.step === '1' ? '，请输入整数' : ''),
      );
    return el.valueAsNumber;
  }
  function bounds(): [number, number] {
    const start = value('start'),
      end = value('end');
    if (start >= end) throw Error('终点须晚于起点');
    return [start, end];
  }
  const options = () => ({
    speed: value('speed'),
    shift: value('pitch'),
    gap: get('phrases').checked ? value('gap') : 8,
    original: get('original')?.checked,
    exact: get('exact').checked,
    phrases: get('phrases').checked,
  });
  const audio = () => {
    if (!audioRef || !p.ref) throw Error('请先导入参考音频');
    return {
      sampleRate: audioRef.sampleRate,
      data: audioRef.getChannelData(0),
      right: audioRef.numberOfChannels > 1 ? audioRef.getChannelData(1) : undefined,
    };
  };
  async function checkpoint(fraction) {
    status.textContent = '本地处理中… ' + Math.round(fraction * 100) + '%';
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (!active()) throw Error('操作取消或工程已变化');
  }
  function commit(label: string, q: Score, view: View = {}) {
    if (!active()) throw Error('工程已变化，请重新打开');
    validate({ format: 'RSNote-prototype-1', project: q });
    update(label, () => {
      Object.assign(p, q);
      if (view.focus != null) chooseTrack(view.focus);
      Object.assign(state, view);
    });
    dlg.close();
    tip('已' + label + '，可撤销');
  }
  async function withRef(q: Score, speed: number, shift: number, fn: (q: Score) => void) {
    const result = await transform(audio(), speed, shift, checkpoint);
    const bytes = wave(result);
    const data = (bytes as Uint8Array & { toBase64(): string }).toBase64();
    const ref = { name: p.ref.name, proxy: true, data };
    const next = { ...q, ref };
    validate({ format: 'RSNote-prototype-1', project: next });
    if (!active()) return;
    await decodeRef(ref);
    if (!active()) {
      await decodeRef(state.p?.ref);
      return;
    }
    fn(next);
  }
  let recommendation: ReturnType<typeof suggest>;
  let baseline: number;
  function compare(a: string | number, b: string | number) {
    return a === b ? String(a) : a + ' → ' + b;
  }
  function metrics() {
    const box = get('metrics');
    if (!recommendation) {
      recommendation = suggest(p);
      const { best, current } = recommendation;
      get('advice').textContent = report.notes
        ? best.speed === 1
          ? '建议保持原速'
          : '推荐速度 ' + +best.speed.toFixed(4) + ' 倍'
        : '添加音符后可推荐速度';

      get('suggest').title =
        '按推荐速度自由量化，平均偏差 ' +
        compare(current.meanMs.toFixed(1), best.meanMs.toFixed(1)) +
        ' ms · 合并起音 ' +
        best.merged +
        ' 处';
      let total = 0;
      for (const tr of p.tracks)
        for (const n of trackNotes(tr)) total += Math.abs(precise(n) - n.t) * 100;
      baseline = total / (report.notes || 1);
    }
    get('suggest').hidden =
      !report.notes ||
      (get('speed').valueAsNumber === recommendation.best.speed && get('exact').checked);
    get('error').textContent = '';
    get('options-summary').textContent = [
      get('exact').checked ? '精确起音' : '整刻起音',
      get('phrases').checked ? '按乐句移八度 · ' + (get('gap').value || '—') + ' 刻' : '逐音折回',
      get('original')?.checked ? '导入音高' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    get('gap').disabled = !get('phrases').checked;
    try {
      const opt = options();
      const { project, stats: s } = adaptScore(p, opt);
      const incompatible = get('sync')?.checked && Math.abs(opt.shift) > 12;
      get('apply').disabled = !!incompatible;
      get('hear').disabled = false;
      const bpm = compare(p.bpm.toFixed(2), project.bpm.toFixed(2));
      get('diagnostics-summary').textContent = [
        bpm + ' BPM',
        s.retimed && '起音改变 ' + s.retimed,
        s.moved && '改音 ' + s.moved,
      ]
        .filter(Boolean)
        .join(' · ');
      const rows = [
        ['起音改变', s.retimed + ' / ' + s.count],
        ['改音', s.moved],
        [
          opt.exact ? '平均起音偏差' : '整刻平均偏差',
          compare((opt.exact ? baseline : 0).toFixed(1), s.meanMs.toFixed(1)) + ' ms',
        ],
        ['同轨同键重合', compare(report.counts['同轨同键重合'] ?? 0, s.collisions)],
        ['最大偏差', s.maxMs.toFixed(1) + ' ms'],
        ['乐句', s.phrases],
        ['句内换八度', s.changes],
        ['逐音折回', s.folded],
      ];
      box.innerHTML = rows.map(([key, n]) => `<div>${key}<b>${n}</b></div>`).join('');
      if (incompatible) get('error').textContent = '原曲移调限 ±12 半音，请减小移调或取消同步。';
    } catch (e) {
      box.textContent = '';
      get('diagnostics-summary').textContent = '请检查参数';
      get('error').textContent = e.message;
      get('apply').disabled = get('hear').disabled = true;
    }
  }
  bind('suggest', () => {
    get('speed').value = recommendation.best.speed;
    get('exact').checked = true;
    metrics();
    status.textContent = '已填入推荐速度并启用精确起音，尚未应用';
  });
  bind('apply', async () => {
    const opt = options(),
      { project } = adaptScore(p, opt);
    const apply = (q) => commit('适配整曲', q, scaleView(state, opt.speed));
    if (get('sync')?.checked && (opt.speed !== 1 || opt.shift))
      await withRef(project, opt.speed, opt.shift, apply);
    else apply(project);
  });
  async function hear(project: Score, speed: number, label: string) {
    player = await audition(project, state.cursor / speed);
    if (!active()) return stop();
    stopButton.hidden = false;
    timer = setTimeout(stop, 15000);
    status.textContent = '正在试听' + label + '的乐谱，最多 15 秒';
  }
  bind('before', () => hear(p, 1, '适配前'));
  bind('hear', () => {
    const opt = options();
    return hear(adaptScore(p, opt).project, opt.speed, '适配后');
  });
  bind('replace', async () => {
    const speed = value('refspeed'),
      shift = value('refpitch');
    if (speed === 1 && !shift) throw Error('请先调整速度或音高');
    await withRef(p, speed, shift, (q) => commit('处理原曲', q));
  });
  function selection() {
    return segment(audio(), p.shift, ...bounds());
  }
  async function listen(speed, shift) {
    await ctx.resume();
    const result = await transform(selection(), speed, shift, checkpoint);
    if (!active()) return;
    const buf = ctx.createBuffer(1, result.data.length, result.sampleRate);
    buf.copyToChannel(result.data, 0);
    const source = ctx.createBufferSource();
    source.buffer = buf;
    source.loop = true;
    source.connect(ctx.destination);
    source.start();
    player = source;
    stopButton.hidden = false;
    status.textContent =
      '循环试听中 · ' + (result.data.length / result.sampleRate).toFixed(1) + ' 秒';
  }
  bind('listen', () => listen(value('refspeed'), value('refpitch')));
  bind('originalListen', () => listen(1, 0));
  bind('raw', () => listen(1, 0));
  bind('loop', () => {
    state.loop = state.range = bounds();
    seek(state.loop[0]);
    autosave();
    dlg.close();
    tip('已设置分段循环');
  });
  for (const [i, { track, t }] of report.issues.entries())
    bind('issue' + i, () => {
      if (track) {
        chooseTrack(track - 1);
        const tr = p.tracks[track - 1];
        state.folded.delete(tr.group || (tr.aux ? '延音辅助' : ''));
      }
      state.scroll = Math.max(0, t * state.z - 100);
      seek(t);
      revealTrack();
      autosave();
      dlg.close();
    });

  const muted = new Set();
  const currentInput = () => (tab === 2 ? analysis : answer);
  function caption() {
    const n = guide ? trackNotes(guide).length - muted.size : 0;
    get('caption').textContent = `待写入 ${n} 音 · 半透明为候选，点击试听并切换取舍，灰色为跳过`;
    get('write').disabled = !n;
  }
  function drawGuide() {
    const input = currentInput();
    get('guide').hidden = !(tab === 2 || tab === 4) || !input;
    guide = null;
    if (get('guide').hidden) return;
    muted.clear();
    const roll = get('roll');
    roll.replaceChildren();
    try {
      guide = guideTrack(input, Number(get('voice').value), get('mode').value, value('threshold'));
      const ns = trackNotes(guide),
        start = ns[0].t,
        end = ns.at(-1).t + 1;
      const width = Math.max(620, (end - start) * 12);
      const grid = document.createElement('div');
      grid.style.width = width + 'px';
      grid.innerHTML = ns
        .map((n, j) => {
          const label =
            fmt(n.t) +
            ' · ' +
            pitch(n.k, n.i) +
            ' · ' +
            Math.round(n.source.confidence * 100) +
            '%';
          return `<button type="button" aria-pressed="true" title="${label}" aria-label="${label}" data-index="${j}" style="left:${(n.t - start) * 12}px;top:${(24 - n.k) * 8}px"></button>`;
        })
        .join('');
      roll.append(grid);
      roll.onclick = (e) => {
        const j = e.target.dataset.index;
        if (j == null) return;
        const n = ns[j];
        preview(n.i, n.k);
        if (muted.has(n.id)) muted.delete(n.id);
        else muted.add(n.id);
        e.target.setAttribute('aria-pressed', String(!muted.has(n.id)));
        caption();
      };
      caption();
    } catch (e) {
      get('write').disabled = true;
      get('caption').textContent = e.message;
    }
  }
  bind('analyze', async () => {
    analysis = await analyze(selection(), checkpoint);
    if (!active()) return;
    showAnalysis('');
  });
  function showAnalysis(label: string) {
    status.textContent = '';
    get('result').textContent =
      (label ? label + '\n' : '') +
      `BPM ${analysis.bpm ? compare(p.bpm, analysis.bpm) : '未确定'}　·　旋律 ${analysis.notes.length} 音　·　和弦 ${analysis.chords.length} 处\n` +
      analysis.chords
        .slice(0, 10)
        .map((c) => fmt(c.t) + ' ' + c.name)
        .join('　');
    get('bpm').hidden = get('bpm').disabled = !analysis.bpm;
    get('mode').value = analysis.notes.length ? 'melody' : 'chords';
    drawGuide();
  }
  bind('bpm', () => commit('更新节拍', { ...p, bpm: analysis.bpm }, { beat: true }));
  bind('write', () => {
    if (!guide) return;
    const tr = {
      ...guide,
      clips: guide.clips
        .map((c) => ({ ...c, ns: c.ns.filter((n) => !muted.has(n.id)) }))
        .filter((c) => c.ns.length),
    };
    const t = tr.clips[0].ns[0].t;
    commit(
      '写入参考音',
      { ...p, tracks: [...p.tracks, tr] },
      {
        focus: p.tracks.length,
        scroll: Math.max(0, t * state.z - 80),
        mode: state.mode === 'ref' ? 'mix' : state.mode,
      },
    );
    revealTrack();
  });
  bind('copy', async () => {
    await navigator.clipboard.writeText(get('prompt').value);
    status.textContent = '提示已复制';
  });
  bind('parse', () => {
    answer = undefined;
    drawGuide();
    const text = get('answer').value;
    if (text.length > 1000000) throw Error('建议文本过长');
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw Error('请粘贴有效的 JSON，包含 notes 数组');
    }
    if (!Array.isArray(parsed?.notes) || parsed.notes.length > 5000)
      throw Error('需要 notes 数组，最多 5000 音');
    const [start, end] = bounds();
    if (parsed.notes.some((n) => !(n?.t >= start && n.t < end))) throw Error('建议超出当前片段');
    answer = { notes: parsed.notes };
    get('mode').value = 'melody';
    drawGuide();
  });
  function updateRange() {
    get('replace').disabled = true;
    get('range-summary').textContent = get('start').value + ' – ' + get('end').value + ' 刻';
    get('scope').textContent = '选段无效';
    get('duration').textContent = '';
    for (const id of [
      'copy',
      'parse',
      'loop',
      'previous',
      'next',
      'listen',
      'originalListen',
      'raw',
      'analyze',
    ])
      get(id).disabled = true;
    get('prompt').value = '';
    const [a, b] = bounds();
    get('scope').textContent = `选段 ${fmt(a)} – ${fmt(b)} · ${((b - a) / 10).toFixed(1)} 秒`;
    get('loop').disabled = false;
    get('previous').disabled = a === 0;
    get('next').disabled = b === 360000;
    if (tab === 4) {
      get('answer').placeholder = JSON.stringify({ notes: [{ t: a, midi: 60, a: 0.6 }] });
      get('prompt').value = promptFor(p, a, b, analysis);
      get('copy').disabled = get('parse').disabled = false;
    } else if (p.ref) {
      if (tab === 1) practice();
      else {
        selection();
        get('raw').disabled = get('analyze').disabled = false;
      }
    }
  }
  function practice() {
    get('replace').disabled = get('listen').disabled = true;
    get('duration').textContent = '';
    const speed = value('refspeed');
    const shift = value('refpitch');
    const { data, sampleRate } = selection();
    get('replace').disabled = speed === 1 && !shift;
    get('originalListen').disabled = false;
    const seconds = data.length / sampleRate;
    get('duration').textContent =
      speed === 1 ? '' : `时长 ${compare(seconds.toFixed(1), (seconds / speed).toFixed(1))} 秒`;
    get('listen').disabled = false;
  }
  function resetRange() {
    stop();
    analysis = answer = undefined;
    get('bpm').hidden = get('bpm').disabled = true;
    if (p.ref) get('result').textContent = '请重新分析当前片段。';
    drawGuide();
    updateRange();
  }
  for (const [id, dir] of [
    ['previous', -1],
    ['next', 1],
  ] as const)
    bind(id, () => {
      const [a, b] = bounds(),
        size = b - a;
      const t = clamp(a + size * dir, 0, 360000 - size);
      get('start').value = t;
      get('end').value = t + size;
      resetRange();
    });
  root.oninput = (e) => {
    const id = e.target.id.slice(3);
    status.textContent = '';
    try {
      if (id === 'start' || id === 'end') resetRange();
      else if (id === 'answer') {
        answer = undefined;
        drawGuide();
      } else if (['voice', 'mode', 'threshold'].includes(id)) drawGuide();
      else {
        stop();
        if (tab === 0) metrics();
        if (tab === 1) practice();
      }
    } catch (e) {
      status.textContent = e.message;
    }
  };
  function show(i) {
    tab = i;
    root.querySelectorAll('section').forEach((s, j) => {
      s.hidden = i !== j;
      get('tab' + j).setAttribute('aria-pressed', String(i === j));
    });
    get('bounds').hidden = ![1, 2, 4].includes(i);
    get('mode-field').hidden = i === 4;
    get('file').hidden = i === 3 || i === 4 || (!p.ref && i === 0);
    root.parentElement.scrollTop = 0;
    if (i === 4) get('mode').value = 'melody';
    drawGuide();
    if (i === 0) metrics();
    if (get('bounds').hidden)
      get('scope').textContent = `全曲 · ${p.tracks.length} 轨 · ${report.notes} 音`;
    else updateRange();
  }
  get('bpm').hidden = get('bpm').disabled = true;
  get('replace').disabled = true;
  get('replacement').hidden = get('practice').hidden = !p.ref;
  root.querySelectorAll('nav button').forEach((button, i) => bind('tab' + i, () => show(i)));
  if (source) {
    get('start').value = source.start;
    get('end').value = source.end;
    analysis = source.analysis;
  }
  try {
    show(source ? 2 : [0, 1, 2, 3, 4].includes(initialTab) ? initialTab : 0);
  } catch (e) {
    status.textContent = e.message;
  }
  if (source) showAnalysis(source.label + ' · 当前候选来自分离声部，重新分析使用原曲');
  get('tab' + tab).focus();
  root.parentElement.scrollTop = 0;
}
