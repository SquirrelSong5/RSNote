import { setChoice } from './choices.js';
import { creditsText, hasRecordings } from '../domain/project-credits.ts';
import { btn, dlg, modal, onModalClose, tip } from './dom.js';
import { clock } from '../domain/score.js';
import { state } from './session.js';
import { audioRef, ctx, pause } from './audio.js';
import { output } from './projects.js';
import {
  separate,
  stemAudio,
  stemLimit,
  stemNames,
  stemWave,
  type Stem,
  type Stems,
} from '../domain/stems.ts';

const heard: Stem[] = ['bass', 'melody', 'drums', 'treble'];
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
  // 用时间尺上框的那段。没框就从播放头开始，一次能处理多长就多长。
  const cursor = Math.floor(state.cursor);
  const begin = state.range?.[0] ?? (cursor >= first && cursor < last ? cursor : first);
  const start = Math.max(first, begin),
    end = Math.min(last, start + limit, state.range?.[1] ?? last);
  if (start >= end) return tip('框选的这段没有原曲');
  modal(
    '分离声部',
    `<div id="stems">
    <p>${clock(start)} – ${clock(end)} · 分得不干净，仅供听辨</p>
    <div class="btn-row"><div class="segmented" role="group" aria-label="声部">${heard
      .map((id) => btn({ 'data-stem': id }, stemNames[id], '', '', false, false)).join('')}</div>
      ${btn({ id: 'stem-stop' }, '停止', '', 'light', true)}
      <span class="fill"></span>
      ${btn({ id: 'stem-export' }, '导出 WAV', '', 'light', true)}
    </div>
    <output role="status"></output>
  </div>`,
    undefined,
  );
  const root = document.querySelector<HTMLElement>('#stems')!;
  const button = (key: string) => root.querySelector<HTMLButtonElement>('#stem-' + key)!;
  const buttons = root.querySelectorAll<HTMLButtonElement>('[data-stem]');
  const status = root.querySelector('output')!;
  const active = () =>
    root.isConnected && dlg.open && state.p === p && p.revision === revision && ref === audioRef;
  let key: Stem,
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
  button('stop').onclick = stop;
  async function checkpoint(progress: number) {
    status.textContent = '正在分离… ' + Math.round(progress * 100) + '%';
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (!active()) throw Error('工程已更改，请重新打开');
  }
  async function act(action: 'play' | 'export', keepPosition = false) {
    root.inert = true;
    try {
      if (!active()) throw Error('工程已更改，请重新打开');
      if (!keepPosition) stop();
      if (action === 'play') await ctx.resume();
      parts ??= await separate(
        {
          sampleRate: ref.sampleRate,
          data: ref.getChannelData(0),
          right: ref.numberOfChannels > 1 ? ref.getChannelData(1) : undefined,
        },
        p.shift,
        start,
        end,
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
        status.textContent = '';
      } else {
        const ok = await output(p.name + '-' + key + '.wav', stemWave(pcm), key !== 'original' && hasRecordings(p) ? creditsText(p) : undefined);
        status.textContent = ok ? '已导出' + label : '';
      }
    } catch (e) {
      stop();
      status.textContent = e.message;
    } finally {
      root.inert = false;
    }
  }
  for (const b of buttons)
    b.onclick = () => {
      key = b.dataset.stem as Stem;
      setChoice(buttons, b);
      button('export').disabled = false;
      void act('play', !!source);
    };
  button('export').onclick = () => void act('export');
}
