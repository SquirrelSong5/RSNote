import { eventsFor, planSounds } from '../domain/sound-plan.ts';
import { applyRelease } from '../domain/note-timing.ts';
import { bank, ctx, cueBuffer, pause } from './audio.js';
import { player } from './engineering-player.ts';
import { outputBank } from './engineering-range.ts';
import { state } from './session.js';
import { ic } from './dom.js';

type Side = 'source' | 'output';

// Both buttons start from the same passage, without routing or building blocks.
export function modePreview(panel: HTMLElement) {
  const q = state.p;
  const [start, until] = state.range ?? [0, Infinity];
  const message = panel.querySelector<HTMLElement>('#preview-message');
  const button = (side: Side) => panel.querySelector<HTMLButtonElement>('#playback-' + side);
  let current: Side;
  let output: ReturnType<typeof outputBank>;
  let vanilla: ReturnType<typeof outputBank>;
  function status(playing: boolean) {
    for (const side of ['source', 'output'] as const) {
      const active = playing && side === current;
      const label = side === 'source' ? '原谱' : '游戏效果';
      button(side).setAttribute('aria-pressed', String(active));
      const text = (active ? '停止' : '试听') + label;
      button(side).setAttribute('aria-label', text);
      button(side).innerHTML = ic(active ? 'stop' : 'play', 14) + text;
    }
  }
  const audio = player(ctx, () => current === 'source' ? bank : output(),
    () => ({ gain: 1, pan: 0 }), () => {}, status,
    err => { message.textContent = err.message; }, () => current === 'source', q.samples,
    () => current === 'output' && q.buildSoundScheme ? vanilla() : undefined);
  function stop() {
    audio.stop();
    message.textContent = '';
  }
  function play(side: Side) {
    const toggleOff = audio.playing && current === side;
    stop();
    if (toggleOff) return;
    current = side;
    pause();
    const source = eventsFor({ ...q, buildSoundScheme: undefined }, start, until, 'full', 'recordings');
    if (typeof source === 'string') throw new Error(source);
    const cues = (q.cues ?? []).filter(c => c.t >= start && c.t < until);
    const first = cues.reduce((at, cue) => Math.min(at, cue.t), source[0]?.t ?? Infinity);
    const end = cues.reduce((at, cue) => Math.max(at, cue.t + Math.ceil(cue.duration * 10)),
      (source.at(-1)?.t ?? start) + 1);
    if (!Number.isFinite(first)) throw new Error('这里没有可试听的音符，请检查选区和静音状态。');
    if (side === 'source') return audio.start(source, first, end, cues, cueBuffer);
    const sounds = planSounds(q, { start, end: until });
    if (!sounds.issues.some(i => i.level === 'error')) applyRelease(q, sounds);
    const issue = sounds.issues.find(i => i.level === 'error' || i.code === 'target');
    if (issue) throw new Error(issue.message);
    const pureVanilla = (q.buildSoundScheme ?? q.buildRange) === 'vanilla';
    const plan = { gameVersion: q.gameVersion, range: sounds.range, sounds, pureVanilla };
    output = outputBank(q, plan);
    vanilla = outputBank(q, plan, true);
    const notes = sounds.events.map(sound => ({ i: sound.i, k: sound.k, t: sound.t, sound }));
    if (!notes.length && (pureVanilla || !cues.length)) throw new Error('当前模式下没有可播放的声音。');
    return audio.start(notes, first, Math.max(end, (notes.at(-1)?.t ?? start) + 1),
      pureVanilla ? [] : cues, cueBuffer);
  }
  for (const side of ['source', 'output'] as const) {
    button(side).onclick = () => {
      try { void play(side); }
      catch (error) { message.textContent = error.message; }
    };
  }
  status(false);
  return stop;
}
