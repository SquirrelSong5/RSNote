import { disclosure, bindDisclosures } from './disclosure.ts';
import { voiceName } from './instruments.js';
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
  const button = (dir: number) =>
    `<button type="button" data-step="${dir}" aria-label="${dir < 0 ? '减少' : '增加'}${label}">${ic(dir < 0 ? 'minus' : 'plus', 14)}</button>`;
  return `<div class="ad-field"><label for="ad-${id}">${label}</label><div class="ad-input">${button(-1)}<span><input id="ad-${id}" type="number" min="${min}" max="${max}" step="${step}" required value="${value}" aria-label="${label}（${unit || '0 到 1'}）">${unit}</span>${button(1)}</div></div>`;
}
const check = (id: string, text: string, hint: string, on = false) =>
  `<label class="ad-setting"><span><strong>${text}</strong><small id="ad-${id}-hint">${hint}</small></span><input id="ad-${id}" type="checkbox" role="switch" aria-label="${text}" aria-describedby="ad-${id}-hint" ${on ? 'checked' : ''}></label>`;
function controls(prefix, max) {
  return `<div class="ad-fields">${number(prefix + 'speed', '播放速度', 1, 0.5, 2, '倍', 'any')}${number(prefix + 'pitch', '整体移调', 0, -max, max, '半音')}</div>`;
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
      ${p.ref ? check('sync', '同步调整原曲', '', true) : ''}
      <div id="ad-error" role="alert"></div>
      ${disclosure(
        'ad-options',
        '节奏与音域',
        `<div class="ad-setting">
          <div><strong>音符起点</strong><small id="ad-time-hint"></small></div>
          <div class="segmented" role="radiogroup" aria-label="音符起点" aria-describedby="ad-time-hint">
            <label><input id="ad-exact" type="radio" name="onset" checked>按原节奏</label>
            <label><input id="ad-grid" type="radio" name="onset">按当前刻位</label>
          </div>
        </div>
        ${check('phrases', '按乐句调整音高', '', true)}
        <div class="control-fold" id="ad-pause"><div><div class="ad-setting">
          <div><strong>分句间隔</strong><small id="ad-gap-hint"></small></div>${number('gap', '分句间隔', 8, 1, 100, '刻')}
        </div></div></div>
        ${report.imported ? check('original', '使用导入时的音高', '有原始音高的音符会忽略之后的手动调音。') : ''}
        <p>移调跳过鼓组，重合的音符都会保留。变速时，长音、片段、歌词、标记和节拍一起调整。</p>`,
      )}
      ${disclosure('ad-diagnostics', '查看改动', '<div id="ad-metrics"></div>')}
      <div id="ad-actions">${action('before', ic('speaker', 14) + '适配前')}${action('hear', ic('speaker', 14) + '适配后')}${action('apply', '应用整曲适配', 'white')}</div>
    </section>
    <div id="ad-bounds" hidden>
      <div class="ad-row">${action('previous', '上一段')}${action('next', '下一段')}${action('loop', ic('loop') + '设为循环')}</div>
      ${disclosure('ad-range', '设置起止时间', `<div class="ad-fields">${number('start', '起点', start, 0, 359999, '刻')}${number('end', '终点', end, 1, 360000, '刻')}</div>`)}
    </div>
    <section hidden>
      ${p.ref ? controls('ref', 12) : '<p>通过「导入素材」添加音频后即可变速练习。当前可设置乐谱循环。</p>'}
      <div class="ad-row" id="ad-practice">${action('originalListen', ic('speaker', 14) + '原速原调')}${action('listen', ic('loop') + '循环听调整后', 'white')}<span id="ad-duration"></span></div>
      <div class="ad-row ad-actions" id="ad-replacement">
        <div><strong>替换整首原曲</strong><p>只改音频，起点、乐谱和歌词不变 · 24 kHz 单声道 · 可撤销</p></div>
        ${action('replace', '应用到整首原曲')}
      </div>
    </section>
    <section hidden>
      <div class="ad-row" ${p.ref ? '' : 'hidden'}>${action('analyze', '分析选段', 'white')}${action('raw', ic('loop') + '循环听原曲')}</div>
      <div class="ad-row"><p id="ad-result">${p.ref ? '在本机估算速度、旋律与和弦，选段最长 5 分钟。' : '通过「导入素材」添加音频后即可分析，或前往「AI 辅助」粘贴参考音。'}</p>
      ${action('bpm', '用这个速度更新节拍')}</div>
    </section>
    <section hidden>
      <div class="ad-row ad-health">${changes || `<strong>${report.notes ? '未发现明显问题' : '暂无音符，添加音符后即可检查'}</strong>`}</div>
      ${report.notes ? `<p>共触发 ${report.hits} 次 · 最密的一刻触发 ${report.peak} 次（${fmt(report.peakAt)}）</p>` : ''}
      ${report.issues.length ? `<p>按距光标 ${fmt(state.cursor)} 由近到远 · 含静音轨 · 最多 100 处</p>` : ''}
      <div id="ad-issues">${report.issues.map(({ type, t, track }, i) => action('issue' + i, `<span>${fmt(t)}</span><span>${track ? '轨 ' + track + ' · ' + esc(p.tracks[track - 1].name) : '全曲'}</span><b>${type}</b><span>定位</span>`, '')).join('')}</div>
    </section>
    <section hidden>
      <div class="ad-row">${action('copy', ic('copy') + '复制给助手的提示')}<p>把提示发给外部助手，再把回复粘贴到下方。本页不会自动发送。</p></div>
      ${disclosure('ad-request', '查看复制内容', '<textarea id="ad-prompt" readonly aria-label="给助手的片段提示"></textarea>')}
      <label for="ad-answer">粘贴助手返回的 JSON</label>
      <textarea id="ad-answer" placeholder='{"notes":[{"t":0,"midi":60,"a":0.6}]}' aria-label="助手返回的参考音"></textarea>
      ${action('parse', '预览助手建议', 'white')}
    </section>
    <div id="ad-guide" hidden>
      <div class="ad-fields"><div id="ad-mode-field" class="ad-field">声部<div class="segmented" role="radiogroup" aria-label="声部"><label><input type="radio" name="part" id="ad-mode" checked>主旋律</label><label><input type="radio" name="part" id="ad-chords">和弦</label></div></div>
      <label class="ad-field">参考音色<select id="ad-voice">${voice.map((_, i) => `<option value="${i}">${esc(voiceName(i))}</option>`).join('')}</select></label>
      ${number('threshold', '最低可信度', 0.6, 0, 1, '', 0.01)}</div>
      <p>可信度从 0 到 1。只保留达到下限的音，未标注时按 1 计算。</p><div id="ad-roll"></div>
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
    form = root.closest('form'),
    get = (id) => form.querySelector('#ad-' + id);
  const actions = get('actions');
  const previews = [get('before'), get('hear')];
  const idle = () => (tab === 0 ? '从 ' + fmt(state.cursor) + ' 试听乐谱 · 最多 15 秒' : '');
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
    if (player) status.textContent = idle();
    for (const button of previews) {
      if (button.ariaPressed === 'true' && stopButton === document.activeElement)
        button.focus({ preventScroll: true });
      button.ariaPressed = 'false';
    }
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
  form.querySelector('.dfoot').replaceChildren(actions, status, stopButton);
  for (const button of root.querySelectorAll('[data-step]')) {
    const input = button.parentElement.querySelector('input');
    button.onclick = () => {
      const dir = Number(button.dataset.step);
      if (input.step === 'any') {
        const next = (Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : 1) + dir * 0.05;
        input.value = clamp(+next.toFixed(6), +input.min, +input.max);
      } else input.stepUp(dir);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
  }
  get('diagnostics-summary').setAttribute('aria-live', 'polite');
  get('request-summary').textContent = '节拍、音符与分析候选';
  dlg.addEventListener('close', stop, { once: true });
  function bind(id: string, fn: () => void | Promise<void>) {
    get(id).onclick = async () => {
      const target = get(id);
      const wasPlaying = target.ariaPressed === 'true' && actions.contains(target);
      stop();
      if (wasPlaying) return;
      status.textContent = idle();
      const focused = target === document.activeElement;
      try {
        const pending = fn();
        if (pending) {
          root.inert = actions.inert = true;
          await pending;
        }
      } catch (e) {
        status.textContent =
          (previews.includes(target) ? '试听失败 · ' : '') + (e.message || String(e));
      } finally {
        root.inert = actions.inert = false;
        if (focused && active() && document.activeElement === document.body)
          target.focus({ preventScroll: true });
      }
    };
  }
  function value(id) {
    const el = get(id);
    if (!el.checkValidity())
      throw Error(
        el.labels[0].textContent +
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
        '按原节奏变速后对齐红石刻，平均偏差 ' +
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
      get('exact').checked ? '按原节奏' : '按当前刻位',
      get('phrases').checked ? '按乐句调整' : '逐个音调整',
      get('original')?.checked ? '导入音高' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    if (p.ref)
      get('sync-hint').textContent = get('sync').checked
        ? '原曲跟着乐谱变速、移调，最多升降 12 个半音。'
        : '原曲音频的速度和音高保持不变。';
    get('time-hint').textContent = get('exact').checked
      ? '计入保存的起音偏差，变速后再对齐红石刻。'
      : '从当前红石刻开始计算，变速后再对齐红石刻。';
    const phrases = get('phrases').checked;
    get('phrases-hint').textContent = phrases
      ? '尽量少在同一句里换八度。仍超出音域时，再单独调整。'
      : '只把超出音域的音符逐个升降八度。';
    get('gap').disabled = get('pause').inert = !phrases;
    get('gap').setAttribute('aria-describedby', 'ad-gap-hint');
    get('gap-hint').textContent = get('gap').validity.valid
      ? '相邻起音相隔至少 ' + (get('gap').valueAsNumber / 10).toFixed(1) + ' 秒时分句。'
      : '请输入 1 至 100 刻。';
    try {
      const opt = options();
      const { project, stats: s } = adaptScore(p, opt);
      const incompatible = get('sync')?.checked && Math.abs(opt.shift) > 12;
      get('apply').disabled = !!incompatible;
      get('hear').disabled = false;
      const shift =
        opt.shift === 0
          ? '不移调'
          : (opt.shift > 0 ? '升' : '降') + Math.abs(opt.shift) + ' 个半音';
      const bpm = compare(p.bpm.toFixed(2), project.bpm.toFixed(2));
      get('diagnostics-summary').textContent = [bpm + ' BPM', shift].filter(Boolean).join(' · ');
      const rows = [
        ['整体移调', shift],
        [
          '原曲音频',
          !p.ref
            ? '未导入'
            : incompatible
              ? '超出移调范围'
              : get('sync').checked
                ? '跟随乐谱'
                : '保持原样',
        ],
        ['起点改变的音符', s.retimed + ' / ' + s.count],
        ['音高改变的音符', s.moved],
        [
          '平均起音偏差',
          compare((opt.exact ? baseline : 0).toFixed(1), s.meanMs.toFixed(1)) + ' ms',
        ],
        ['同轨同键重合', compare(report.counts['同轨同键重合'] ?? 0, s.collisions)],
        ['最大偏差', s.maxMs.toFixed(1) + ' ms'],
        ['乐句', s.phrases],
        ['句内换八度', s.changes],
        ['单独调整八度的音符', s.folded],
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
    status.textContent = '已填入推荐速度，按原节奏计算。尚未应用。';
  });
  bind('apply', async () => {
    const opt = options(),
      { project } = adaptScore(p, opt);
    const apply = (q) => commit('适配整曲', q, scaleView(state, opt.speed));
    if (get('sync')?.checked && (opt.speed !== 1 || opt.shift))
      await withRef(project, opt.speed, opt.shift, apply);
    else apply(project);
  });
  async function hear(project: Score, speed: number, id: 'before' | 'hear') {
    const label = get(id).textContent;
    status.textContent = '正在准备' + label + '的乐谱…';
    player = await audition(project, state.cursor / speed);
    if (!active()) return stop();
    stopButton.hidden = false;
    get(id).ariaPressed = 'true';
    timer = setTimeout(stop, 15000);
    status.textContent = '正在试听' + label + '的乐谱，最多 15 秒';
  }
  bind('before', () => hear(p, 1, 'before'));
  bind('hear', () => {
    const opt = options();
    return hear(adaptScore(p, opt).project, opt.speed, 'hear');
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
    get('caption').textContent = `将写入 ${n} 个音。点击音符试听并切换是否保留，灰色的音会跳过。`;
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
      guide = guideTrack(
        input,
        Number(get('voice').value),
        get('mode').checked ? 'melody' : 'chords',
        value('threshold'),
      );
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
    get(analysis.notes.length ? 'mode' : 'chords').checked = true;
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
    get('mode').checked = true;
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
    status.textContent = idle();
    try {
      if (id === 'start' || id === 'end') resetRange();
      else if (id === 'answer') {
        answer = undefined;
        drawGuide();
      } else if (['voice', 'mode', 'chords', 'threshold'].includes(id)) drawGuide();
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
    actions.hidden = i !== 0;
    status.textContent = idle();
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
  stop();
  try {
    show(source ? 2 : [0, 1, 2, 3, 4].includes(initialTab) ? initialTab : 0);
  } catch (e) {
    status.textContent = e.message;
  }
  if (source) showAnalysis(source.label + ' · 当前候选来自分离声部，重新分析使用原曲');
  get('tab' + tab).focus();
  root.parentElement.scrollTop = 0;
}
