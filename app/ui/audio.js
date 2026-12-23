import {onset,releaseVoice} from './preview-envelope.ts';
import { transport } from '../domain/transport.js';
import { enc, chunk } from '../domain/codecs.js';
import { $, dlg, tip } from './dom.js';
import { viewWidth, render, renderViewport } from './workspace.js';
import { glide, locatePlayhead } from './playhead-follow.ts';
import { timelineLength as length } from './history.js';
import { autosave } from './projects.js';
import { head } from './timeline.js';
import { state } from './session.js';
import { bytes, hits, clamp, defaultVelocity } from '../domain/score.js';
import { D, prepareMedia } from './media.js';
import { decodeZones, pickRecording } from './sample-bank.ts';
import { recordingRequest, recordingTail } from '../domain/recording-layers.ts';
import { auditionGain, playbackGains } from '../domain/playback-gain.ts';
import { synth } from '../domain/synth.js';
import { voices as catalog } from '../domain/catalog.js';
const ctx = new AudioContext();
export function decodeBank(samples, media = D) {
  return Promise.all(
    catalog.map(async ({ id }, i) => {
      const custom = samples?.filter((s) => s.id === id);
      if (custom?.some((s) => !s.layer)) return decodeZones(ctx, custom, i);
      let fallback;
      if (media.bank?.[id]) fallback = await ctx.decodeAudioData(bytes(media.bank[id]).buffer);
      else {
        const data = synth(i);
        fallback = ctx.createBuffer(1, data.length, 32000);
        fallback.copyToChannel(data, 0);
      }
      return custom?.length ? decodeZones(ctx, custom, i, fallback) : fallback;
    }),
  );
}
let bank = decodeBank();
export async function loadBank(game, samples) {
  await prepareMedia(game);
  await replaceBank(samples);
}
export async function replaceBank(samples, accept = () => true) {
  const next = decodeBank(samples);
  const decoded = await next;
  if (!accept()) return;
  bank = next;
  sounds = decoded;
}
let sounds,
  playing = false,
  timeline,
  audioRef,
  peaks,
  voices = [],
  generation = 0;
bank.then((a) => (sounds ??= a));
const buses = [0, 1, 2].map(() => {
  let g = ctx.createGain();
  g.connect(ctx.destination);
  return g;
});
function mix() {
  buses.forEach((b, i) =>
    b.gain.setTargetAtTime(
      i === 2
        ? state.mode === 'rs'
          ? 0
          : state.mode === 'mix'
            ? 0.44
            : 0.8
        : state.mode === 'ref' || i !== +state.before
          ? 0
          : 0.68,
      ctx.currentTime,
      0.008,
    ),
  );
}
async function decodeRef(ref, decoded = null) {
  if (!ref) {
    audioRef = null;
    peaks = null;
    return;
  }
  const buf = decoded ?? (await ctx.decodeAudioData(bytes(ref.sample ? D.ref : ref.data).buffer));
  if (ref.sample) peaks = bytes(D.peaks);
  else {
    let d = buf.getChannelData(0);
    peaks = new Uint8Array(Math.ceil(buf.duration * 100));
    for (let i = 0; i < d.length; i += 3) {
      const j = Math.floor((i * 100) / buf.sampleRate);
      peaks[j] = Math.max(peaks[j], Math.min(255, Math.abs(d[i]) * 320));
    }
  }
  audioRef = buf;
}
function fire(c, n, at, dst, skip = 0, buffers = sounds, pick = null, level = 1, audition = false) {
  const s = c.createBufferSource(),
    g = c.createGain();
  s.buffer = n ? (pick?.buffer ?? buffers[n.i]) : audioRef;
  s.playbackRate.value = 2 ** ((pick?.shift ?? 0) / 12);
  g.gain.value = level;
  s.connect(g).connect(dst);
  if(audition) onset(s,g,at);
  s.start(at, skip);
  if (c === ctx && dst !== ctx.destination) {
    voices.push(s);
    s.onended = () => {
      s.disconnect();
      g.disconnect();
      let j = voices.indexOf(s);
      if (j >= 0) voices.splice(j, 1);
    };
  }
  return s;
}
const cueCache = new WeakMap();
export function cueBuffer(c) {
  if (!cueCache.has(c)) cueCache.set(c, ctx.decodeAudioData(bytes(c.ogg).buffer));
  return cueCache.get(c);
}
function cuePass(c, cues, buffers, dst, first, at, until, now) {
  cues.forEach((cue, i) => {
    const origin = at + (cue.t - first) / 10;
    const begin = Math.max(at, origin, now);
    if (begin >= until || begin - origin >= buffers[i].duration) return;
    const source = fire(c, { i }, begin, dst, begin - origin, buffers, null, cue.volume);
    if (Number.isFinite(until)) source.stop(until);
  });
}
let cueBuffers = [];
function choice(n, buffers = sounds) {
  return pickRecording(buffers[n.i], n.i, n.recording ?? recordingRequest(n));
}

