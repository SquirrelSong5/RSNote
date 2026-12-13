import { transport } from '../domain/transport.js';
import { enc, chunk } from '../domain/codecs.js';
import { $, dlg } from './dom.js';
import { viewWidth, render } from './workspace.js';
import { followPlayhead } from './playhead-follow.ts';
import { timelineLength as length } from './history.js';
import { autosave } from './projects.js';
import { head } from './timeline.js';
import { state } from './session.js';
import { bytes, hits, clamp } from '../domain/score.js';
import { D, prepareMedia } from './media.js';
import { slotSample } from '../domain/voice-slots.ts';
import { synth } from '../domain/synth.js';
import { voices as catalog } from '../domain/catalog.js';
const ctx = new AudioContext();
function decodeBank(samples) {
  return Promise.all(
    catalog.map(({ id }, i) => {
      const custom = slotSample(samples, i);
      if (custom) return ctx.decodeAudioData(bytes(custom.ogg).buffer);
      if (D.bank?.[id]) return ctx.decodeAudioData(bytes(D.bank[id]).buffer);
      const data = synth(i),
        buffer = ctx.createBuffer(1, data.length, 32000);
      buffer.copyToChannel(data, 0);
      return buffer;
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
  const buf = decoded ?? await ctx.decodeAudioData(bytes(ref.sample ? D.ref : ref.data).buffer);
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
function fire(c, n, at, dst, skip = 0, buffers = sounds) {
  const s = c.createBufferSource(),
    g = c.createGain();
  s.buffer = n ? buffers[n.i] : audioRef;
  s.playbackRate.value = n ? 2 ** ((n.k - 12) / 12) : 1;
  g.gain.value = n ? n.a : 1;
  s.connect(g).connect(dst);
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
    const source = fire(c, { i, k: 12, a: cue.volume }, begin, dst, begin - origin, buffers);
    if (Number.isFinite(until)) source.stop(until);
  });
}
let cueBuffers = [];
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
  function schedulePreview() {
    const now = ctx.currentTime;
    stream.drain(now, ({ n, at, first, until }) => {
      if (!n) cuePass(ctx, cues, audio, bus, first, at, until, now);
      if (n && at >= now - 0.08) fire(ctx, n, Math.max(at, now), bus, 0, buffers);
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
async function preview(i, k = 12) {
  return listenNote({ i, k, a: 0.48 }, 1);
}
let timer;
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
      if (at < now - 0.08) return;
      source = fire(ctx, n, Math.max(now, at), buses[n.bus]);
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
  if (!state.loop && state.cursor >= length() + 8) {
    state.cursor = 0;
    pause();
  } else {
    queue();
    timer = setTimeout(tick, 25);
  }
  // A manual viewport stays independent until playback is restarted or explicitly located.
  if (followPlayhead(viewWidth)) render();
  head();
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
  if (followPlayhead(viewWidth)) render();
  head();
}
function seek(t) {
  state.followPlayhead = true;
  state.cursor = Math.max(0, Math.round(t));
  if (state.loop && (state.cursor < state.loop[0] || state.cursor >= state.loop[1]))
    state.loop = null;
  refreshAudio();
  followPlayhead(viewWidth);
  render();
}
let listening = [],
  auditionId = 0;
function hush() {
  auditionId++;
  for (const s of listening) s.stop();
  listening = [];
  const b = $('#audition');
  if (b) b.textContent = '试听';
}
async function listenNote(n, span) {
  hush();
  const token = auditionId;
  await ctx.resume();
  await bank;
  if (token !== auditionId) return;
  const at = ctx.currentTime + 0.018;
  const b = dlg.open && $('#audition');
  if (b) b.textContent = '停止';
  for (const { offset, level } of hits(n, span)) {
    const s = fire(ctx, { ...n, a: n.a * level }, at + offset / 10, ctx.destination);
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
async function wav(ns, dur, start = 0) {
  const rate = 32000;
  if (dur > 18000) throw Error('单次渲染不超过 30 分钟，请缩小选区');
  await bank;
  const offline = new OfflineAudioContext(1, Math.ceil((dur / 10 + 2) * rate), rate);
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
  for (let n of ns) fire(offline, { ...n, a: n.a * 0.68 }, n.t / 10, offline.destination);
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
