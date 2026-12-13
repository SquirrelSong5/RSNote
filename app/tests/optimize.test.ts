import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blank, uid, note, clip, track, triggers } from '../domain/score.js';
import { validate } from '../domain/validate.js';
import { buildCircuit } from '../domain/circuit.ts';
import { audibleScore, optimize } from '../domain/optimize.ts';
import { run } from '../cli/optimize.ts';
import { run as build } from '../cli/build.ts';
import { workflow } from '../cli/workflow.js';
import { pcm } from '../cli/audio.js';
import { makeCue, makeSample } from '../native/samples.ts';

function fixture() {
  const p = { ...blank(), revision: uid() };
  const tr = track('伴奏', 1);
  tr.clips = [
    clip(0, 32, [
      note(-1, 1, 5),
      note(1, 1, 8),
      note(1, 1, 8),
      note(1, 2, 7),
      note(4, 1, 6),
      note(7, 1, 8),
      { ...note(10, 1, 9), tail: { kind: 'repeat', ticks: 8, step: 1 } },
    ]),
  ];
  p.tracks[0].clips = [
    clip(0, 32, [{ ...note(0, 0, 12), tail: { kind: 'repeat', ticks: 8, step: 2 } }]),
  ];
  p.tracks.push(tr);
  return p;
}
const budget = { blocks: 9, width: 12, protect: 1 };
test('四档按实际电路统计，保护轮奏、裁切音，预览不改原谱', () => {
  const p = fixture(),
    snapshot = structuredClone(p);
  const { report, preview, select } = optimize(p, budget);
  assert.equal(report.recommended, 'balanced');
  assert.deepEqual(
    report.candidates.map((c) => c.stats.noteBlocks),
    [17, 9, 6, 4],
  );
  for (const c of report.candidates) {
    const q = preview(c.id);
    const plan = buildCircuit(q, { routing: 'track', layout: 'snake', width: budget.width });
    assert.deepEqual(c.stats.materials, plan.materials);
    assert.deepEqual(c.stats.size, plan.size);
    assert.equal(c.stats.totalBlocks, plan.blocks.length);
    assert.equal(c.stats.noteBlocks, plan.blocks.filter((b) => b.id === 'note_block').length);
    assert.deepEqual(q.tracks[0], snapshot.tracks[0]);
    assert.deepEqual(q.tracks[1].clips[0].ns[0], snapshot.tracks[1].clips[0].ns[0]);
    assert.equal(q.tracks[1].mute, false);
    validate({ format: 'RSNote-prototype-1', project: q });
  }
  assert.throws(() => select('full'));
  assert.equal(select('balanced'), preview('balanced'));
  assert.deepEqual(p, snapshot);
});
test('旧工程按音轨折返，裸调用仍同刻复用、直线布线', () => {
  const p = fixture();
  const legacy = buildCircuit(p);
  assert.equal(legacy.routing, 'compact');
  assert.equal(legacy.layout, 'straight');
  const defaults = { blocks: 512, protect: 1 };
  const { report } = optimize(p, defaults);
  assert.deepEqual(report.budget, {
    ...defaults,
    routing: 'track',
    layout: 'snake',
    support: 'stone',
    width: 48,
  });
  assert.deepEqual(optimize({ ...p, buildWidth: 24 }, defaults).report.budget, {
    ...report.budget,
    width: 24,
  });
  const straight = optimize(p, { ...defaults, layout: 'straight', width: 5 });
  assert.match(straight.report.candidates[0].reasons.join(), /宽度超出/);
  const short = blank();
  short.tracks[0].clips = [clip(0, 2, [note(0, 0, 12)])];
  const narrow = optimize(short, { ...defaults, width: 8 });
  assert.equal(narrow.report.candidates[0].stats.layout, 'straight');
  assert.equal(narrow.select('full').buildLayout, 'snake');
});
test('四种分线逐档核对工程设置、实际布局、线路和用料', () => {
  const p = {
    ...fixture(),
    buildWidth: 60,
    buildLayout: 'straight' as const,
    buildSupport: 'stone_bricks',
  };
  const snapshot = structuredClone(p);
  for (const routing of ['track', 'compact', 'group', 'instrument'] as const) {
    const { report, select } = optimize(
      { ...p, buildRouting: routing },
      { blocks: 512, protect: 1 },
    );
    const settings = { routing, width: 60, layout: 'straight' as const, support: 'stone_bricks' };
    for (const c of report.candidates) {
      const q = select(c.id);
      const plan = buildCircuit(q, settings);
      assert.equal(c.stats.routing, routing);
      assert.equal(c.stats.layout, settings.layout);
      assert.equal(c.stats.support, settings.support);
      assert.deepEqual(c.stats.lanes, plan.lanes);
      assert.deepEqual(c.stats.size, plan.size);
      assert.deepEqual(c.stats.materials, plan.materials);
      assert.ok(c.stats.materials.stone_bricks > 0);
    }
  }
  assert.deepEqual(p, snapshot);
});
test('静音和独奏排除轨不参与预算或删音，保护不可听轨不会虚增成本', () => {
  for (const mode of ['mute', 'solo']) {
    const p = fixture();
    if (mode === 'mute') p.tracks[1].mute = true;
    else p.tracks[0].solo = true;
    const before = structuredClone(p);
    const { report, preview } = optimize(p, { ...budget, blocks: 4, protect: 2 });
    assert.deepEqual(report.excludedTracks, [2]);
    assert.equal(report.protectedHits, 0);
    assert.equal(report.recommended, 'full');
    assert.equal(report.candidates[0].stats.hits, 4);
    for (const c of report.candidates) {
      const q = preview(c.id);
      assert.deepEqual(q.tracks[1], before.tracks[1]);
      assert.equal(c.removed, 0);
      assert.equal(c.notes, 1);
      assert.equal(c.stats.hits, [...triggers(audibleScore(q))].length);
    }
    assert.deepEqual(p, before);
  }
});
test('零力度轮奏原样保留，不增加预算，仍按同键起音截断上一音', () => {
  const p = fixture();
  const silent = { ...note(3, 0, 12, 0), tail: { kind: 'repeat', step: 1, ticks: 12 } };
  p.tracks[0].clips[0].ns.push(silent);
  p.tracks[1].clips[0].ns.push({ ...silent, id: uid() });
  const before = structuredClone(p);
  const { report, preview } = optimize(p, { ...budget, blocks: 2 });
  assert.equal(report.zeroNotes, 2);
  assert.equal(report.protectedHits, 2);
  assert.equal(report.candidates[1].removed, 6);
  assert.equal(report.candidates[1].naturalized, 0);
  for (const c of report.candidates) {
    const q = preview(c.id);
    for (const [r, tr] of q.tracks.entries())
      assert.deepEqual(tr.clips[0].ns.at(-1), before.tracks[r].clips[0].ns.at(-1));
    const hits = [...triggers(audibleScore(q))];
    assert.ok(hits.every((n) => n.a > 0));
    assert.deepEqual(
      hits.filter((n) => n.r === 0).map((n) => n.t),
      [0, 2],
    );
    assert.equal(c.stats.hits, hits.length);
  }
  p.tracks[0].mute = true;
  p.tracks[1].mute = true;
  assert.equal(optimize(p, budget).report.feasible, false);
});
test('保护超支、直线回退超宽、空谱均不误报达标', () => {
  for (const b of [
    { ...budget, blocks: 3 },
    { ...budget, width: 2 },
  ]) {
    const { report, select } = optimize(fixture(), b);
    assert.equal(report.recommended, null);
    assert.ok(report.candidates.every((c) => !c.feasible && c.reasons.length));
    assert.throws(() => select('minimal'));
  }
  const empty = optimize(blank(), budget);
  assert.ok(empty.report.candidates.every((c) => !c.stats && !c.feasible));
  assert.throws(() => optimize(fixture(), { ...budget, protect: 3 }));
  assert.throws(() => optimize(fixture(), { ...budget, width: 360001 }));
});
test('无保护时按预算保留起音，零预算不输出空谱', () => {
  const { report } = optimize(fixture(), { ...budget, blocks: 2, protect: 0 });
  assert.equal(report.candidates[1].stats.noteBlocks, 2);
  assert.equal(optimize(fixture(), { ...budget, blocks: 0, protect: 0 }).report.feasible, false);
});
test('CLI 只优化独奏轨，另存保留被排除轨和零力度延音', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-audible-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'song.rsn'),
    out = join(dir, 'balanced.rsn');
  const p = fixture();
  p.tracks[1].solo = true;
  const silent = { ...note(0, 1, 6, 0), tail: { kind: 'hold', ticks: 9 } };
  p.tracks[1].clips[0].ns.push(silent);
  writeFileSync(file, JSON.stringify({ format: 'RSNote-prototype-1', project: p }));
  const result = await run([file, '--blocks', '2', '--apply', 'auto', '--out', out]);
  assert.ok(typeof result !== 'string');
  assert.deepEqual(result.excludedTracks, [1]);
  assert.equal(result.zeroNotes, 1);
  assert.equal(result.recommended, 'balanced');
  const saved = validate(JSON.parse(readFileSync(out, 'utf8'))).project;
  assert.equal(buildCircuit(saved).hits, 2);
  assert.deepEqual(saved.tracks[0], p.tracks[0]);
  assert.deepEqual(saved.tracks[1].clips[0].ns.at(-1), silent);
});
test('CLI 报告、另存、拒绝覆盖及错误参数', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-opt-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'a b.rsn'),
    out = join(dir, 'new.rsn'),
    json = join(dir, 'report.json');
  const p = fixture(),
    data = JSON.stringify({ format: 'RSNote-prototype-1', project: p, view: { cursor: 2 } });
  writeFileSync(file, data);
  assert.match(String(await run(['--help'])), /--protect/);
  const args = [file, '--blocks', '9', '--width', '12'];
  await run([...args, '--out', json]);
  assert.deepEqual(JSON.parse(readFileSync(json, 'utf8')), await run(args));
  for (const extra of [
    ['--protect', '9'],
    ['--revision', 'bad'],
    ['--blocks', '4'],
    ['--protect', '1.2'],
    ['--layout', 'flat'],
    ['--routing', 'auto'],
    ['--support', 'sand'],
    ['--routing', 'group', '--routing', 'compact'],
    ['--apply', 'full', '--out', out],
    ['--bad', '1'],
  ])
    await assert.rejects(run([...args, ...extra]));
  assert.ok(!existsSync(out));
  const apply = [...args, '--apply', 'auto', '--out', out];
  await run(apply);
  await assert.rejects(run(apply), /EEXIST/);
  const saved = validate(JSON.parse(readFileSync(out, 'utf8')));
  assert.notEqual(saved.project.revision, p.revision);
  assert.equal(buildCircuit(saved.project).hits, 9);
  assert.equal(saved.project.buildWidth, 12);
  const full = join(dir, 'full.rsn');
  await run([file, '--width', '33', '--apply', 'full', '--out', full]);
  const original = validate(JSON.parse(readFileSync(full, 'utf8'))).project;
  assert.deepEqual(original.tracks, p.tracks);
  assert.equal(original.buildWidth, 33);
  const again = await run([full]);
  assert.ok(typeof again !== 'string');
  assert.equal(again.budget.width, 33);
  assert.deepEqual(saved.view, { cursor: 2 });
  assert.equal(readFileSync(file, 'utf8'), data);
});
test('CLI 能试听超支方案，auto 试听推荐方案，不改预算或原文件', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-preview-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, '原 曲.rsn'),
    full = join(dir, '完整.wav'),
    auto = join(dir, '推荐.wav');
  const project = fixture();
  const raw = JSON.stringify({ format: 'RSNote-prototype-1', project });
  writeFileSync(file, raw);
  const args = [file, '--blocks', '9', '--width', '12', '--revision', project.revision];
  const report = await run(args);
  assert.ok(typeof report === 'object');
  assert.match(String(await run(['--help'])), /--preview/);
  const preview = [...args, '--preview', 'full', '--out', full];
  const result = await run(preview);
  assert.partialDeepStrictEqual(result, {
    ...report,
    previewed: 'full',
    previewFeasible: false,
    hits: 17,
    range: [0, 150],
    out: full,
  });
  assert.ok(typeof result === 'object' && !('outputRevision' in result) && !('applied' in result));
  const a = readFileSync(full);
  assert.equal(a.toString('ascii', 0, 4), 'RIFF');
  assert.equal(a.toString('ascii', 8, 12), 'WAVE');
  assert.ok(a.subarray(44).some((b) => b !== 0));
  await assert.rejects(run(preview), /EEXIST/);
  assert.deepEqual(readFileSync(full), a);
  assert.partialDeepStrictEqual(await run([...args, '--preview', 'auto', '--out', auto]), {
    previewed: 'balanced',
    previewFeasible: true,
    hits: 9,
  });
  assert.ok(!a.equals(readFileSync(auto)));
  assert.equal(readFileSync(file, 'utf8'), raw);
});

