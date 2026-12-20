import test from 'node:test';
import assert from 'node:assert/strict';
import { metaPianoSounds } from '../domain/sample-recordings-meta.ts';
import {
  estimatedStoredBytes,
  formatRoots,
  projectSoundBudget,
  publicZones,
} from '../domain/recorded-public-sound.ts';
import { selectRecording } from '../domain/recording-layers.ts';
import { recommendedPublicSound } from '../domain/sample-catalog.ts';
import { sampleProject } from '../domain/sample.js';
import { voices } from '../domain/catalog.js';
import { midi } from '../domain/pitch.ts';
import { trackNotes, trackRoots } from '../domain/voice-slots.ts';

const meta = metaPianoSounds[0];
const MiB = 1024 * 1024;

test('默认钢琴是 Meta Piano，整套超过工程上限', () => {
  assert.equal(recommendedPublicSound.key, meta.key);
  assert.ok(estimatedStoredBytes(meta.zones) > 2 * projectSoundBudget);
});

test('音域写法：单键、范围和逗号列表', () => {
  assert.equal(formatRoots([60, 62, 63, 64, 48, 60]), '48,60,62-64');
  assert.equal(publicZones(meta.zones, { roots: '48,60,62-64' }).length, 5 * 4);
  assert.throws(() => publicZones(meta.zones, { roots: '60,,62' }), /逗号/);
  assert.throws(() => publicZones(meta.zones, { roots: '72-60' }), /0–127/);
  assert.throws(() => publicZones(meta.zones, { roots: '60', notes: [[60]] as never }), /音符列表/);
});

test('示例曲每条轨换成默认钢琴都放得下，且每个音都有录音', () => {
  const project = sampleProject();
  for (const track of project.tracks) {
    if (!track.clips.some((c) => c.ns.length)) continue;
    const zones = publicZones(meta.zones, { roots: trackRoots(track), notes: trackNotes(track) });
    const size = estimatedStoredBytes(zones);
    assert.ok(size <= projectSoundBudget, `${track.name} 估计 ${(size / MiB).toFixed(1)} MiB`);
    const entries = zones.map((z) => ({ ...z, id: voices[0].id }));
    for (const clip of track.clips)
      for (const n of clip.ns) {
        const hit = selectRecording(entries, 0, { pitch: midi(n.k, n.i), velocity: n.a ?? 1 });
        assert.equal(hit.kind, 'recording', `${track.name} ${midi(n.k, n.i)} ${hit.diagnostic}`);
      }
  }
});

test('用到的键太多时只留写到的力度层', () => {
  // 四个八度的半音阶，每个键只用一种力度。
  const keys = Array.from({ length: 49 }, (_, j) => 36 + j);
  const notes = keys.map((k): [number, number] => [k, 0.6]);
  const all = publicZones(meta.zones, { roots: formatRoots(keys) });
  assert.ok(estimatedStoredBytes(all) > projectSoundBudget);
  const fitted = publicZones(meta.zones, { roots: formatRoots(keys), notes });
  assert.ok(estimatedStoredBytes(fitted) <= projectSoundBudget);
  assert.equal(new Set(fitted.map((z) => z.root)).size, keys.length);
  for (const [k, v] of notes)
    assert.ok(fitted.some((z) => z.root === k && z.layer.velocity[0] <= v && v <= z.layer.velocity[1]));
  // 没超上限时保留全部力度层，之后改力度也有录音。
  assert.equal(publicZones(meta.zones, { roots: '60-64', notes: [[60, 0.6]] }).length, 20);
});

test('空轨的默认音域放得下', () => {
  assert.ok(estimatedStoredBytes(publicZones(meta.zones, { roots: trackRoots({ i: 0, name: '', clips: [] }) })) <= projectSoundBudget);
});
