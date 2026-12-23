import { heard, triggers } from './score.js';
import { playbackGains } from './playback-gain.ts';

// Map absolute Web Audio time to the editor's half-open tick intervals. A
// delayed animation frame never moves a loop boundary or adds a new lead-in.
export function transport(project, original, cursor, loop, start) {
  const audible = project.tracks.map((_, r) => heard(r, project));
  const events = [];
  const low = loop?.[0] ?? cursor,
    high = loop?.[1] ?? Infinity;
  if (cursor < low || cursor >= high) cursor = low;
  for (const [bus, score] of (original ? [project, original] : [project]).entries()) {
    const gain = playbackGains(score);
    for (const n of triggers(score, { recordings: true }))
      if (audible[n.r] && n.t >= low && n.t < high) events.push({ ...n, bus, gain: (recorded) => gain(n, recorded) });
  }
  events.sort((a, b) => a.t - b.t);
  const period = (high - low) / 10;
  function position(now) {
    const tick = cursor + Math.max(0, now - start) * 10;
    return tick < high ? tick : low + ((tick - low) % (high - low));
  }
  function* stream() {
    let first = cursor,
      at = start;
    for (;;) {
      const until = at + (high - first) / 10;
      // The marker at the start of each pass schedules the reference recording.
      yield { at, until, first };
      for (const n of events) if (n.t >= first) yield { at: at + (n.t - first) / 10, until, n };
      if (!loop) return;
      at = until;
      first = low;
    }
  }
  if (!(period > 0)) throw Error('循环范围无效');
  const source = stream();
  let next = source.next();
  function drain(now, emit) {
    while (!next.done && next.value.at < now + 0.35) {
      if (next.value.until > now) emit(next.value);
      next = source.next();
    }
  }
  return { position, drain };
}