test('CLI 无达标方案时仍能分段试听，沿用独奏、零力度截断、自定义采样和音效', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-preview-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'score.rsn'),
    out = join(dir, 'test.wav'),
    reference = join(dir, 'reference.wav');
  const bytes = pcm(
    Float32Array.from({ length: 4800 }, (_, i) => Math.sin(i * 0.1) * 0.3),
    24000,
  );
  const sample = await makeSample({ id: 'harp', name: '私有采样', file: 'note.wav', bytes });
  const cue = await makeCue({ name: 'fx.wav', t: 4, kind: 'effect', volume: 0.5, bytes });
  const project = { ...fixture(), samples: [sample], cues: [cue] };
  project.tracks[0].solo = true;
  project.tracks[0].clips[0].ns.push(note(3, 0, 12, 0));
  writeFileSync(file, JSON.stringify({ format: 'RSNote-prototype-1', project }));
  const args = [file, '--blocks', '0', '--preview', 'minimal', '--start', '2', '--end', '6'];
  const result = await run([...args, '--out', out]);
  assert.partialDeepStrictEqual(result, {
    previewed: 'minimal',
    previewFeasible: false,
    feasible: false,
    recommended: null,
    range: [2, 6],
    hits: 1,
    excludedTracks: [2],
    zeroNotes: 1,
  });
  for (const value of [sample.name, sample.ogg, cue.ogg])
    assert.ok(!JSON.stringify(result).includes(value));
  await workflow('export', [file], { start: '2', end: '6', audible: true, out: reference });
  assert.ok(readFileSync(out).equals(readFileSync(reference)));
});

