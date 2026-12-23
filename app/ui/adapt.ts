import { state } from './session.js';
import { dlg, modal, tip, esc, ic, listTime } from './dom.js';
import { update } from './history.js';
import { chooseTrack, revealTrack, viewWidth } from './workspace.js';
import { groupName } from './groups.js';
import { revealNote } from './roll-pitch.ts';
import { autosave } from './projects.js';
import { audioRef, decodeRef, pause, seek, audition } from './audio.js';
import { clamp } from '../domain/score.js';
import { validate } from '../domain/validate.js';
import { adaptScore, health, scaleView } from '../domain/adapt.ts';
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
function layout(p: Score) {
  return `<div id="adapt">
    <div class="ad-fields">${number('speed', '速度', 1, 0.5, 2, '倍', 'any')}${number('pitch', '移调', 0, -24, 24, '半音')}</div>
    ${p.ref ? '<label class="ad-setting"><strong>原曲一起变</strong><input id="ad-sync" type="checkbox" role="switch" checked></label>' : ''}
    <div id="ad-error" role="alert"></div>
    <div id="ad-actions">${action('before', ic('speaker', 14) + '听原来的')}${action('hear', ic('speaker', 14) + '听改后的')}${action('apply', '应用', 'white')}</div>
    <output role="status"></output>
  </div>`;
}

function healthTrackName(p: Score, track: number) {
  const { name } = p.tracks[track - 1];
  return p.tracks.some((other, index) => index !== track - 1 && other.name === name)
    ? `${name}（轨 ${track}）` : name;
}

function healthDialog(p: Score, report: ReturnType<typeof health>) {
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
  type Missing = { r: number; t: number; ids: string[]; count: number; text: (n: number) => string };
  const causes = new Map<string, Missing>();
  const add = ({ r, t, noteId }: { r: number; t: number; noteId: string }, key: string, text: Missing['text']) => {
    const id = [r, key].join('/');
    const row = causes.get(id);
    if (!row || t < row.t) causes.set(id, { r, t, ids: [noteId], count: (row?.count ?? 0) + 1, text });
    else {
      row.count++;
      if (t === row.t) row.ids.push(noteId);
    }
  };
  for (const s of silentNotes) add(s, s.code, (n) =>
    // 缺录音的原因带着音高，逐个音列会刷屏，每条轨只列一行。
    `${n} 个音在游戏里不响：${s.code === 'recording-missing' ? '没有匹配的录音' : s.message}`);
  for (const s of unrecorded) add(s, '', (n) => `${n} 个音没有匹配的录音，试听时不响`);
  const missing = [...causes.values()];
  const total = factCount + listenCount;
  const row = (id: string, track: number, t: number, text: string) => `<li>${action(id, `
      <span class="health-copy">${esc(text)}</span>
      <span class="health-where">${esc(healthTrackName(p, track))} · ${listTime(t)}</span>`, 'health-row')}</li>`;
  const rows = missing.map(({ r, t, count, text }, i) => row('missing' + i, r + 1, t, text(count))).join('') +
    issues.map((issue, i) => row('issue' + i, issue.track, issue.t, issue.message)).join('');
  modal('音乐体检', `<div id="adapt" class="health-dialog">
    ${rows ? `<ul id="ad-issues" aria-label="检查结果">${rows}</ul>` : `<p>${notes ? '没发现问题' : '还没有音符'}</p>`}
    ${total > issues.length ? `<p>只列出前 ${issues.length} 处，另有 ${total - issues.length} 处</p>` : ''}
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
    return healthDialog(p, report);
  if (tool !== 'fit') return;
  modal('变速和移调', layout(p));
  const root = dlg.querySelector('#adapt'),
    form = root.closest('form'),
    get = (id) => form.querySelector('#ad-' + id);
  const actions = get('actions');
  const previews = [get('before'), get('hear')];
  const status = root.querySelector('output');
  const active = () => root.isConnected && dlg.open && p === state.p && p.revision === revision;
  let player: { stop(): void }, timer: ReturnType<typeof setTimeout>;
  const stop = () => {
    clearTimeout(timer);
    status.textContent = '';
    for (const button of previews) button.ariaPressed = 'false';
    player?.stop();
    player = null;
  };
  form.querySelector('.dfoot').replaceChildren(actions, status);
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
  dlg.addEventListener('close', stop, { once: true });
  function bind(id: string, fn: () => void | Promise<void>) {
    get(id).onclick = async () => {
      const target = get(id);
      const wasPlaying = target.ariaPressed === 'true' && actions.contains(target);
      stop();
      if (wasPlaying) return;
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
  const options = () => ({ speed: value('speed'), shift: value('pitch') });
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
  function check() {
    let error = '', blocked = false;
    try {
      const opt = options();
      const { project } = adaptScore(p, opt);
      const beyond = silentSounds(trackSounds(project as unknown as Parameters<typeof trackSounds>[0]))
        .filter((s) => ['pitch', 'slots'].includes(s.code)).length;
      blocked = get('sync')?.checked && Math.abs(opt.shift) > 12;
      if (blocked) error = '原曲最多移 12 个半音。移少一点，或关掉「原曲一起变」';
      else if (beyond) error = '有 ' + beyond + ' 个音会超出范围';
      get('hear').disabled = false;
    } catch (e) {
      error = e.message;
      get('hear').disabled = blocked = true;
    }
    get('error').textContent = error;
    get('apply').disabled = blocked;
  }
  bind('apply', async () => {
    const opt = options(),
      { project } = adaptScore(p, opt);
    const apply = (q) => commit('变速和移调', q, scaleView(state, opt.speed));
    if (get('sync')?.checked && (opt.speed !== 1 || opt.shift))
      await withRef(project, opt.speed, opt.shift, apply);
    else apply(project);
  });
  async function hear(project: Score, speed: number, id: 'before' | 'hear') {
    player = await audition(project, state.cursor / speed);
    if (!active()) return stop();
    get(id).ariaPressed = 'true';
    timer = setTimeout(stop, 15000);
  }
  bind('before', () => hear(p, 1, 'before'));
  bind('hear', () => {
    const opt = options();
    return hear(adaptScore(p, opt).project, opt.speed, 'hear');
  });
  root.oninput = () => {
    stop();
    check();
  };
  check();
  get('speed').focus({ preventScroll: true });
}