function reportMissing(pick, seen) {
  if (seen?.has(pick.diagnostic)) return;
  seen?.add(pick.diagnostic);
  tip(pick.diagnostic);
}

// Preview a project without opening a draft or changing the editor transport.
export async function audition(project, cursor) {
  await ctx.resume();
  const buffers = await decodeBank(project.samples);
  const cues = project.cues ?? [],
    audio = await Promise.all(cues.map(cueBuffer));
  const bus = ctx.createGain();
  bus.gain.value = 0.65;
  bus.connect(ctx.destination);
  const start = ctx.currentTime + 0.025;
  const stream = transport(project, null, cursor, null, start);
  const missing = new Set();
  function schedulePreview() {
    const now = ctx.currentTime;
    stream.drain(now, ({ n, at, first, until }) => {
      if (!n) cuePass(ctx, cues, audio, bus, first, at, until, now);
      if (n?.a && at >= now - 0.08) {
        const pick = choice(n, buffers);
        if (pick.kind === 'missing') reportMissing(pick, missing);
        else fire(ctx, n, Math.max(at, now), bus, 0, buffers, pick, n.gain(pick.kind === 'recording'));
      }
    });
  }
  schedulePreview();
  const id = setInterval(schedulePreview, 40);
  return {
    start,
    position: () => stream.position(ctx.currentTime),
    stop() {
      clearInterval(id);
      bus.gain.setTargetAtTime(0, ctx.currentTime, 0.008);
      setTimeout(() => bus.disconnect(), 50);
    },
  };
}
async function preview(i, k = 12, recording) {
  return listenNote({ i, k, a: defaultVelocity, recording }, 1);
}
let timer, recordingEnd = 0;
const playbackMissing = new Set();
function stopAudio() {
  clearTimeout(timer);
  voices.forEach((s) => s.stop());
  voices = [];
}
function pause() {
  hush();
  generation++;
  playing = false;
  stopAudio();
  head();
  if (state.p) autosave();
}
function queue() {
  const now = ctx.currentTime;
  timeline.drain(now, ({ n, at, until, first }) => {
    let source;
    if (n) {
      if (n.a === 0 || at < now - 0.08) return;
      const pick = choice(n);
      if (pick.kind === 'missing') return reportMissing(pick, playbackMissing);
      const begin = Math.max(now, at);
      source = fire(ctx, n, begin, buses[n.bus], 0, sounds, pick, n.gain(pick.kind === 'recording'));
      if (pick.kind === 'recording') {
        recordingEnd = Math.max(recordingEnd, begin + pick.buffer.duration);
        return;
      }
    } else {
      for (let i = 0; i <= (state.trial ? 1 : 0); i++)
        cuePass(ctx, state.p.cues ?? [], cueBuffers, buses[i], first, at, until, now);
      if (!audioRef) return;
      const origin = at + (state.p.shift - first) / 10;
      const begin = Math.max(now, at, origin);
      if (begin >= until || begin - origin >= audioRef.duration) return;
      source = fire(ctx, null, begin, buses[2], begin - origin);
    }
    if (source && Number.isFinite(until)) source.stop(until);
  });
}
function schedule() {
  stopAudio();
  recordingEnd = 0;
  playbackMissing.clear();
  mix();
  timeline = transport(state.p, state.trial?.s, state.cursor, state.loop, ctx.currentTime + 0.025);
  queue();
  timer = setTimeout(tick, 25);
}
function refreshAudio() {
  if (playing) schedule();
}
function tick() {
  if (!playing) return;
  state.cursor = timeline.position(ctx.currentTime);
  if (!state.loop && state.cursor >= length() + 8 && ctx.currentTime >= recordingEnd) {
    state.cursor = 0;
    pause();
    if (locatePlayhead(viewWidth())) renderViewport();
  } else {
    queue();
    timer = setTimeout(tick, 25);
  }
}
// The sound is scheduled by the timer above, the picture by the display.
let shownAt = 0;
function frame(now) {
  if (!playing) return;
  requestAnimationFrame(frame);
  state.cursor = timeline.position(ctx.currentTime);
  if (glide(viewWidth(), now - shownAt)) renderViewport();
  else head();
  shownAt = now;
}
async function toggle() {
  hush();
  if (playing) return pause();
  let gen = ++generation;
  await ctx.resume();
  await bank;
  const decoded = await Promise.all((state.p.cues ?? []).map(cueBuffer));
  if (gen !== generation) return;
  cueBuffers = decoded;
  if (state.loop && (state.cursor < state.loop[0] || state.cursor >= state.loop[1]))
    state.cursor = state.loop[0];
  if (!state.loop && state.cursor >= length() + 8) state.cursor = 0;
  state.followPlayhead = true;
  playing = true;
  schedule();
  if (locatePlayhead(viewWidth())) renderViewport();
  head();
  shownAt = performance.now();
  requestAnimationFrame(frame);
}
function seek(t) {
  state.followPlayhead = true;
  state.cursor = Math.max(0, Math.round(t));
  if (state.loop && (state.cursor < state.loop[0] || state.cursor >= state.loop[1]))
    state.loop = null;
  refreshAudio();
  locatePlayhead(viewWidth());
  render();
}
let listening = [],
  auditionId = 0;