test('CLI 试听不绕过达标检查，拒绝冲突、无效范围和错误输出', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-preview-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'song.rsn'),
    wav = join(dir, 'bad.wav'),
    out = join(dir, 'bad.rsn');
  writeFileSync(file, JSON.stringify({ format: 'RSNote-prototype-1', project: fixture() }));
  const args = [file, '--blocks', '0'];
  for (const flags of [
    ['--preview', 'full'],
    ['--preview', 'full', '--out', out],
    ['--preview', 'full', '--apply', 'full', '--out', out],
    ['--apply', 'minimal', '--out', out],
    ['--apply', 'auto', '--out', out],
    ['--start', '1'],
    ['--end', '2', '--apply', 'full', '--out', out],
    ['--preview', 'auto', '--out', wav],
    ['--preview', 'unknown', '--out', wav],
    ['--preview', 'full', '--preview', 'simple', '--out', wav],
    ['--preview', 'full', '--revision', 'old', '--out', wav],
    ['--preview', 'full', '--start', '3', '--end', '3', '--out', wav],
    ['--preview', 'full', '--end', '18001', '--out', wav],
    ['--preview', 'full', '--start', '33', '--out', wav],
  ]) {
    await assert.rejects(run([...args, ...flags]));
    assert.ok(!existsSync(wav) && !existsSync(out));
  }
});

