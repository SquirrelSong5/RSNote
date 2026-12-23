import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loudness, soundDefinition, velocityTier } from '../domain/loudness.ts';
import { playbackGains } from '../domain/playback-gain.ts';
import { transport } from '../domain/transport.js';
import { digest, outputs, own, setups, song } from './loudness-fixture.ts';

// Recorded from 1.9.14, before velocity reached the resource pack.
const uniform: Record<string, string[]> = {
  0.3: ['b9c78953095645ac', 'a2180dd3dec49245', '60f353021875df08', '7821d3553e2a2713', '79311ec2543e01b0', '8cf745077eaec928', '0121e3780c2cbb52', '98a5a7700b4406b5', 'ce64b7ac0095b6bf'],
  1: ['b9c78953095645ac', '823d701a826de54c', '09191f3fde1611cd', '855306e66ddee7fe', '79311ec2543e01b0', '8cf745077eaec928', '61896252d5e9a0e2', '99be5f1242514f45', 'ce64b7ac0095b6bf'],
};
const heads = { buildSoundScheme: 'heads' };
const mixed = (i: number) => [1, 0.5, 0.25, 0.75][i % 4];
const levels = (events: { level?: number }[]) => events.map((e) => e.level ?? 1);
const definitions = (files: Record<string, Uint8Array>, space: string) =>
  JSON.parse(Buffer.from(files[`assets/${space}/sounds.json`]).toString());

for (const a of [0.3, 1])
  test('力度全曲相同的旧工程，方块、资源包和 WAV 都与 1.9.14 一致，力度 ' + a, async () => {
    for (const [j, setup] of setups.entries()) {
      const q = await song(a, setup);
      const made = await outputs(q);
      assert.equal(digest(made, false), uniform[a][j], JSON.stringify(setup));
      assert.ok(made.events.every((e) => e.level === undefined));
      const gains = playbackGains(q);
      for (const tr of q.tracks) for (const n of tr.clips[0].ns) {
        assert.equal(gains(n), a);
        assert.equal(gains(n, true), 1);
      }
    }
  });

test('头颅按四档出声，同一录音只存一份', async () => {
  const { events, files } = await outputs(await song(mixed, heads));
  assert.deepEqual(levels(events.filter((e) => e.r === 0)), [1, 0.5, 0.25, 0.75]);
  const sounds = definitions(files, 'rsnote');
  const soft = events.find((e) => e.r === 0 && e.level === 0.25);
  const full = events.find((e) => e.r === 0 && e.level === undefined);
  assert.deepEqual(sounds[full.event].sounds, ['rsnote:circuit/' + full.event]);
  assert.deepEqual(sounds[soft.event].sounds, [
    { name: 'rsnote:circuit/' + full.event, volume: 0.0833, attenuation_distance: 48 },
  ]);
  assert.equal(Object.keys(files).filter((f) => f.includes('/circuit/' + full.event)).length, 1);
  assert.deepEqual(soundDefinition('x', undefined), 'x');
});

test('有轻重录音时只换录音，不再改音量，也不影响别的音', async () => {
  const q = await song(mixed, heads);
  const { events } = await outputs(q);
  const layered = events.filter((e) => e.r === 3);
  assert.ok(layered.every((e) => e.level === undefined));
  assert.equal(new Set(layered.map((e) => e.event)).size, 2);
  for (const r of [0, 1, 2]) for (const n of q.tracks[r].clips[0].ns) n.a = 0.5;
  assert.ok((await outputs(q)).events.every((e) => e.level === undefined));
});

test('基准取整首曲子最响的音，静音、独奏和选区都不改变它', async () => {
  const q = await song((i) => (i < 4 ? 1 : 0.5), heads);
  const before = playbackGains(q)(q.tracks[1].clips[0].ns[0]);
  assert.equal(before, 0.5);
  q.tracks[0].m = true;
  assert.equal(playbackGains(q)(q.tracks[1].clips[0].ns[0]), before);
  q.tracks[0].m = false;
  q.tracks[1].s = true;
  assert.equal(playbackGains(q)(q.tracks[1].clips[0].ns[0]), before);
  assert.deepEqual(levels((await outputs(q)).events.filter((e) => e.r === 1)), [0.5, 0.5, 0.5, 0.5]);
});

