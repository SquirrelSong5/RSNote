import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { unzipSync } from 'fflate';
import { decode } from '../cli/audio.js';

type Cli = (args: string[], fail?: boolean, download?: boolean, profile?: string) => any;
type Layer = {
  sampleKey: string; root: number; sha256: string; name: string; license: string;
  layer: { articulation: string; velocity: [number, number]; source: string };
};
type Audio = Awaited<ReturnType<typeof decode>>;
const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const json = (data: Uint8Array) => JSON.parse(Buffer.from(data).toString('utf8'));
const instrument = 'recorded-cp80';
const voice = 'banjo';
const pitch = 72;
const cases = [
  { tick: 8, velocity: 0.15, length: 3, hash: '5521d510a8b6547dc9f0b4e3fbea9353044b94f73ae23be383c94010a49162e8' },
  { tick: 46, velocity: 0.9, length: 5, hash: '47d4016f803d02212e8bc1d158772b1a2398f45462a5dcd8ce09eeb78cb9151e' },
];

function atRate(audio: Audio, rate: number, ms?: number) {
  const length = Math.ceil((ms === undefined ? audio.data.length : Math.round(ms * audio.sampleRate / 1000)) * rate / audio.sampleRate);
  return Float32Array.from({ length }, (_, j) => {
    const x = j * audio.sampleRate / rate;
    const k = Math.floor(x);
    const at = (frame: number) => {
      const remaining = ms === undefined ? Infinity : ms * audio.sampleRate / 1000 - frame;
      return (audio.data[frame] ?? 0) * Math.max(0, Math.min(1, remaining / (0.025 * audio.sampleRate)));
    };
    return at(k) + (at(k + 1) - at(k)) * (x - k);
  });
}