test('CLI 显式覆盖与工程继承，完整和删音方案另存后与 build materials 一致', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-budget-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'score.rsn');
  const project = {
    ...fixture(),
    buildLayout: 'straight',
    buildWidth: 80,
    buildRouting: 'group',
    buildSupport: 'cobblestone',
  };
  writeFileSync(file, JSON.stringify({ format: 'RSNote-prototype-1', project }));
  for (const id of ['full', 'balanced']) {
    const out = join(dir, id + '.rsn');
    const flags =
      id === 'full'
        ? ['--support', 'bricks']
        : [
            '--routing',
            'instrument',
            '--layout',
            'snake',
            '--width',
            '24',
            '--support',
            'polished_andesite',
          ];
    const result = await run([
      file,
      ...flags,
      '--blocks',
      id === 'full' ? '512' : '9',
      '--apply',
      id,
      '--out',
      out,
    ]);
    assert.ok(typeof result === 'object');
    const stats = result.candidates.find((c) => c.id === id).stats;
    const expected =
      id === 'full'
        ? ['group', 'straight', 80, 'bricks']
        : ['instrument', 'snake', 24, 'polished_andesite'];
    const saved = validate(JSON.parse(readFileSync(out, 'utf8'))).project;
    assert.deepEqual(
      [saved.buildRouting, saved.buildLayout, saved.buildWidth, saved.buildSupport],
      expected,
    );
    const again = await run([out]);
    assert.ok(typeof again === 'object');
    assert.deepEqual(again.candidates[0].stats, stats);
    const built = await build(['materials', out]);
    assert.ok(typeof built === 'object' && 'materials' in built && 'size' in built);
    assert.deepEqual(built.size, stats.size);
    assert.deepEqual(built.materials, stats.materials);
    assert.deepEqual(built.lanes, stats.lanes);
    assert.deepEqual([built.routing, built.layout, built.width, built.support], expected);
  }
});
