import type { Cue } from '../domain/cues.ts';
import { isNote, recordingPitch, type NoteBlock } from './engineering-data.ts';
import type { SoundEvent, Trigger } from '../domain/sound-plan.ts';
import { midi } from '../domain/pitch.ts';
import { pickBuffer } from './sample-bank.ts';
import { bytes } from '../domain/score.js';
import type { Sample } from '../domain/samples.ts';
import { boundRecording } from '../domain/circuit-sound.ts';
import { recordingRequest, selectRecording } from '../domain/recording-layers.ts';
// A writing preview has the assigned sound but no physical position.
type Assigned = Pick<SoundEvent, 'i' | 'k' | 't'> & { sound: SoundEvent };
type Playback = NoteBlock | Trigger | Assigned;

// Both the cursor and the scheduling horizon use the same audio clock.
export function player(
  ctx: AudioContext,
  getBank: () => Promise<AudioBuffer[]>,
  sound: (b: NoteBlock) => { gain: number; pan: number },
  display: (t: number) => void,
  status: (playing: boolean, from?: number) => void,
  fail: (err: Error) => void,
  original = () => false,
  samples: Sample[] = [],
  getVanilla?: () => Promise<AudioBuffer[]> | undefined,
) {
  const sources = new Set<AudioBufferSourceNode>();
  const raw = new Map<Sample, Promise<AudioBuffer>>();
  const decoded = new Map<Sample, AudioBuffer>();
  const bindings = new WeakMap<NonNullable<NoteBlock['sound']>, Sample>();
  let readPosition: () => number;
  let token = 0,
    timer: ReturnType<typeof setInterval>,
    playing = false,
    lastRecordingEnd = 0;
  function stop() {
    readPosition = undefined;
    token++;
    lastRecordingEnd = 0;
    clearInterval(timer);
    for (const source of sources) source.stop();
    sources.clear();
    playing = false;
    status(false);
  }
  function recording(b: Playback) {
    if (original() && 'a' in b) return selectRecording(samples, b.i, recordingRequest(b));
    const event = 'sound' in b && b.sound;
    if (!event?.recording) return { kind: 'legacy' as const };
    let sample = bindings.get(event);
    if (!sample) {
      sample = boundRecording(samples, event);
      bindings.set(event, sample);
    }
    return { kind: 'recording' as const, sample };
  }
  async function prepare(notes: Playback[]) {
    const selected = new Set<Sample>();
    for (const note of notes) {
      const match = recording(note);
      if (match.kind === 'recording') selected.add(match.sample);
    }
    await Promise.all([...selected].map(async sample => {
      let pending = raw.get(sample);
      if (!pending) {
        pending = ctx.decodeAudioData(bytes(sample.original).buffer);
        raw.set(sample, pending);
      }
      try {
        decoded.set(sample, await pending);
      } catch (error) {
        raw.delete(sample);
        throw error;
      }
    }));
  }
  function fire(bank: AudioBuffer[], b: Playback, at: number, vanilla?: AudioBuffer[]) {
    const match = recording(b);
    if (match.kind === 'missing') return;
    const source = ctx.createBufferSource(),
      gain = ctx.createGain(),
      pan = ctx.createStereoPanner();
    const mix = 'a' in b ? { gain: b.a / 0.33, pan: 0 } : 'x' in b ? sound(b) : { gain: 1, pan: 0 };
    const key = midi(b.k, b.i);
    // A shared base uses one recording for all its keys. The score and heads
    // can choose the closest recording separately for every note.
    const event = !original() && 'sound' in b ? b.sound : undefined;
    const { center, target, tuning } = event ? recordingPitch(event) : { center: key, target: key, tuning: 0 };
    let stopAt: number | undefined;
    if (match.kind === 'recording') {
      source.buffer = decoded.get(match.sample);
      const level = event?.level ?? 1;
      gain.gain.value = level;
      // Exact release: same take and gain, linear 25 ms release at the written end.
      const release = event?.release && Math.min(event.release.ms / 1000, source.buffer.duration);
      if (release) {
        const fade = Math.min(event.release.fadeMs / 1000, release / 2);
        gain.gain.setValueAtTime(level, at + release - fade);
        gain.gain.linearRampToValueAtTime(0, at + release);
        stopAt = at + release;
      }
      lastRecordingEnd = Math.max(lastRecordingEnd, at + (release || source.buffer.duration));
    } else {
      const selected = pickBuffer((event?.vanilla && vanilla ? vanilla : bank)[b.i], b.i, target, center);
      source.buffer = selected.buffer;
      source.playbackRate.value = 2 ** ((selected.shift + tuning) / 12);
      gain.gain.value = 0.33 * mix.gain * (event?.level ?? 1);
    }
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
    if (stopAt !== undefined) source.stop(stopAt);
  }
  async function start(
    notes: Playback[],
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
      const [bank, vanilla] = await Promise.all([
        getBank(),
        notes.some(b => 'sound' in b && b.sound?.vanilla) ? getVanilla?.() : undefined,
      ]);
      const decoded = await Promise.all(cues.map((c) => decode(c)));
      await prepare(notes.filter(n => n.t >= from));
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
        if (position >= end + 8 && now >= lastRecordingEnd) {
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
          if (at >= now - 0.08) fire(bank, b, Math.max(now, at), vanilla);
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
  async function preview(b: Playback) {
    stop();
    if (!b || !('a' in b || ('x' in b && isNote(b)))) return;
    const id = token;
    try {
      await ctx.resume();
      const [bank, vanilla] = await Promise.all([
        getBank(), 'sound' in b && b.sound?.vanilla ? getVanilla?.() : undefined,
      ]);
      await prepare([b]);
      if (id === token) fire(bank, b, ctx.currentTime, vanilla);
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