export function recordingChecks(cli: Cli, out: (name: string) => string, reopenedProfile: string, localCapture: boolean) {
  const sampled = out('15-公共实录.rsn');
  const source = out('15-实录工程.rsn');
  const exact = out('15-按刻收音.rsn');
  const handoff = out('15-时序交接.json');
  const originals = new Map<string, Audio>();
  const ids = new Map<number, string>();
  const selection = ['--public', instrument, '--roots', String(pitch), '--public-articulation', 'natural'];
  let sourceHash: string;
  let expectedEvents: { noteId: string; event: string; onsetTick: number; writtenMs: number }[];

  async function load(project: string) {
    const before = digest(readFileSync(project));
    const status = () => cli(['samples', 'status'])[instrument];
    assert.equal(status().state, 'missing', '下载前须使用空缓存');
    const blocked = cli(['samples', 'cache', ...selection], true);
    assert.match(blocked.error, /RSNOTE_ACCEPTANCE_OFFLINE/);
    assert.equal(status().state, 'missing');
    const downloaded = cli(['samples', 'cache', ...selection], false, true);
    assert.equal(downloaded.state, 'partial');
    assert.equal(downloaded.cached.length, 4);
    for (const { hash } of cases) assert.ok(downloaded.cached.includes(hash), '缺少清单固定的原录音');
    assert.deepEqual(cli(['samples', 'cache', ...selection]), downloaded, '离线缓存结果改变');
    cli(['samples', 'add', project, '--voice', voice, ...selection, '--out', sampled]);
    assert.deepEqual(status(), downloaded, '离线写入工程改变了缓存');
    const samples = (cli(['samples', 'list', sampled]) as Layer[]).filter(s => s.layer);
    assert.deepEqual(samples.map(s => s.sha256).sort(), [...downloaded.cached].sort());
    const reopen = (args: string[]) => cli(args, false, false, reopenedProfile);
    assert.equal(reopen(['samples', 'status'])[instrument].state, 'missing', '重开必须使用独立空缓存');
    assert.deepEqual(reopen(['samples', 'list', sampled]), cli(['samples', 'list', sampled]));
    const triggers = cli(['triggers', project]) as { id: string; r: number; t: number; source?: { midi: number }; midi?: number }[];
    const mappedLayers = [];
    for (const { tick, velocity, length, hash } of cases) {
      const trigger = triggers.find(n => n.r === 0 && n.t === tick);
      assert.ok(trigger, '曲目缺少指定触发');
      assert.equal(trigger.source?.midi ?? trigger.midi, pitch);
      ids.set(tick, trigger.id);
      const layer = samples.find(s => s.sha256 === hash);
      assert.ok(layer?.license.includes('CC BY 3.0'));
      assert.equal(layer.root, pitch);
      assert.ok(velocity >= layer.layer.velocity[0] && velocity <= layer.layer.velocity[1]);
      const preview = reopen(['samples', 'preview', sampled, '--voice', voice, '--midi', String(pitch),
        '--velocity', String(velocity), '--articulation', 'natural', '--out', out(`15-选样-${tick}.wav`)]);
      assert.equal(preview.sample.sha256, hash);
      assert.equal(preview.root, pitch);
      assert.equal(preview.shift, 0);
      const original = out(`15-原录音-${tick}.flac`);
      cli(['samples', 'original', sampled, '--voice', voice, '--sample-key', layer.sampleKey, '--out', original]);
      const bytes = readFileSync(original);
      assert.equal(digest(bytes), hash);
      originals.set(hash, await decode(bytes));
      mappedLayers.push({
        id: voice, root: pitch, name: layer.name, file: basename(original), license: layer.license,
        layer: { ...layer.layer, durationMs: [length * 100, length * 100 + 1] },
      });
    }
    // CP80's published takes have natural tails. Explicit project mappings bind those same
    // originals to score durations so exact-release behavior can be exercised without relabeling the catalog.
    const missingDuration = cli(['samples', 'preview', sampled, '--voice', voice, '--midi', String(pitch),
      '--velocity', String(cases[0].velocity), '--duration-ms', '300', '--out', out('15-未映射时值.wav')], true);
    assert.match(missingDuration.error, /没有长约 .* 秒的录音|缺一段自然收尾的录音/);
    const mapping = out('15-实录时值映射.json');
    writeFileSync(mapping, JSON.stringify(mappedLayers, null, 2));
    const mapped = out('15-已映射时值.rsn');
    cli(['samples', 'map', sampled, '--file', mapping, '--out', mapped]);
    const ops = out('15-实录音符.json');
    writeFileSync(ops, JSON.stringify(cases.map(({ tick, velocity, length }) => ({
      op: 'note.set', track: 1, ids: [ids.get(tick)], voice, a: velocity, tail: { kind: 'recording', ticks: length },
    }))));
    const edited = out('15-指定力度与时值.rsn');
    cli(['edit', mapped, '--ops', ops, '--out', edited]);
    cli(['build', 'configure', edited, '--range', 'heads', '--sound-mode', 'recordings', '--out', source]);
    assert.equal(digest(readFileSync(project)), before);
    sourceHash = digest(readFileSync(source));
    return {
      detail: '空缓存拒绝离线下载，' + (localCapture ? '四层真实原录音经本地响应填入新缓存' : '从公共上游下载 C5 的四个力度层') +
        '，随后断网复用。独立空缓存重开后两个 C5 分别命中 PP 与 FF，原文件 SHA-256 匹配，项目内显式映射时值。',
      evidence: { downloaded, cases },
    };
  }

  async function timing() {
    const inspection = cli(['timing', 'inspect', source, '--track', '1', '--notes']);
    assert.equal(inspection.release, 'natural');
    const revision = inspection.revision;
    const configuration = ['timing', 'configure', source, '--release', 'exact', '--revision', revision];
    assert.equal(cli([...configuration, '--dry-run']).dryRun, true);
    const bad = cli(['timing', 'configure', source, '--release', 'exact', '--revision', 'stale', '--dry-run'], true);
    assert.match(bad.error, /版本/);
    assert.notEqual(cli([...configuration, '--out', exact]).outputRevision, revision);
    const result = cli(['timing', 'handoff', exact, '--out', handoff]);
    const data = json(readFileSync(handoff));
    assert.equal(result.format, 'RSNote-timing-1');
    assert.equal(data.format, result.format);
    assert.equal(data.release, 'exact');
    assert.equal(data.tickMs, 100);
    assert.equal(data.gameTicksPerTick, 2);
    assert.equal(data.fadeMs, 25);
    assert.equal(data.notes.length, cases.length);
    expectedEvents = data.notes;
    for (const { tick, length, hash } of cases) {
      const id = ids.get(tick);
      const original = originals.get(hash)!;
      const found = inspection.notes.find((n: { noteId: string }) => n.noteId === id);
      assert.equal(found.recording.sha256, hash);
      assert.equal(found.release, 'natural');
      const note = data.notes.find((n: { noteId: string }) => n.noteId === id);
      assert.equal(note.track, 1);
      assert.equal(note.midi, pitch);
      assert.equal(note.onsetTick, tick);
      assert.equal(note.onsetGameTick, tick * 2);
      assert.equal(note.writtenMs, length * 100);
      assert.equal(note.recordedMs, Math.round(original.data.length * 1000 / original.sampleRate));
      assert.equal(note.releaseGameTick, (tick + length) * 2);
      assert.equal(note.release, 'variant');
      assert.equal(note.stop, null);
      assert.match(note.event, /^rsnote:/);
    }
    const durations: Record<string, number> = {};
    for (const mode of ['natural', 'exact']) {
      const file = out(`15-原速-${mode}.wav`);
      const result = cli(['timing', 'render', mode === 'exact' ? exact : source, '--out', file]);
      assert.equal(result.release, mode);
      assert.equal(result.recordings, cases.length);
      const rendered = await decode(readFileSync(file));
      const parts = cases.map(({ tick, length, hash }) => ({
        offset: tick * rendered.sampleRate / 10,
        samples: atRate(originals.get(hash)!, rendered.sampleRate, mode === 'exact' ? length * 100 : undefined),
      }));
      const expected = new Float32Array(Math.max(...parts.map(p => p.offset + p.samples.length)));
      for (const part of parts) part.samples.forEach((x, i) => { expected[part.offset + i] += x; });
      assert.equal(rendered.data.length, expected.length);
      assert.ok(expected.some(x => Math.abs(x) > 0.02), '参考混音无声');
      assert.ok(rendered.data.every((x, i) => Math.abs(x - Math.min(1, Math.max(-1, expected[i]))) < 0.0001),
        mode + ' PCM 与按原录音采样率、原增益和相同刻位计算的版本不同');
      durations[mode] = rendered.data.length / rendered.sampleRate;
    }
    assert.ok(durations.natural > durations.exact);
    assert.equal(digest(readFileSync(source)), sourceHash);
    return {
      detail: 'inspect/configure/handoff/render 全部通过。交接 JSON 逐音核对红石刻、游戏刻及收音点；自然尾音与按刻淡出的 WAV 逐样本验证原速、原增益和起音时间。',
      evidence: { notes: data.notes, durations },
    };
  }

  async function readback() {
    const bundle = out('16-实录整曲交付.zip');
    cli(['build', 'bundle', exact, '--out', bundle]);
    const delivery = unzipSync(readFileSync(bundle));
    assert.ok(delivery['structure.nbt'] || delivery['structure.zip'], '整曲交付缺少实体结构');
    const stage = unzipSync(delivery['performance.zip']);
    const commands = Object.entries(stage).filter(([name]) => name.endsWith('.mcfunction'))
      .map(([, contents]) => Buffer.from(contents).toString('utf8')).join('\n');
    for (const effect of ['end_rod', 'firework', '#pulse']) assert.ok(commands.includes(effect), effect);
    assert.doesNotMatch(commands, /playsound minecraft:block\.note_block\./);
    const files = unzipSync(delivery['resources.zip']);
    const { mapping, range } = json(files['circuit.json']);
    assert.equal(range, 'heads');
    const sounds = json(files['assets/rsnote/sounds.json']);
    const evidence = [];
    for (const { tick, hash } of cases) {
      const note = expectedEvents.find(n => n.noteId === ids.get(tick))!;
      const binding = mapping.find((m: { event: string }) => m.event === note.event);
      assert.equal(binding.sourceHash, hash);
      assert.equal(binding.shift, 0);
      assert.equal(binding.release.ms, note.writtenMs);
      assert.ok(binding.keys.some((k: { midi: number; playbackShift: number }) => k.midi === pitch && k.playbackShift === 0));
      const [sample] = sounds[note.event.slice('rsnote:'.length)].sounds;
      const bytes = files[sample.replace(/^rsnote:/, 'assets/rsnote/sounds/') + '.ogg'];
      assert.equal(digest(bytes), binding.sha256);
      const audio = await decode(Buffer.from(bytes));
      const reference = atRate(originals.get(hash)!, audio.sampleRate, note.writtenMs);
      assert.ok(Math.abs(audio.data.length - reference.length) <= 2, '导出 OGG 的收音时长不同');
      let signal = 0, error = 0;
      for (let j = 0; j < Math.min(audio.data.length, reference.length); j++) {
        signal += reference[j] ** 2;
        error += (reference[j] - audio.data[j]) ** 2;
      }
      const errorRatio = Math.sqrt(error / signal);
      assert.ok(signal > 0 && errorRatio < 0.15, '导出 OGG 波形偏离原速参考：' + errorRatio);
      evidence.push({ event: note.event, hash, ms: note.writtenMs, errorRatio });
    }
    return {
      detail: '整曲交付回读实体结构、基础舞台数据包和资源包。按交接事件解码 OGG，验证来源、移调量、SHA-256、收音时长和原速波形。',
      evidence,
    };
  }

  return { load, timing, readback };
}
