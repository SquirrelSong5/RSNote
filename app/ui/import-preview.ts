import { stopShowcase } from './showcase.js';
import { audition, ctx, hush, pause } from './audio.js';
import { $, btn, ic, onModalClose, reason, tip } from './dom.js';
import { fmt } from '../domain/score.js';
import type { ScoreTrack } from '../domain/adapt.ts';

export function previewBar(mixed: boolean) {
  return `${mixed ? '<svg id="material-overview" viewBox="0 0 640 40" preserveAspectRatio="none" role="img" aria-label="上方是原曲波形，下方是所选音轨起音"><path id="material-wave" stroke="currentColor"/><path id="material-onsets" stroke="var(--tool-accent)" stroke-width="2"/><path id="material-cursor" stroke="currentColor" stroke-width="2" d="M0 0V40"/></svg>' : ''}
    <div class="btn-row" id="material-player">
    ${btn({ id: 'material-listen' }, ic('play') + '试听', '', 'light')}
    <input type="range" id="material-position" aria-label="试听起点" min="0" max="1" value="0">
    <output id="material-clock"></output></div>`;
}

// Condense the reference once. Alignment and track toggles only change its scale and origin.
function overview(buffer: AudioBuffer) {
  const samples = buffer.getChannelData(0);
  const levels = new Float32Array(640);
  for (let i = 0; i < samples.length; i += 3) {
    const j = Math.floor((i * levels.length) / samples.length);
    levels[j] = Math.max(levels[j], Math.abs(samples[i]));
  }
  const wave = $('#material-wave');
  wave.setAttribute(
    'd',
    Array.from(levels, (level, j) => {
      const h = Math.min(12, Math.round(18 * level));
      return 'M' + j + ' ' + (13 - h) + 'v' + (2 * h + 1);
    }).join(''),
  );
  return (tracks: ScoreTrack[], end: number, shift: number) => {
    wave.setAttribute(
      'transform',
      'translate(' + (640 * shift) / end + ' 0) scale(' + (buffer.duration * 10) / end + ' 1)',
    );
    const onsets = new Set<number>();
    for (const track of tracks)
      for (const clip of track.clips)
        for (const n of clip.ns) onsets.add(Math.round((n.t * 639) / end));
    $('#material-onsets').setAttribute('d', Array.from(onsets, (x) => 'M' + x + ' 30v8').join(''));
  };
}

// Schedule both streams from the same Web Audio clock, without publishing a reference
// to the editor or changing its cursor during preview.
export function previewPlayer(buffer?: AudioBuffer, lyrics?: [number, string][]) {
  const play = $('#material-listen') as HTMLButtonElement;
  const position = $('#material-position') as HTMLInputElement;
  const draw = buffer && overview(buffer);
  const cursorLine = $('#material-cursor');
  const lyricLine = $('#material-line');
  const clock = $('#material-clock');
  let lineIndex = 0;
  let generation = 0,
    frame = 0;
  let player: Awaited<ReturnType<typeof audition>>, source: AudioBufferSourceNode;
  function show(t: number) {
    cursorLine?.setAttribute('transform', 'translate(' + (640 * t) / +position.max + ' 0)');
    clock.textContent = fmt(t) + ' / ' + fmt(+position.max);
    if (lyrics) {
      while (lineIndex && lyrics[lineIndex][0] > t) lineIndex--;
      while (lyrics[lineIndex + 1]?.[0] <= t) lineIndex++;
      const line = lyrics[lineIndex];
      const text = fmt(line[0]) + '　' + line[1];
      if (text !== lyricLine.textContent) lyricLine.textContent = text;
    }
  }
  function stop() {
    generation++;
    cancelAnimationFrame(frame);
    player?.stop();
    source?.stop();
    player = source = undefined;
    play.innerHTML = ic('play') + '试听';
    show(+position.value);
  }
  position.oninput = stop;
  onModalClose(() => {
    stop();
    hush();
  });
  return (tracks: ScoreTrack[], shift: number) => {
    stop();
    const end = Math.max(
      1,
      ...tracks.flatMap((t) => t.clips.map((c) => c.b + 10)),
      buffer ? Math.ceil(buffer.duration * 10) + shift : 0,
    );
    draw?.(tracks, end, shift);
    position.max = String(end);
    show(+position.value);
    play.disabled = !tracks.length && !buffer;
    play.onclick = async () => {
      if (player) return stop();
      if (!$('#home').hidden) stopShowcase();
      pause();
      const token = ++generation;
      const cursor = +position.value >= end ? 0 : +position.value;
      try {
        const next = await audition({ tracks }, cursor);
        if (token !== generation) return next.stop();
        player = next;
        if (buffer && cursor - shift < buffer.duration * 10) {
          source = ctx.createBufferSource();
          source.buffer = buffer;
          const volume = ctx.createGain();
          volume.gain.value = 0.44;
          source.connect(volume).connect(ctx.destination);
          source.start(
            player.start + Math.max(0, shift - cursor) / 10,
            Math.max(0, cursor - shift) / 10,
          );
        }
        play.innerHTML = ic('pause') + '停止';
        function tick() {
          const t = player.position();
          if (t >= end) {
            position.value = String(cursor);
            return stop();
          }
          position.value = String(Math.floor(t));
          show(t);
          frame = requestAnimationFrame(tick);
        }
        tick();
      } catch (err) {
        if (token !== generation) return;
        stop();
        tip('试听不了。' + reason(err));
      }
    };
  };
}
