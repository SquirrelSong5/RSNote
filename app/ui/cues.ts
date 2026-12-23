import { type Cue, cueLimit, editCues } from '../domain/cues.ts';
import { fmt } from '../domain/score.js';
import { state } from './session.js';
import { btn, esc, hideTip, reason, tip, tool } from './dom.js';
import { update } from './history.js';
import { cueBuffer, ctx, pause } from './audio.js';

const names = { vocal: '人声', effect: '音效' };
const active = () => state.p && !state.trial;
/** 选一个录音文件，放到播放头的位置。 */
export function addCue() {
  if (!active()) return tip('请先打开工程并结束试改');
  pause();
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.wav,.ogg,.flac,.mp3';
  input.onchange = () => {
    if (input.files[0]) void place(input.files[0]).catch((e) => tip(reason(e) || '这个录音打不开'));
  };
  input.click();
}
async function place(file: File) {
  if (file.size > cueLimit) throw Error('录音不能超过 64 MiB');
  const p = state.p;
  tip('正在读取录音…');
  const cue: Cue = await window.desktop.sample('cue', {
    kind: 'vocal',
    t: Math.floor(state.cursor),
    volume: 1,
    bytes: new Uint8Array(await file.arrayBuffer()),
    name: file.name,
  });
  await cueBuffer(cue);
  if (state.p !== p || !active()) return;
  const next = editCues(p.cues, (p.cues ?? []).length, cue);
  state.collapsed = false;
  update('添加录音', () => (p.cues = next));
  hideTip();
}
/** 点录音片段：调音量、分人声或音效、删除。 */
function openCue(i: number, button: HTMLElement) {
  document.querySelector('.cue-editor')?.remove();
  const p = state.p, c: Cue = p.cues[i];
  const box = document.createElement('div');
  box.className = 'cue-editor';
  box.popover = 'auto';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', c.name);
  box.innerHTML = `<b>${esc(c.name)}</b>
    <label>音量<input type="range" min="1" max="100" value="${Math.round(c.volume * 100)}"></label>
    <div class="btn-row"><div class="segmented" role="group" aria-label="类型">${(['vocal', 'effect'] as const)
      .map((kind) => btn({ 'data-kind': kind }, names[kind], '', '', false, c.kind === kind)).join('')}</div>
    ${tool({ 'data-remove': '' }, '', { icon: 'close', hint: '删除录音' })}</div>`;
  const change = (label: string, next: Cue | null) => {
    if (state.p !== p || !p.cues.includes(c)) return;
    box.hidePopover();
    update(label, () => (p.cues = editCues(p.cues, p.cues.indexOf(c), next)));
    document.querySelector<HTMLElement>(`[data-cue="${i}"]`)?.focus({ preventScroll: true });
  };
  const volume = box.querySelector('input');
  volume.onchange = () => change('录音音量', { ...c, volume: volume.valueAsNumber / 100 });
  box.onclick = (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button');
    if (b?.dataset.kind && b.dataset.kind !== c.kind) change('录音类型', { ...c, kind: b.dataset.kind as Cue['kind'] });
    if (b?.dataset.remove !== undefined) change('删除录音', null);
  };
  box.onkeydown = (e) => e.stopPropagation();
  box.ontoggle = (e) => {
    if (e.newState === 'closed') box.remove();
  };
  document.body.append(box);
  box.showPopover();
  const at = button.getBoundingClientRect();
  box.style.left = Math.max(5, Math.min(at.x, innerWidth - box.offsetWidth - 6)) + 'px';
  box.style.top = at.bottom + 4 + 'px';
  volume.focus({ preventScroll: true });
}
export function cueRows(lines: string, x: (n: number) => number, selection: string) {
  const list: Cue[] = state.p.cues ?? [];
  const rows: { kind: Cue['kind']; end: number; html: string }[] = [];
  for (const [i, c] of [...list.entries()].sort((a, b) => a[1].t - b[1].t)) {
    let row = rows.find((r) => r.kind === c.kind && r.end <= c.t);
    if (!row) {
      row = { kind: c.kind, end: 0, html: '' };
      rows.push(row);
    }
    row.end = c.t + c.duration * 10;
    const start = x(c.t),
      width = c.duration * 10 * state.z;
    if (start + width < 0 || start > innerWidth) continue;
    const left = Math.max(0, -start);
    row.html += `<button type="button" class="cue-clip" data-cue="${i}" data-tip="${esc(c.name)} · ${fmt(c.t)} · ${c.duration.toFixed(2)} 秒 · 拖动移拍" style="left:${start}px;width:${Math.max(width, 4)}px"><canvas style="left:${left}px"></canvas><span style="left:${left + 5}px">${esc(c.name)}　${Math.round(c.volume * 100)}%</span></button>`;
  }
  return rows
    .map(
      (r) =>
        `<div class="tr lane cue-row ${r.kind}"><div class="rail"><span>${names[r.kind]}</span></div><div class="strip">${lines + r.html + selection}</div></div>`,
    )
    .join('');
}
export function bindCues(root: HTMLElement) {
  root.querySelectorAll<HTMLButtonElement>('[data-cue]').forEach((button) => {
    const i = +button.dataset.cue,
      c: Cue = state.p.cues[i];
    const canvas = button.querySelector('canvas');
    const offset = parseFloat(canvas.style.left),
      width = c.duration * 10 * state.z;
    canvas.width = Math.max(1, Math.ceil(Math.min(innerWidth, width - offset)));
    canvas.height = 24;
    cueBuffer(c)
      .then((buf: AudioBuffer) => {
        if (!canvas.isConnected) return;
        const g = canvas.getContext('2d'),
          data = buf.getChannelData(0),
          step = data.length / width;
        g.fillStyle = getComputedStyle(button).color;
        for (let j = 0; j < canvas.width; j++) {
          const a = (j + offset) * step;
          let peak = 0;
          for (
            let k = Math.floor(a);
            k < Math.min(data.length, a + step);
            k += Math.max(1, Math.floor(step / 80))
          )
            peak = Math.max(peak, Math.abs(data[k]));
          g.fillRect(j, 12 - peak * 12, 1, Math.max(1, peak * 24));
        }
      })
      .catch(() => (button.dataset.tip = '无法解码音频'));
    let moved = false;
    button.onclick = () => {
      if (!moved) openCue(i, button);
      moved = false;
    };
    button.onpointerdown = (e) => {
      if (state.trial || e.button !== 0) return;
      moved = false;
      pause();
      button.setPointerCapture(e.pointerId);
      let t = c.t;
      button.onpointermove = (ev) => {
        if (Math.abs(ev.clientX - e.clientX) < 3 && !moved) return;
        moved = true;
        t = Math.min(359999, Math.max(0, c.t + Math.round((ev.clientX - e.clientX) / state.z)));
        button.style.transform = 'translateX(' + (t - c.t) * state.z + 'px)';
      };
      button.onpointercancel = () => {
        button.onpointermove = null;
        button.style.transform = '';
        moved = false;
      };
      button.onpointerup = () => {
        button.onpointermove = null;
        if (t !== c.t && state.p.cues[i] === c)
          update('移动声音片段', () => (state.p.cues = editCues(state.p.cues, i, { ...c, t })));
      };
    };
  });
}
