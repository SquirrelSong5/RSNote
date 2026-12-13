import { choices } from './choices.js';
import { dlg, modal, onModalClose, tip, esc, tool } from './dom.js';
import { state } from './session.js';
import { audioRef, ctx, pause } from './audio.js';
import { output } from './projects.js';
import { fmt } from '../domain/score.js';
import { analyze } from '../domain/adapt-audio.ts';
import {
  separate,
  stemAudio,
  stemLimit,
  stemNames,
  stemWave,
  type Stem,
  type Stems,
} from '../domain/stems.ts';

export function stemsDialog() {
  const p = state.p,
    ref = audioRef;
  if (!p?.ref || !ref) return tip('请先导入原曲，等待音频加载完成');
  pause();
  const revision = p.revision,
    limit = stemLimit(ref.sampleRate);
  const first = Math.max(0, p.shift),
    last = Math.min(360000, p.shift + Math.ceil(ref.duration * 10));
  if (first >= last) return tip('原曲不在工程时间范围内');
  const cursor = Math.floor(state.cursor);
  const from = cursor >= first && cursor < last ? cursor : first;
  const [a, b] = state.range ?? state.loop ?? [from, Math.min(last, from + 300, from + limit)];
  modal(
    '本地声部分离',
    `<div id="stems">
    <p>${esc(p.ref.name)} · 本地 DSP 近似分离，频段会串音，无法精确隔离人声或乐器。</p>
    <div class="btn-row">
      <label>起点（刻）<input type="number" required min="0" max="359999" value="${a}"></label>
      <label>终点（刻）<input type="number" required min="1" max="360000" value="${b}"></label>
      <button type="button" class="light" id="stem-all">整首原曲</button>
    </div>
    <p>原曲范围 ${first}–${last} 刻 · 每次最多 ${limit} 刻 · 只处理重叠部分</p>
    <div class="btn-row" role="group" aria-label="独奏声部"></div>
    <div class="btn-row">
      ${tool({ id: 'stem-play' }, '循环试听', { icon: 'speaker', size: 14, cls: 'white' })}
      <button type="button" class="light" id="stem-stop" disabled>停止</button>
      <button type="button" class="light" id="stem-analysis">辅助扒谱</button>
      <button type="button" class="light" id="stem-export">导出 WAV</button>
    </div>
    <output role="status">选好声部后直接试听。播放时可切换声部，比较同一位置。</output>
    <div id="stem-notes"></div>
  </div>`,
    undefined,
  );
  const root = document.querySelector<HTMLElement>('#stems')!;
  const button = (key: string) => root.querySelector<HTMLButtonElement>('#stem-' + key)!;
  const [start, end] = Array.from(root.querySelectorAll('input'));
  const status = root.querySelector('output')!,
    notes = root.querySelector('#stem-notes')!;
  const active = () =>
    root.isConnected && dlg.open && state.p === p && p.revision === revision && ref === audioRef;
  let key: Stem = 'melody',
    parts: Stems,
    source: AudioBufferSourceNode,
    origin = 0;
  function stop() {
    source?.stop();
    source?.disconnect();
    source = null;
    button('stop').disabled = true;
  }
  onModalClose(() => {
    stop();
    parts = null;
  });
  function reset() {
    stop();
    parts = null;
    status.textContent = '已更改范围，请重新试听或分析。';
    notes.textContent = '';
  }
  start.oninput = end.oninput = reset;
  button('all').onclick = () => {
    start.value = String(first);
    end.value = String(last);
    reset();
  };
  button('stop').onclick = () => {
    stop();
    status.textContent = '已停止试听';
  };
  async function checkpoint(progress: number) {
    status.textContent = '本地处理中… ' + Math.round(progress * 100) + '%';
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (!active()) throw Error('工程已更改，请重新打开');
  }
  async function act(action: 'play' | 'analysis' | 'export', keepPosition = false) {
    root.inert = true;
    try {
      if (!active()) throw Error('工程已更改，请重新打开');
      if (!start.checkValidity() || !end.checkValidity())
        throw Error('请输入 0 到 360000 之间的整数刻');
      if (!keepPosition) stop();
      if (action === 'play') await ctx.resume();
      parts ??= await separate(
        {
          sampleRate: ref.sampleRate,
          data: ref.getChannelData(0),
          right: ref.numberOfChannels > 1 ? ref.getChannelData(1) : undefined,
        },
        p.shift,
        start.valueAsNumber,
        end.valueAsNumber,
        checkpoint,
      );
      if (!active()) return;
      const pcm = stemAudio(parts, key),
        label = stemNames[key];
      if (action === 'play') {
        const buf = ctx.createBuffer(1, pcm.data.length, pcm.sampleRate);
        buf.getChannelData(0).set(pcm.data);
        stop();
        source = ctx.createBufferSource();
        source.buffer = buf;
        source.loop = true;
        source.connect(ctx.destination);
        if (!keepPosition) origin = ctx.currentTime;
        source.start(0, (ctx.currentTime - origin) % buf.duration);
        button('stop').disabled = false;
        status.textContent = `正在循环 · ${label} · ${buf.duration.toFixed(2)} 秒`;
      } else if (action === 'export') {
        const ok = await output(p.name + '-' + key + '.wav', stemWave(pcm));
        status.textContent = ok ? '已导出单声道 WAV · ' + label : '已取消导出';
      } else {
        const result = await analyze(pcm, checkpoint);
        if (!active()) return;
        status.textContent = `${label} · BPM ${result.bpm ?? '未确定'} · ${result.notes.length} 个候选音，仅供听辨，不写入工程`;
        notes.textContent = result.notes
          .map((n) => {
            const name =
              'C C♯ D D♯ E F F♯ G G♯ A A♯ B'.split(' ')[n.midi % 12] +
              (Math.floor(n.midi / 12) - 1);
            return `${fmt(n.t)}　${n.t} 刻　${name}　置信度 ${Math.round(n.confidence * 100)}%`;
          })
          .join('\n');
        const transfer = document.createElement('button');
        transfer.className = 'light';
        transfer.type = 'button';
        transfer.textContent = '到谱面校对候选音';
        transfer.onclick = async () => {
          const { adaptDialog } = await import('./adapt.ts');
          if (!active()) return;
          dlg.addEventListener(
            'close',
            () =>
              adaptDialog({
                analysis: result,
                start: start.valueAsNumber,
                end: end.valueAsNumber,
                label,
              }),
            { once: true },
          );
          dlg.close();
        };
        notes.prepend(transfer, document.createTextNode('\n'));
      }
    } catch (e) {
      stop();
      status.textContent = e.message;
    } finally {
      root.inert = false;
    }
  }
  choices(
    root.querySelector('[role=group]'),
    Object.entries(stemNames),
    key,
    (id: Stem) => {
      key = id;
      notes.textContent = '';
      status.textContent = '已选 · ' + stemNames[key];
      if (source) void act('play', true);
    },
    'data-stem',
  );
  for (const action of ['play', 'analysis', 'export'] as const)
    button(action).onclick = () => void act(action);
}
