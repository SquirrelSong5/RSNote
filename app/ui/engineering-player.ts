import type { Cue } from '../domain/cues.ts';
import { isNote, type NoteBlock } from './engineering-data.ts';

// Both the cursor and the scheduling horizon use the same audio clock.
export function player(
  ctx: AudioContext,
  getBank: () => Promise<AudioBuffer[]>,
  sound: (b: NoteBlock) => { gain: number; pan: number },
  display: (t: number) => void,
  status: (playing: boolean, from?: number) => void,
  fail: (err: Error) => void,
) {
  const sources = new Set<AudioBufferSourceNode>();
  let readPosition: () => number;
  let token = 0,
    timer: ReturnType<typeof setInterval>,
    playing = false;
  function stop() {
    readPosition = undefined;
    token++;
    clearInterval(timer);
    for (const source of sources) source.stop();
    sources.clear();
    playing = false;
    status(false);
  }
  function fire(bank: AudioBuffer[], b: NoteBlock, at: number) {
    const source = ctx.createBufferSource(),
      gain = ctx.createGain(),
      pan = ctx.createStereoPanner();
    const mix = sound(b);
    source.buffer = bank[b.i];
    source.playbackRate.value = 2 ** ((b.k - 12) / 12);
    gain.gain.value = 0.33 * mix.gain;
    pan.pan.value = mix.pan;
    source.connect(gain).connect(pan).connect(ctx.destination);
    source.onended = () => {
      sources.delete(source);
      source.disconnect();
      gain.disconnect();
      pan.disconnect();
    };
    sources.add(source);
    source.start(at);
  }
  async function start(
    notes: NoteBlock[],
    from: number,
    end: number,
    cues: Cue[] = [],
    decode?: (cue: Cue) => Promise<AudioBuffer>,
  ) {
    stop();
    const id = token;
    playing = true;
    status(true, from);
    try {
      await ctx.resume();
      const bank = await getBank();
      const decoded = await Promise.all(cues.map((c) => decode(c)));
      if (id !== token) return;
      const origin = ctx.currentTime + 0.025;
      readPosition = () => Math.max(from, Math.min(end, from + (ctx.currentTime - origin) * 10));
      cues.forEach((c, i) => {
        if (c.t + c.duration * 10 <= from) return;
        const source = ctx.createBufferSource(),
          gain = ctx.createGain();
        gain.gain.value = c.volume * 0.33;
        source.buffer = decoded[i];
        source.connect(gain).connect(ctx.destination);
        sources.add(source);
        source.onended = () => {
          sources.delete(source);
          source.disconnect();
          gain.disconnect();
        };
        source.start(origin + Math.max(0, c.t - from) / 10, Math.max(0, from - c.t) / 10);
      });
      let index = notes.findIndex((n) => n.t >= from),
        previous = -1;
      function advance() {
        const now = ctx.currentTime,
          position = from + (now - origin) * 10;
        if (position >= end + 8) {
          stop();
          display(end);
          return;
        }
        const t = Math.floor(position);
        if (t >= from && t < end && t !== previous) display(t);
        if (t >= end && previous < end) display(end);
        previous = t;
        while (index >= 0 && index < notes.length && notes[index].t <= position + 1.2) {
          const b = notes[index++],
            at = origin + (b.t - from) / 10;
          if (at >= now - 0.08) fire(bank, b, Math.max(now, at));
        }
      }
      advance();
      timer = setInterval(advance, 25);
    } catch (err) {
      if (id === token) {
        stop();
        fail(err);
      }
    }
  }
  async function preview(b: NoteBlock) {
    stop();
    if (!b || !isNote(b)) return;
    const id = token;
    try {
      await ctx.resume();
      const bank = await getBank();
      if (id === token) fire(bank, b, ctx.currentTime);
    } catch (err) {
      if (id === token) fail(err);
    }
  }
  return {
    position: () => readPosition?.(),
    start,
    stop,
    preview,
    get playing() {
      return playing;
    },
  };
}
