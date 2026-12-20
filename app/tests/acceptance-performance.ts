import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, strFromU8, unzipSync } from 'fflate';
import type { CircuitBlock, CircuitPlan } from '../domain/circuit.ts';
import type { ShowOutput } from '../domain/show-pack.ts';
import type { StagePack } from '../domain/stage.ts';

type Cli = (args: string[], fail?: boolean) => any;
type Simulate = (blocks: CircuitBlock[]) => Map<string, number>;
type Command = { tick: number; command: string };
const coord = (xyz: number[]) => xyz.map(n => '~' + n.toFixed(6)).join(' ');

function unpackTimeline(files: Record<string, Uint8Array>, id: string) {
  const folder = 'data/' + id + '/function/';
  const fn = (name: string) => strFromU8(files[folder + name + '.mcfunction']).trim().split('\n');
  const marker = '@e[type=minecraft:marker,tag=' + id + ',limit=1]';
  const steps = fn('step');
  assert.equal(steps[0], 'execute at ' + marker + ' run function ' + id + ':timeline');
  const play = fn('play');
  assert.equal(play[0], 'function ' + id + ':clear');
  assert.equal(play[1], 'summon minecraft:marker ~ ~ ~ {Tags:["' + id + '"]}');
  assert.deepEqual(play.slice(-2), ['scoreboard players set #time ' + id + ' 0', 'function ' + id + ':step']);
  assert.ok(fn('tick').includes('execute if score #time ' + id + ' matches 0.. run execute at ' + marker + ' run function ' + id + ':step'));
  assert.ok(fn('stop').includes('function ' + id + ':clear'));
  assert.deepEqual(JSON.parse(strFromU8(files['data/minecraft/tags/function/tick.json'])).values, [id + ':tick']);
  const scheduled: Command[] = [];
  const visited = new Set<string>();
  const readBranch = (name: string, lo: number, hi: number) => {
    assert.ok(!visited.has(name), '演出时钟重复进入同一个分支 ' + name);
    visited.add(name);
    for (const line of fn(name)) {
      const [,, first, last, command] = line.match(/^(execute if score #time \S+ matches )(\d+)(?:\.\.(\d+))? run (.+)$/) ?? [];
      assert.ok(command && line.startsWith('execute if score #time ' + id + ' matches '), '无有效演出刻 ' + line);
      const a = Number(first), b = Number(last ?? first);
      assert.ok(a >= lo && b <= hi && a <= b, '演出分支刻超出父范围');
      if (command.startsWith('function ' + id + ':part/')) {
        readBranch(command.slice(('function ' + id + ':').length), a, b);
      } else if (command === 'function ' + id + ':hit/' + a) {
        assert.equal(a, b);
        for (const action of fn('hit/' + a)) scheduled.push({ tick: a, command: action });
      } else {
        assert.equal(a, b);
        scheduled.push({ tick: a, command });
      }
    }
  };
  readBranch('timeline', 0, 720000);
  return { scheduled, steps, cleanup: fn('clear'), marker };
}

export function verifyPerformance(
  cli: Cli,
  path: (name: string) => string,
  simulate: Simulate,
  project: string,
  vanillaProject: string,
  cueFile: string,
) {
  const { notes, revision } = cli(['show', 'inspect', project]);
  const chord = notes.find((n: { track: number; t: number }) => n.track === 1 && n.t === 92);
  assert.ok(chord?.id, '找不到原曲第 46 红石刻的主旋律锚点');
  const patch = path('14b-演出补充图层.json');
  const proposal = path('14b-图层提案.json');
  const layered = path('14b-附加图层.rsn');
  const song = path('14b-附加演出.rsn');
  const anchor = { id: '选段音符灯', note: { id: chord.id, t: 92 }, at: [1, 2, 3], life: [92, 96], radius: 0.125, color: '#ffffff', points: [[0, 1, 0]] };
  const strip = { id: '跨选段光点', at: [22, 4, 11], life: [60, 196], radius: 0.1, color: '#334466', points: [[0, 0, 0]] };
  writeFileSync(patch, JSON.stringify({ version: 1, layers: [anchor, strip] }));
  cli(['show', 'propose', project, '--revision', revision, '--patch', patch, '--out', proposal]);
  cli(['show', 'apply', project, '--proposal', proposal, '--out', layered]);
  const { cues: [cue] } = cli(['cues', 'add', layered, '--file', cueFile, '--kind', 'effect', '--tick', '47', '--out', song]);
  const triggers: { id: string; t: number }[] = cli(['triggers', song]);
  const sound = 'rsnote:clip_' + cue.sha256;
  const config: ShowOutput = {
    version: 1,
    seat: '前排',
    lyrics: [24, 4, -2],
    layers: [{ id: '旋律光点', kind: 'dust' }, { id: anchor.id, kind: 'light' }, { id: strip.id, kind: 'dust' }],
    calls: [
      { t: 20, run: 'hall:intro', stop: 'hall:clear_intro' },
      { t: 64, run: 'hall:window_start', stop: 'hall:reset' },
      { t: 92, run: 'hall:anchor', stop: 'hall:reset' },
      { t: 191, run: 'hall:last', stop: 'hall:reset' },
      { t: 192, run: 'hall:window_end', stop: 'hall:clear_end' },
    ],
  };
  const configPath = path('14b-演出配置.json');
  writeFileSync(configPath, JSON.stringify(config, null, 2));
  for (const range of ['extended', 'heads']) {
    const denied = path('14b-' + range + '-拒绝.zip');
    const error = cli(['build', 'bundle', song, '--range', range, '--show', configPath, '--out', denied], true);
    assert.match(error.error, /--allow-functions/);
    assert.ok(!existsSync(denied));
  }
  const pure = path('14b-纯原版拒绝.zip');
  const pureConfig = path('14b-纯原版配置.json');
  writeFileSync(pureConfig, JSON.stringify({ version: 1, seat: '前排' }));
  const pureError = cli(['build', 'bundle', vanillaProject, '--range', 'vanilla', '--show', pureConfig, '--out', pure], true);
  assert.match(pureError.error, /只用游戏原声.*--show/);
  assert.ok(!existsSync(pure));

  const sourceLyrics = [[0, '晨光落在山谷'], [32, '回声沿着溪流'], [64, '越过第二道岭'], [96, '归途灯火亮起']] as const;
  const evidence = [];
  for (const range of ['extended', 'heads']) for (const window of [[0, 360000], [32, 96]] as const) {
    const [start, end] = window;
    const label = '14b-' + range + (start ? '-选段' : '-整曲');
    const opts = ['--range', range, '--layout', 'straight', ...(start ? ['--start', String(start), '--end', String(end)] : [])];
    const blueprint = path(label + '.json');
    const zip = path(label + '.zip');
    cli(['build', 'plan', song, ...opts, '--out', blueprint]);
    const plan: CircuitPlan = JSON.parse(readFileSync(blueprint, 'utf8'));
    const result = cli(['build', 'bundle', song, ...opts, '--show', configPath, '--allow-functions', '--out', zip]);
    const manifest: Omit<StagePack, 'files'> = result.performance;
    assert.equal(result.out, zip);
    assert.equal(result.range, range);
    assert.equal(result.origin, start);
    assert.equal(result.latency, plan.latency);
    assert.equal(manifest.notes, 0);
    assert.equal(manifest.show?.seat, config.seat);
    const delivery = unzipSync(readFileSync(zip));
    const tiled = !!delivery['structure.zip'];
    const placement = path(label + (tiled ? '-结构.zip' : '.nbt'));
    cli(['build', 'export', blueprint, '--out', placement]);
    if (tiled) {
      const actual = unzipSync(delivery['structure.zip']);
      const expected = unzipSync(readFileSync(placement));
      assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
      for (const [name, bytes] of Object.entries(actual)) {
        const unpack = name.endsWith('.nbt') ? gunzipSync : (data: Uint8Array) => data;
        assert.deepEqual(unpack(bytes), unpack(expected[name]), '结构分片不符 ' + name);
      }
    } else {
      assert.deepEqual(gunzipSync(delivery['structure.nbt']), gunzipSync(readFileSync(placement)), 'ZIP 内实体结构与同一蓝图导出不同');
    }
    const files = unzipSync(delivery['performance.zip']);
    assert.ok(files['pack.mcmeta']);
    const instructions = strFromU8(delivery['使用说明.txt']);
    assert.ok(instructions.includes('execute positioned X Y Z run function ' + manifest.id + ':play'));
    assert.ok(instructions.includes('结构局部 (0,0,0) 方块中心'));
    assert.match(strFromU8(files['README.txt']), new RegExp('启动延迟 ' + plan.latency + ' 红石刻'));
    const { scheduled, steps, cleanup, marker } = unpackTimeline(files, manifest.id);
    assert.ok(steps.includes('execute if score #time ' + manifest.id + ' matches ' + manifest.lastGameTick + '.. run function ' + manifest.id + ':clear'));
    const gameTick = (t: number) => t - start * 2 + plan.latency * 2;
    const included = (t: number) => start * 2 <= t && t < end * 2;
    const tOf = (commands: Command[]) => commands.map(c => c.tick);
    assert.deepEqual(tOf(scheduled.filter(c => c.command.includes('particle minecraft:end_rod'))), [gameTick(64)]);
    assert.deepEqual(tOf(scheduled.filter(c => c.command.includes('particle minecraft:firework'))), [gameTick(128)]);
    assert.deepEqual(tOf(scheduled.filter(c => c.command.startsWith('scoreboard players set #pulse'))),
      start ? [] : [gameTick(0), gameTick(2)]);
    const activeLyrics = sourceLyrics.filter(([t]) => included(t * 2));
    const lyrics = scheduled.filter(c => c.command.startsWith('summon minecraft:text_display'));
    assert.equal(manifest.show.lyrics, activeLyrics.length);
    assert.deepEqual(tOf(lyrics), activeLyrics.map(([t]) => gameTick(t * 2)));
    lyrics.forEach(({ command }, index) => {
      assert.ok(command.startsWith('summon minecraft:text_display ' + coord(config.lyrics)));
      assert.ok(command.includes(JSON.stringify({ text: activeLyrics[index][1] })));
    });
    const noteBlocks = plan.blocks.filter(b => b.id === 'note_block');
    assert.deepEqual(noteBlocks.map(b => b.noteId + '@' + b.t).sort(),
      triggers.filter(n => included(n.t * 2)).map(n => n.id + '@' + n.t).sort());
    const sim = simulate(plan.blocks);
    for (const b of noteBlocks) {
      assert.ok(included(b.t * 2), '蓝图包含窗口外音符');
      assert.equal(sim.get([b.x, b.y, b.z].join()) * 2, gameTick(b.t * 2), '实体线路起音未和演出对齐');
    }
    const anchorBlock = noteBlocks.find(b => b.noteId === chord.id && b.t === 46);
    assert.ok(anchorBlock, '蓝图缺少锚点对应的音符盒');
    const anchorPos = coord([anchorBlock.x + 1, anchorBlock.y + 3, anchorBlock.z + 3].map(n => n - anchor.radius));
    const lights = scheduled.filter(c => c.command.startsWith('summon minecraft:block_display'));
    assert.deepEqual(tOf(lights), [92, 93, 94, 95].map(gameTick));
    const anchorOnset = sim.get([anchorBlock.x, anchorBlock.y, anchorBlock.z].join()) * 2;
    assert.equal(lights[0].tick, anchorOnset);
    assert.ok(lights.every(c => c.command.includes(anchorPos + ' ') && c.command.includes('minecraft:sea_lantern')));
    const dust = scheduled.filter(c => c.command.startsWith('particle minecraft:dust') && c.command.includes(coord(strip.at)));
    const dustStart = Math.max(strip.life[0], start * 2);
    const dustEnd = Math.min(strip.life[1], end * 2);
    assert.deepEqual(tOf(dust), Array.from({ length: dustEnd - dustStart }, (_, i) => gameTick(dustStart + i)));
    assert.deepEqual(manifest.show.layers, config.layers.filter(l => !start || l.id !== '旋律光点'));
    const calls = config.calls.filter(c => included(c.t));
    assert.deepEqual(manifest.show.calls, calls);
    assert.deepEqual(scheduled.filter(c => c.command.startsWith('function hall:')),
      calls.map(c => ({ tick: gameTick(c.t), command: 'function ' + c.run })));
    assert.deepEqual(cleanup.filter(c => c.includes('function hall:')),
      [...new Set(calls.map(c => 'execute at ' + marker + ' run function ' + c.stop))]);
    const sounds = scheduled.filter(c => /\bplaysound\b/.test(c.command));
    assert.equal(manifest.cues, 1);
    assert.equal(sounds.length, 1);
    assert.equal(sounds[0].tick, gameTick(94));
    assert.match(sounds[0].command, new RegExp('playsound ' + sound + ' record'));
    const resources = unzipSync(delivery['resources.zip']);
    const { name: clip } = JSON.parse(strFromU8(resources['assets/rsnote/sounds.json']))[sound.split(':')[1]].sounds[0];
    assert.equal(clip, sound);
    const ogg = resources[clip.replace(/^rsnote:/, 'assets/rsnote/sounds/') + '.ogg'];
    assert.equal(strFromU8(ogg.subarray(0, 4)), 'OggS');
    assert.equal(createHash('sha256').update(ogg).digest('hex'), cue.sha256);
    assert.doesNotMatch(Object.entries(files).filter(([name]) => name.endsWith('.mcfunction'))
      .map(([, bytes]) => strFromU8(bytes)).join('\n'), /playsound (?:minecraft:block\.note_block\.|rsnote:note\.)/);
    evidence.push({ range, start, end, latency: plan.latency, notes: noteBlocks.length,
      lyrics: tOf(lyrics), anchor: { at: anchorPos, tick: anchorOnset }, calls: tOf(scheduled.filter(c => c.command.startsWith('function hall:'))),
      dust: { first: dust[0].tick, last: dust.at(-1).tick, frames: dust.length }, sound: sounds[0].tick });
  }
  return {
    detail: '扩展底座、头颅各测整曲和 [32, 96) 选段。回读实体结构与演出函数，歌词、图层、音符锚点、独立音效和外部函数均与实体线路时钟对齐。无重复音符盒发声；纯原版与未经授权的外部调用均被拒。',
    evidence: { exports: evidence, pureError: pureError.error },
  };
}