test('只用游戏原声时每个音一样响，力度仍留在音符里', async () => {
  const q = await song(mixed, { buildSoundScheme: 'vanilla' });
  const { events, files } = await outputs(q);
  assert.ok(events.every((e) => e.level === undefined));
  assert.deepEqual(Object.keys(files), []);
  const gains = playbackGains(q);
  assert.equal(new Set(q.tracks[0].clips[0].ns.map((n) => gains(n))).size, 1);
  assert.deepEqual(q.tracks[0].clips[0].ns.map((n) => n.a), [1, 0.5, 0.25, 0.75]);
  q.buildSoundScheme = 'heads';
  assert.deepEqual(levels((await outputs(q)).events.filter((e) => e.r === 0)), [1, 0.5, 0.25, 0.75]);
});

test('借底座时每档各占一个槽位，槽位不够改用头颅，不能用头颅就保持一样响', async () => {
  const few = await outputs(await song(mixed, { buildSoundScheme: 'no-heads' }));
  const line = few.events.filter((e) => e.r === 1);
  assert.deepEqual(levels(line), [1, 0.5, 0.25, 0.75]);
  assert.equal(new Set(line.map((e) => e.event)).size, 4);
  const crowd = async (scheme: string) => {
    const q = await song(mixed, { buildSoundScheme: scheme });
    const [, wide] = q.tracks;
    q.tracks = Array.from({ length: 6 }, (_, r) => ({
      ...structuredClone(wide), name: 'w' + r, i: r,
      clips: wide.clips.map((c) => ({ ...c, id: 'c' + r, ns: c.ns.map((n) => ({ ...n, id: n.id + r, i: r })) })),
    }));
    q.samples = [];
    return outputs(q);
  };
  const auto = await crowd('auto');
  assert.ok(auto.events.some((e) => e.head) && auto.events.every((e) => e.event));
  assert.deepEqual(new Set(levels(auto.events)), new Set([1, 0.5, 0.25, 0.75]));
  const none = await crowd('no-heads');
  assert.ok(none.events.every((e) => e.event && !e.head));
});

test('试听、WAV 和资源包用同一份响度', async () => {
  for (const setup of setups) {
    const q = await song(mixed, setup);
    const { events } = await outputs(q);
    const heard = new Map<string, number>();
    transport(q, undefined, 0, undefined, 0).drain(100, ({ n }) => { if (n) heard.set(n.id, n.gain(false)); });
    const gains = playbackGains(q);
    const { peak } = loudness(q);
    for (const e of events) {
      const n = q.tracks[e.r].clips[0].ns.find((x) => x.id === e.noteId);
      const expected = (e.level ?? 1) * peak;
      assert.equal(gains(n), expected, JSON.stringify(setup) + e.noteId);
      assert.equal(heard.get(e.noteId), expected);
    }
  }
});

test('力度就近归入四档，0 以上至少一档', () => {
  assert.deepEqual([0.01, 0.12, 0.374, 0.375, 0.6, 0.87, 0.88, 1].map(velocityTier), [1, 1, 1, 2, 2, 3, 4, 4]);
});

test('自动方案下，自己导入的录音也按力度出声', async () => {
  const q = await song(mixed, { buildSoundScheme: 'auto' });
  assert.deepEqual(levels((await outputs(q)).events.filter((e) => e.r === 0)), [1, 1, 1, 1]);
  q.samples = [await own(72)];
  q.tracks.length = 1;
  const { events, files } = await outputs(q);
  assert.ok(events.every((e) => e.event && !e.vanilla));
  assert.deepEqual(levels(events), [1, 0.5, 0.25, 0.75]);
  assert.ok(Object.keys(files).length);
});
