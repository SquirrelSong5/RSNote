import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { renderMix } from '../cli/audio.js';
import { buildCircuit } from '../domain/circuit.ts';
import { planSounds } from '../domain/sound-plan.ts';
import { blank, clip, note, track, triggers } from '../domain/score.js';
import { writeCircuitPack } from '../native/circuit-pack.ts';
import { makeSample } from '../native/samples.ts';
import { pcm } from '../cli/audio.js';

const tone = (hz: number) => pcm(Float32Array.from({ length: 3200 }, (_, j) => 0.4 * Math.sin((j * hz * 2 * Math.PI) / 32000)), 32000);
export const own = (root: number) => makeSample({ id: 'harp', root, name: '自己的录音', file: 'own.wav', bytes: tone(440) });
const take = (root: number, hz: number, velocity: [number, number]) => makeSample({
  id: 'flute', root, name: 'flute ' + root, file: 'a.wav', bytes: tone(hz),
  layer: { articulation: 'natural', velocity, source: 'synthetic' },
});

export const setups = [
  { buildSoundScheme: 'vanilla' }, { buildSoundScheme: 'auto' }, { buildSoundScheme: 'no-heads' },
  { buildSoundScheme: 'heads' }, { buildRange: 'extended' }, { buildRange: 'heads' },
  { buildRange: 'extended', buildSoundMode: 'recordings' }, { buildRange: 'extended', buildSoundMode: 'hybrid' }, {},
] as const;

/** 四条轨：原版音域内、超出原版音域、只有一段录音、录音分轻重两层。 */
export async function song(a: number | ((i: number) => number), setup: object) {
  const of = typeof a === 'number' ? () => a : a;
  const q: any = { ...blank(), id: 'loudness', name: '响度', gameVersion: '1.21.11', ...setup };
  const wide = 'buildSoundScheme' in setup ? setup.buildSoundScheme !== 'vanilla' : 'buildRange' in setup;
  const recorded = wide && !('buildRange' in setup && !('buildSoundMode' in setup));
  let j = 0;
  const line = (name: string, i: number, keys: number[]) => {
    const tr: any = track(name, i);
    tr.clips = [clip(0, 40, keys.map((k, t) => ({ ...note(t * 2, i, k, of(j)), id: 'n' + j++ })))];
    tr.clips[0].id = name;
    return tr;
  };
  const legacyRecordings = 'buildSoundMode' in setup;
  q.tracks = [
    line('域内', 0, [12, 12, 12, 12]),
    line('域外', 1, wide && !legacyRecordings ? [30, 30, 30, 30] : [12, 12, 12, 12]),
    ...(recorded ? [line('单层', 2, [6, 6, 6, 6]), line('分层', 2, [8, 8, 8, 8])] : []),
  ];
  q.tracks[0].clips[0].ns[1].tail = { kind: 'hold', ticks: 6 };
  if (recorded) q.samples = [await take(72, 523, [0, 1]), await take(74, 587, [0, 0.5]), await take(74, 590, [0.500001, 1])];
  return q;
}

export async function outputs(q: any) {
  const sounds = planSounds(q);
  const plan = buildCircuit(q, {});
  const packed = plan.sounds.events.some((e) => e.event && !e.vanilla) && plan.range !== 'vanilla';
  const files = packed ? unzipSync(await writeCircuitPack(plan, { name: q.name, gameVersion: q.gameVersion, samples: q.samples ?? [] } as any)) : {};
  const wav = await renderMix([...triggers(q, { recordings: true })], q, {}, 0, 50);
  return { events: sounds.events, issues: plan.issues, files, wav: wav.data };
}

export function digest({ events, files, wav }: Awaited<ReturnType<typeof outputs>>, audio = true) {
  const h = createHash('sha256');
  h.update(JSON.stringify(events));
  // The Vorbis encoder stamps a random stream serial, so compare names, sizes and definitions.
  for (const name of Object.keys(files).sort()) {
    const data = Buffer.from(files[name]);
    h.update(name).update(name.endsWith('.ogg') ? String(data.length) : data.toString().replace(/"(sha256|oggHash)": "[0-9a-f]+"/g, ''));
  }
  if (audio) h.update(new Uint8Array(wav.buffer));
  return h.digest('hex').slice(0, 16);
}
