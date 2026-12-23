import { voices } from './catalog.js';
import { sampleKey } from './multisample.ts';
import type { Sample } from './samples.ts';
import type { SoundEvent, SoundRange } from './sound-plan.ts';
import type { CircuitPlan } from './circuit.ts';
import { levelSuffix, validLevel } from './loudness.ts';
import { releaseFadeMs } from './note-timing.ts';
import { midi } from './pitch.ts';
import { validRecordingLayer } from './recording-layers.ts';
import { soundRoutes, soundSchemes } from './sound-scheme.ts';
import releases from './releases.json' with { type: 'json' };

export function eventUsesHead(event: SoundEvent | undefined, range?: SoundRange) {
  return event?.head ?? range === 'heads';
}

export function circuitNeedsSoundPack(plan: CircuitPlan) {
  if (plan.sounds?.soundScheme) return plan.sounds.events.some((event) => event.event && !event.vanilla);
  return plan.range === 'heads' || plan.range === 'extended';
}

export function validCircuitScheme(plan: CircuitPlan) {
  const scheme = plan.sounds?.soundScheme;
  if (scheme === undefined) return true;
  const range = scheme === 'vanilla' ? 'vanilla' : scheme === 'heads' ? 'heads' : 'extended';
  return soundSchemes.includes(scheme) && plan.range === range &&
    !!plan.pureVanilla === (scheme === 'vanilla');
}

export function validHeadEvent(event: SoundEvent) {
  const voice = voices[event.i]?.id;
  if (!voice) return false;
  if (!event.recording) return !event.release && event.event === 'note.' + voice + '.' + event.midi + levelSuffix(event.level);
  const base = 'note.' + voice + '.recording.' + event.recording.sha256 + levelSuffix(event.level);
  if (!event.release) return event.event === base;
  return Number.isInteger(event.release.ms) && event.release.ms > 0 &&
    event.release.fadeMs === releaseFadeMs &&
    (event.durationMs === undefined || event.release.ms <= event.durationMs) &&
    event.event === base + '.release.' + event.release.ms;
}

export function eventPayload(event: SoundEvent) {
  if (event.vanilla) return 'vanilla';
  if (event.recording)
    return JSON.stringify([event.midi, event.recording.sha256, event.release?.ms, event.level]);
  return JSON.stringify([event.i, event.shift, event.sampleTarget, !!event.unpitched, event.level]);
}

export function validCircuitSound(plan: CircuitPlan, s: SoundEvent) {
  const { range, gameVersion, sounds } = plan;
  const { i, k, slot, clicks, recording } = s;
  const scheme = sounds?.soundScheme;
  const mode = sounds?.soundMode ?? 'legacy';
  const head = eventUsesHead(s, range);
  const vanilla = s.vanilla === true || range === 'vanilla' || range === undefined;
  const copper = releases.indexOf(gameVersion) <= releases.indexOf('26.1');
  if (!voices[i] || !voices[slot] || !Number.isInteger(slot) ||
      (!copper && slot >= 16 && (scheme || range !== 'vanilla')) ||
      !Number.isInteger(s.shift) || !Number.isInteger(s.midi) || s.midi < 0 || s.midi > 127 ||
      s.midi !== midi(k, i) || !Number.isInteger(clicks) || clicks < 0 || clicks > 24 ||
      (s.vanilla !== undefined && s.vanilla !== true) || (s.release && !head) ||
      !validLevel(s.level) || (s.level !== undefined && vanilla))
    return false;
  if (scheme) {
    const route = head ? 'head' : vanilla ? 'vanilla' : 'base';
    if (s.route !== route || typeof s.head !== 'boolean' || !soundRoutes.includes(s.requestedRoute) ||
        (s.requestedRoute !== 'auto' && s.requestedRoute !== route) ||
        (scheme === 'vanilla' && route !== 'vanilla') ||
        (scheme === 'no-heads' && route === 'head') ||
        (scheme === 'heads' && route !== 'head'))
      return false;
  } else if (mode !== 'legacy' && typeof s.head !== 'boolean') return false;
  if (head) {
    if (vanilla || !(range === 'heads' || mode === 'hybrid' || scheme) ||
        slot !== (!copper && i >= 16 ? 0 : i) || !validHeadEvent(s))
      return false;
  } else if (range === 'heads' || s.event !== 'block.note_block.' + voices[slot].id) return false;
  if (recording) {
    return (scheme || mode !== 'legacy') && !vanilla && validRecordingLayer(recording.layer) &&
      typeof recording.key === 'string' && /^[0-9a-f]{64}$/.test(recording.sha256) && s.shift === 0 &&
      s.sampleTarget === s.midi && !s.unpitched && clicks === (head ? 0 : 12) &&
      (recording.layer.durationMs === undefined ? s.durationMs === undefined
        : Number.isFinite(s.durationMs) && s.durationMs >= recording.layer.durationMs[0] &&
          s.durationMs <= recording.layer.durationMs[1]);
  }
  if (head) return s.shift === k - 12 && clicks === 0;
  if (vanilla) return slot === i && clicks === k && s.shift === 0;
  if (!scheme && mode !== 'legacy') return false;
  return s.unpitched
    ? clicks === 12 && s.sampleTarget === midi(12 + s.shift, i)
    : s.shift + clicks === k;
}

export function soundEventConflicts(plan: CircuitPlan) {
  const groups = new Map<string, string>();
  const pitches = new Map<string, number>();
  const recordingSlots = new Map<string, number>();
  for (const s of plan.sounds?.events ?? []) {
    if (!s) continue;
    const head = eventUsesHead(s, plan.range);
    const id = (head ? 'rsnote:' : 'minecraft:') + s.event;
    const payload = eventPayload(s);
    if (groups.has(id) && groups.get(id) !== payload)
      return { s, message: (head ? '头颅事件绑定了冲突的发声内容：' : '扩展底座重复占用：') + id };
    groups.set(id, payload);
    if (s.recording) {
      const { sha256 } = s.recording;
      if (pitches.has(sha256) && pitches.get(sha256) !== s.midi)
        return { s, message: '同一原录音标记了不同 MIDI 根音' };
      pitches.set(sha256, s.midi);
      if (!head) {
        const take = sha256 + levelSuffix(s.level);
        if (recordingSlots.has(take) && recordingSlots.get(take) !== s.slot)
          return { s, message: '同一原录音重复占用底座' };
        recordingSlots.set(take, s.slot);
      }
    }
  }
}

export function recordingIdentity(recording: SoundEvent['recording']) {
  if (!recording) return undefined;
  const { key, sha256, layer } = recording;
  return JSON.stringify([key, sha256, layer?.source, layer?.articulation, layer?.velocity, layer?.durationMs]);
}

export function boundRecording<T extends Partial<Sample>>(samples: T[], event: SoundEvent) {
  const recording = event.recording;
  const sample = samples.find(
    (s) => s.layer && s.id === voices[event.i]?.id && s.root === event.midi &&
      s.sha256 === recording.sha256 && sampleKey(s) === recording.key,
  );
  if (
    !sample?.ogg ||
    recordingIdentity(recording) !== recordingIdentity({ ...recording, layer: sample.layer })
  ) throw Error('缺少匹配的原始录音：' + event.event);
  return sample;
}