function hushAfter(delay) {
  const token = auditionId;
  return window.setTimeout(() => {
    if (token === auditionId) hush();
  }, delay);
}
function hush() {
  auditionId++;
  for (const s of listening) releaseVoice(s);
  listening = [];
  const b = $('#audition');
  if (b) b.textContent = '试听';
}
/** A note that is not saved yet can bring the project it will belong to. */
async function listenNote(n, span, project = state.p) {
  hush();
  if (n.a === 0 && !n.recording) return;
  const token = auditionId;
  await ctx.resume();
  await bank;
  if (token !== auditionId) return;
  const at = ctx.currentTime + 0.004;
  const b = dlg.open && $('#audition');
  const pick = choice(n);
  if (pick.kind === 'missing') return reportMissing(pick);
  if (b) b.textContent = '停止';
  const gain = n.recording || !project ? 1 : auditionGain(project, n, pick.kind === 'recording');
  const plan = pick.kind === 'recording' ? [{ offset: 0, level: 1 }] : hits(n, span);
  for (const { offset, level } of plan) {
    const s = fire(ctx, n, at + offset / 10, ctx.destination, 0, sounds, pick, gain * level, true);
    listening.push(s);
  }
  listening.at(-1).onended = () => {
    if (token === auditionId) {
      listening = [];
      if (b) b.textContent = '试听';
    }
  };
}
dlg.addEventListener('close', hush);
async function wav(ns, dur, start = 0, warnings = []) {
  const rate = 32000;
  if (dur > 18000) throw Error('单次渲染不超过 30 分钟，请缩小选区');
  await bank;
  let end = dur / 10 + 2;
  const gains = playbackGains(state.p);
  const scheduled = ns.filter((n) => n.a !== 0).map((n) => {
    const pick = choice(n);
    if (pick.kind === 'missing') throw Error(pick.diagnostic);
    if (pick.kind === 'recording') {
      end = Math.max(end, n.t / 10 + pick.buffer.duration);
      const warning = recordingTail(recordingRequest(n), pick.buffer.duration * 1000);
      if (warning && !warnings.includes(warning)) warnings.push(warning);
    }
    return { n, pick, gain: gains(n, pick.kind === 'recording') };
  });
  const offline = new OfflineAudioContext(1, Math.ceil(end * rate), rate);
  const cues = state.p.cues ?? [];
  cuePass(
    offline,
    cues,
    await Promise.all(cues.map(cueBuffer)),
    offline.destination,
    start,
    0,
    dur / 10,
    0,
  );
  for (const { n, pick, gain } of scheduled)
    fire(offline, n, n.t / 10, offline.destination, 0, sounds, pick, 0.68 * gain);
  const buf = await offline.startRendering(),
    d = buf.getChannelData(0),
    out = new ArrayBuffer(44 + d.length * 2),
    w = new DataView(out);
  new Uint8Array(out, 0, 44).set([
    ...enc('RIFF'),
    ...chunk(36 + d.length * 2, 4),
    ...enc('WAVEfmt '),
    16,
    0,
    0,
    0,
    1,
    0,
    1,
    0,
    ...chunk(rate, 4),
    ...chunk(2 * rate, 4),
    2,
    0,
    16,
    0,
    ...enc('data'),
    ...chunk(d.length * 2, 4),
  ]);
  let peak = 1;
  for (let x of d) peak = Math.max(peak, Math.abs(x));
  for (let j = 0; j < d.length; j++) w.setInt16(44 + j * 2, (d[j] / peak) * 32766, true);
  return out;
}
async function compactAudio(f) {
  const rate = 24000,
    c = new OfflineAudioContext(1, 1, rate);
  const buffer = await c.decodeAudioData(await f.arrayBuffer());
  const l = buffer.getChannelData(0),
    r = buffer.getChannelData(buffer.numberOfChannels > 1 ? 1 : 0);
  const a = new Uint8Array(l.length * 2 + 44),
    v = new DataView(a.buffer);
  a.set([
    ...enc('RIFF'),
    ...chunk(a.length - 8, 4),
    ...enc('WAVEfmt '),
    16,
    0,
    0,
    0,
    1,
    0,
    1,
    0,
    ...chunk(rate, 4),
    ...chunk(2 * rate, 4),
    2,
    0,
    16,
    0,
    ...enc('data'),
    ...chunk(l.length * 2, 4),
  ]);
  for (let j = 0; j < l.length; j++)
    v.setInt16(44 + j * 2, clamp((l[j] + r[j]) * 0.5, -1, 1) * 32766, true);
  return new Blob([a], { type: 'audio/wav' });
}

export {
  ctx,
  bank,
  audioRef,
  hush,
  hushAfter,
  refreshAudio,
  decodeRef,
  playing,
  pause,
  listening,
  listenNote,
  peaks,
  preview,
  seek,
  toggle,
  mix,
  wav,
  compactAudio,
};
