import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync, unzipSync, strFromU8 } from 'fflate';
import { sampleProject } from '../domain/sample.js';
import { serialize } from '../native/storage.js';
import { run as cues } from '../cli/cues.ts';
import { run as build } from '../cli/build.ts';
import { pcm } from '../cli/audio.js';
import { buildCircuit, writeStructures } from '../domain/circuit.ts';
import { cueSound } from '../domain/cues.ts';
import { stagePack } from '../domain/stage.ts';
test('混合交付仅包含选区声音，命令与结构按同一起点触发且伴奏只响一次', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rsnote-cue-'));
  const [file, vocal, effect, one, two, preview] = [
    'song.rsn',
    'a.wav',
    'b.wav',
    'one.rsn',
    'two.rsn',
    'hear.wav',
  ].map((x) => join(dir, x));
  const q = { ...sampleProject(), gameVersion: '26.1.2', revision: crypto.randomUUID() };
  q.tracks[0].mute = true;
  const circuit = buildCircuit(q);
  assert.equal(circuit.hits, stagePack(q).notes);
  assert.ok(!circuit.blocks.some((b) => b.r === 0));
  await writeFile(file, serialize({ format: 'RSNote-prototype-1', project: q }));
  for (const [i, path] of [vocal, effect].entries())
    await writeFile(
      path,
      pcm(
        Float32Array.from({ length: 12000 }, (_, j) => Math.sin(j / (9 + i)) * 0.4),
        24000,
      ),
    );
  await cues(['add', file, '--kind', 'vocal', '--tick', '15', '--file', vocal, '--out', one]);
  await cues(['add', one, '--kind', 'effect', '--tick', '60', '--file', effect, '--out', two]);
  const project = JSON.parse(await readFile(two, 'utf8')).project;
  const clips = project.cues;
  assert.deepEqual(
    clips.map((c) => c.t),
    [15, 60],
  );
  await cues(['preview', two, '--index', '2', '--out', preview]);
  assert.equal((await readFile(preview)).toString('ascii', 0, 4), 'RIFF');
  const range = { start: 10, end: 60 };
  for (const routing of ['track', 'compact', 'instrument', 'group'] as const) {
    await t.test(routing, async () => {
      // 旧工程不传布线参数时，CLI 默认按音轨折返，底层裸调用仍按同刻复用直线。
      const options = routing === 'track' ? [] : ['--routing', routing];
      const out = join(dir, routing + '.zip');
      const result = await build([
        'bundle',
        two,
        '--start',
        String(range.start),
        '--end',
        String(range.end),
        ...options,
        '--out',
        out,
      ]);
      const plan = buildCircuit(project, {
        ...range,
        routing,
        layout: 'snake',
        width: 48,
        support: 'stone',
      });
      assert.ok(typeof result === 'object' && 'latency' in result);
      assert.equal(result.routing, routing);
      assert.equal(result.latency, plan.latency);
      const archive = unzipSync(await readFile(out));
      const tiles = writeStructures(plan);
      assert.equal(tiles.length, 1);
      assert.deepEqual(gunzipSync(archive['structure.nbt']), tiles[0].bytes);

      const resources = unzipSync(archive['resources.zip']);
      const sounds = JSON.parse(strFromU8(resources['assets/rsnote/sounds.json']));
      assert.deepEqual(Object.keys(sounds), [cueSound(clips[0]).split(':')[1]]);
      assert.equal(resources['assets/minecraft/sounds.json'], undefined);
      const scripts = Object.values(unzipSync(archive['performance.zip']))
        .map((x) => strFromU8(x))
        .join('\n');
      const tick = (clips[0].t - range.start + plan.latency) * 2;
      assert.deepEqual(scripts.match(/matches \d+ run execute as @a at @s run playsound \S+/g), [
        'matches ' + tick + ' run execute as @a at @s run playsound ' + cueSound(clips[0]),
      ]);
      assert.ok(
        !scripts.includes('minecraft:block.note_block.') && !scripts.includes(cueSound(clips[1])),
      );
      const instructions = strFromU8(archive['使用说明.txt']);
      assert.ok(instructions.includes('命令方块'));
      assert.ok(instructions.includes('线路启动延迟 ' + plan.latency + ' 红石刻'));
    });
  }
});
