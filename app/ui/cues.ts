import { type Cue, cueLimit, editCues } from '../domain/cues.ts';
import { fmt } from '../domain/score.js';
import { state } from './session.js';
import { optionTags } from './choices.js';
import { btn, esc, modal, onModalClose, dlg, tip, tool } from './dom.js';
import { update } from './history.js';
import { cueBuffer, ctx, pause } from './audio.js';

const names = { vocal: '人声', effect: '音效' };
export function cuesDialog(i = NaN, initial: Cue['kind'] = 'vocal') {
  if (!state.p || state.trial) return tip('请先打开工程并结束试改');
  pause();
  const p = state.p,
    list: Cue[] = p.cues ?? [],
    item = list[i];
  const index = item ? i : list.length;
  modal(
    '人声与独立音效',
    `
 <section id="cue-editor">
 <p>用命令播放完整录音，伴奏仍由音符盒演奏。请使用有权分发的人声或合成音。</p>
 <label>片段<select id="cue-list">${optionTags([[list.length, '＋ 添加片段'], ...list.map((c, j) => [j, names[c.kind] + ' · ' + fmt(c.t) + ' · ' + c.name])], index)}</select></label>
 ${item ? '<p>' + esc(item.name) + '　' + item.duration.toFixed(2) + ' 秒</p>' : `<label>录音文件${btn({ id: 'cue-browse' }, '选择音频…', '', 'light')}</label><input id="cue-file" type="file" hidden accept=".wav,.ogg,.flac,.mp3">`}
 <label>音轨<select id="cue-kind"><option value="vocal">人声</option><option value="effect">电子音与音效</option></select></label>
 <label>起点（红石刻）<input id="cue-t" type="number" required min="0" max="359999" value="${item?.t ?? Math.floor(state.cursor)}"></label>
 <label>音量（%）<input id="cue-volume" type="number" min="1" max="100" required value="${Math.round(100 * (item?.volume ?? 1))}"></label>
 ${item ? `<div class="btn-row">${btn({ id: 'cue-hear' }, '试听片段')}${btn({ id: 'cue-remove' }, '删除片段')}</div>` : ''}
 <p>在音轨上拖动对齐，点击片段编辑。混合演出请到「结构编辑器」导出交付包，包含资源包和命令方块启动说明。</p>
 <output role="status"></output></section>`,
    async (f) => {
      const v = {
        kind: kind.value as Cue['kind'],
        t: tick.valueAsNumber,
        volume: volume.valueAsNumber / 100,
      };
      const file = input?.files?.[0];
      if (!item && (!file || file.size > cueLimit)) {
        f.querySelector('output').textContent = '请选择 64 MiB 以内的音频';
        get('browse').focus();
        return false;
      }
      const button = f.querySelector('[type=submit]');
      button.disabled = true;
      try {
        f.querySelector('output').textContent = '正在准备音频…';
        const c = item
          ? { ...item, ...v }
          : await window.desktop.sample('cue', {
              ...v,
              bytes: new Uint8Array(await file.arrayBuffer()),
              name: file.name,
            });
        await cueBuffer(c);
        if (!f.isConnected || !dlg.open || state.p !== p) return false;
        const next = editCues(list, index, c);
        update(item ? '编辑声音片段' : '添加声音片段', () => (p.cues = next));
        return p.cues === next;
      } finally {
        button.disabled = false;
      }
    },
    item ? '应用' : '加入音轨',
  );
  const get = (id: string) => dlg.querySelector('#cue-' + id) as HTMLInputElement;
  const select = get('list'),
    kind = get('kind'),
    tick = get('t'),
    volume = get('volume'),
    input = get('file');
  if (input) {
    const browse = get('browse');
    browse.onclick = () => input.click();
    input.onchange = () => {
      browse.textContent = input.files[0]?.name ?? '选择音频…';
      dlg.querySelector('#cue-editor output').textContent = '';
    };
  }
  kind.value = item?.kind ?? initial;
  let source: AudioBufferSourceNode;
  const stop = () => {
    source?.stop();
    source = null;
  };
  onModalClose(stop);
  select.onchange = () => {
    cuesDialog(+select.value);
    get('list').focus();
  };
  if (item) {
    get('remove').onclick = () => {
      update('删除声音片段', () => (p.cues = editCues(list, index, null)));
      dlg.close();
    };
    get('hear').onclick = async () => {
      if (source) {
        stop();
        get('hear').textContent = '试听片段';
        return;
      }
      await ctx.resume();
      const buf = await cueBuffer(item);
      if (!select.isConnected || !dlg.open) return;
      const s = (source = ctx.createBufferSource()),
        gain = ctx.createGain();
      gain.gain.value = volume.valueAsNumber / 100;
      s.buffer = buf;
      s.connect(gain).connect(ctx.destination);
      s.onended = () => {
        if (source === s) {
          source = null;
          if (select.isConnected) get('hear').textContent = '试听片段';
        }
      };
      get('hear').textContent = '停止';
      s.start();
    };
  }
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
        `<div class="tr lane cue-row ${r.kind}"><div class="rail">${tool('cues:' + r.kind, names[r.kind], { icon: 'plus', size: 14, name: '添加' + names[r.kind] + '片段', hint: '添加声音片段', disabled: !!state.trial })}</div><div class="strip">${lines + r.html + selection}</div></div>`,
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
      if (!moved) cuesDialog(i);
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
