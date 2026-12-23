import { disclosure, bindDisclosures } from './disclosure.ts';
import { state } from './session.js';
import { dlg, modal, tip, esc, ic, listTime } from './dom.js';
import { update } from './history.js';
import { chooseTrack, revealTrack, viewWidth } from './workspace.js';
import { groupName } from './groups.js';
import { revealNote } from './roll-pitch.ts';
import { autosave } from './projects.js';
import { audioRef, decodeRef, pause, seek, audition } from './audio.js';
import { fmt, trackNotes, clamp } from '../domain/score.js';
import { validate } from '../domain/validate.js';
import { adaptScore, health, precise, scaleView, suggest } from '../domain/adapt.ts';
import { missingRecordingNotes } from '../domain/recording-layers.ts';
import { silentSounds, trackSounds } from '../domain/sound-plan.ts';
import { transform, wave } from '../domain/adapt-audio.ts';

import type { Score, View } from '../domain/adapt.ts';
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
function layout(p: Score, report: ReturnType<typeof health>) {
  const ref = p.ref ? esc(p.ref.name) : '未导入原曲';
  return `<div id="adapt">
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
        ${check('preserve', '保留完整音域', '只应用指定的移调，不自动折回原版音域。', true)}
        ${check('phrases', '按乐句调整音高', '', true)}
        <div class="control-fold" id="ad-pause"><div><div class="ad-setting">
          <div><strong>分句间隔</strong><small id="ad-gap-hint"></small></div>${number('gap', '分句间隔', 8, 1, 100, '刻')}
        </div></div></div>
        ${report.imported ? check('original', '使用导入时的音高', '有原始音高的音符会忽略之后的手动调音。') : ''}
        <p>移调跳过鼓组，重合的音符都会保留。变速时，长音、片段、歌词、标记、节拍、舞台事件和独立音频起点一起调整。</p>`,
      )}
      ${disclosure('ad-diagnostics', '查看改动', '<div id="ad-metrics"></div>')}
      <div id="ad-actions">${action('before', ic('speaker', 14) + '适配前')}${action('hear', ic('speaker', 14) + '适配后')}${action('apply', '应用整曲适配', 'white')}</div>
    </section>
    <output role="status"></output>
  </div>`;
}

function healthTrackName(p: Score, track: number) {
  const { name } = p.tracks[track - 1];
  return p.tracks.some((other, index) => index !== track - 1 && other.name === name)
    ? `${name}（轨 ${track}）` : name;
}

function healthDialog(p: Score, report: ReturnType<typeof health>, scope: string) {
  const revision = p.revision;
  const { issues, factCount, listenCount, notes } = report;
  issues.sort((a, b) => Math.abs(a.t - state.cursor) - Math.abs(b.t - state.cursor));
  // Notes that stay silent in game come first: the same list as the title badge.
  // A note without a matching recording can still sound in game (original sounds only),
  // it is then only silent in the score preview.
  const silentNotes = silentSounds(trackSounds(p as unknown as Parameters<typeof trackSounds>[0]));
  const quiet = new Set(silentNotes.map((s) => s.noteId));
  const unrecorded = p.tracks.flatMap((_, r) => missingRecordingNotes(p, r)
    .filter(({ n }) => !quiet.has(n.id)).map(({ n }) => ({ r, t: n.t, noteId: n.id })));
  const silent = silentNotes.length;
  type Missing = { r: number; t: number; ids: string[]; count: number; tag: string; text: (n: number) => string };
  const causes = new Map<string, Missing>();
  const add = ({ r, t, noteId }: { r: number; t: number; noteId: string }, tag: string, key: string, text: Missing['text']) => {
    const id = [r, tag, key].join('/');
    const row = causes.get(id);
    if (!row || t < row.t) causes.set(id, { r, t, ids: [noteId], count: (row?.count ?? 0) + 1, tag, text });
    else {
      row.count++;
      if (t === row.t) row.ids.push(noteId);
    }
  };
  for (const s of silentNotes) add(s, '不响', s.code, (n) =>
    // 缺录音的原因带着音高，逐个音列会刷屏，每条轨只列一行。
    `${n} 个音在游戏里不响：${s.code === 'recording-missing' ? '没有匹配的录音' : s.message}`);
  for (const s of unrecorded) add(s, '缺录音', '', (n) => `${n} 个音没有匹配的录音，试听时不响`);
  const missing = [...causes.values()];
  const total = factCount + listenCount;
  const summary = total || missing.length
    ? [silent && `${silent} 个音不响`, unrecorded.length && `${unrecorded.length} 个音缺录音`, factCount && `${factCount} 处需要核对`, listenCount && `${listenCount} 处建议听一下`].filter(Boolean).join('，')
    : notes ? '没发现问题' : '还没有音符';
  const missingRows = missing.map(({ r, t, count, tag, text }, i) => `<li>${action('missing' + i, `
      <span class="health-where"><strong>${esc(healthTrackName(p, r + 1))}</strong><span class="health-time"><span aria-hidden="true">·</span> ${listTime(t)}</span><small class="health-alert">${tag}</small></span>
      <span class="health-copy">${esc(text(count))}</span>
      <span class="health-locate">${ic('arrow', 14)}定位</span>`, 'health-row')}</li>`).join('');
  const rows = missingRows + issues.map((issue, i) => {
    const { t, track } = issue;
    const tr = p.tracks[track - 1];
    const name = healthTrackName(p, track);
    return `<li>${action('issue' + i, `
      <span class="health-where"><strong>${esc(name)}</strong><span class="health-time"><span aria-hidden="true">·</span> ${listTime(t)}</span>${tr.mute ? '<small>静音</small>' : ''}${issue.level === 'listen' ? '<small>建议听一下</small>' : ''}</span>
      <span class="health-copy">${esc(issue.message)}</span>
      <span class="health-locate">${ic('arrow', 14)}定位</span>`, 'health-row')}</li>`;
  }).join('');
  modal('音乐体检', `<div id="adapt" class="health-dialog">
    <div class="health-summary"><strong>${summary}</strong>
      <div id="ad-scope">${scope}</div>
      ${notes && !total && !missing.length ? '<div>材料在「放进游戏」里检查</div>' : ''}
      ${total > issues.length ? `<div>只列出前 ${issues.length} 处，另有 ${total - issues.length} 处</div>` : ''}
    </div>
    ${rows ? `<ul id="ad-issues" aria-label="检查结果">${rows}</ul>` : ''}
  </div>`);
  dlg.querySelector('.dfoot').remove();
  missing.forEach(({ r, t, ids }, i) => {
    (dlg as HTMLDialogElement).querySelector<HTMLButtonElement>('#ad-missing' + i).onclick = () => {
      if (p !== state.p || p.revision !== revision) return tip('工程已变化，请重新检查');
      chooseTrack(r);
      state.folded.delete(groupName(p.tracks[r]));
      state.selected = state.writing ? ids : [];
      state.edit = null;
      state.range = null;
      dlg.close();
      state.scroll = Math.max(0, t * state.z - viewWidth() / 2);
      seek(t);
      revealTrack();
      revealNote(ids);
      autosave();
    };
  });
  const buttons = (dlg as HTMLDialogElement).querySelectorAll<HTMLButtonElement>('#ad-issues button[id^="ad-issue"]');
  buttons.forEach((button, i) => {
    button.onclick = () => {
      if (p !== state.p || p.revision !== revision) return tip('工程已变化，请重新检查');
      const { track, noteId, t, detail } = issues[i];
      const tr = p.tracks[track - 1];
      const ids = [noteId];
      if (detail.kind === 'leap') ids.push(detail.from.id);
      if (detail.kind === 'overlap') ids.push(detail.other.id);
      if (detail.kind === 'density') {
        for (const hit of detail.triggers)
          if (hit.track === track && !ids.includes(hit.id)) ids.push(hit.id);
      }
      const clips = tr.clips.filter((c) => c.ns.some((n) => ids.includes(n.id)));
      chooseTrack(track - 1);
      state.folded.delete(groupName(tr));
      state.selected = state.writing ? ids : [];
      state.sel = state.writing ? [] : clips.map((c) => c.id);
      state.edit = null;
      state.range = null;
      dlg.close();
      const width = viewWidth();
      const previousX = detail.kind === 'leap' ? detail.from.t * state.z : t * state.z;
      const targetX = t * state.z;
      const left = Math.min(previousX, targetX), right = Math.max(previousX, targetX);
      state.scroll = Math.max(0, right - left + 32 < width ? (left + right - width) / 2 : targetX - width / 2);
      seek(t);
      revealTrack();
      revealNote(ids);
      document.querySelector<HTMLButtonElement>('#menus [data-a="menu:4"]')?.focus({ preventScroll: true });
      autosave();
    };
  });
  (dlg as HTMLDialogElement).querySelector<HTMLButtonElement>('[data-a="dismiss"]')?.focus({ preventScroll: true });
}

export function adaptDialog(tool: 'fit' | 'health') {
  if (!state.p || state.trial) return tip('请先打开工程并结束试改');
  pause();
  const p = state.p,
    revision = p.revision,
    report = health(p);
  if (tool === 'health')
    return healthDialog(p, report, `检查了全曲 ${p.tracks.length} 条音轨（包括静音和折叠的）`);
  const scope = `全曲 ${p.tracks.length} 条音轨，${report.notes} 个音`;
  if (tool !== 'fit') return;
  modal('整曲变速与移调', layout(p, report));
  const root = dlg.querySelector('#adapt'),
    form = root.closest('form'),
    get = (id) => form.querySelector('#ad-' + id);
  get('scope').textContent = scope;
  get('file').hidden = !p.ref;
  const actions = get('actions');
  const previews = [get('before'), get('hear')];
  const idle = () => '从 ' + fmt(state.cursor) + ' 试听乐谱 · 最多 15 秒';
  const status = root.querySelector('output');
  const active = () => root.isConnected && dlg.open && p === state.p && p.revision === revision;
  let player: { stop(): void }, timer: ReturnType<typeof setTimeout>;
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
  const options = () => ({
    speed: value('speed'),
    shift: value('pitch'),
    gap: !get('preserve').checked&&get('phrases').checked ? value('gap') : 8,
    original: get('original')?.checked,
    exact: get('exact').checked,
    phrases: get('preserve').checked?'preserve' as const:get('phrases').checked,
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

      const fit = best.meanMs < 10 ? '节奏几乎对齐' : best.meanMs < 25 ? '节奏基本对齐' : '节奏仍有偏差';
      get('suggest').title =
        `${fit}（平均差 ${(best.meanMs / 1000).toFixed(2)} 秒，原来 ${(current.meanMs / 1000).toFixed(2)} 秒）` +
        (best.merged ? `，有 ${best.merged} 处两个音会并成一下` : '');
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
      get('preserve').checked?'保留完整音域':get('phrases').checked ? '按乐句调整' : '逐个音调整',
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
    get('phrases').disabled=get('preserve').checked;
    get('phrases-hint').textContent = phrases
      ? '尽量少在同一句里换八度。仍超出音域时，再单独调整。'
      : '只把超出音域的音符逐个升降八度。';
    get('gap').disabled = get('pause').inert = !phrases || get('preserve').checked;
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
        ['挪了位置的音', s.retimed + ' / ' + s.count],
        ['改了音高的音', s.moved],
        [
          '离节拍平均差',
          compare((opt.exact ? baseline : 0).toFixed(1), s.meanMs.toFixed(1)) + ' 毫秒',
        ],
        ['重复的音', compare(report.counts.overlap ?? 0, s.collisions)],
        ['离节拍最多差', s.maxMs.toFixed(1) + ' 毫秒'],
        ['乐句', s.phrases + ' 句'],
        ['一句里跳八度', s.changes + ' 处'],
        ['单独挪了八度的音', s.folded],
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
  root.oninput = () => {
    stop();
    status.textContent = idle();
    metrics();
  };
  stop();
  status.textContent = idle();
  metrics();
  get('speed').focus({ preventScroll: true });
  root.parentElement.scrollTop = 0;
}
