import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { blank, clip, note, track, uid } from '../domain/score.js';
import { supportsFor } from '../domain/support.ts';
import { buildCircuit } from '../domain/circuit.ts';
import { run as command } from '../cli/build.ts';
import { makeSample } from '../native/samples.ts';
import { pcm } from '../cli/audio.js';
import { planJSON, planManifest } from '../ui/engineering-data.ts';
import { unzipSync } from 'fflate';

import type { TestContext } from 'node:test';
import type { Plan, layers } from '../cli/build-plan.ts';
type Result = Partial<Plan> & {
  valid?: boolean;
  blockCount?: number;
  counts?: Record<string, number>;
  layers?: ReturnType<typeof layers>;
  tiles?: { x: number; out: string }[];
  custom?: string[];
  synthetic?: string[];
  audible?: number;
  out?: string;
};
async function run(args: string[]): Promise<Result> {
  const result = await command(args);
  assert.ok(typeof result === 'object');
  return result;
}
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote build-'));
  const path = (name: string) => join(dir, name);
  const original = process.env.RSNOTE_PROFILE;
  process.env.RSNOTE_PROFILE = dir;
  t.after(() => {
    if (original === undefined) delete process.env.RSNOTE_PROFILE;
    else process.env.RSNOTE_PROFILE = original;
    rmSync(dir, { recursive: true, force: true });
  });
  const project = {
    ...blank(),
    revision: uid(),
    name: '曲目</script><script>alert(1)</script>',
    gameVersion: '26.1.2',
  };
  const n = { ...note(3, 0, 12), tail: { kind: 'repeat', step: 2, ticks: 6 } };
  project.tracks[0].clips = [clip(0, 130, [n, note(110, 0, 5)])];
  const file = path('新 曲.rsn');
  const save = () => writeFileSync(file, JSON.stringify({ format: 'RSNote-prototype-1', project }));
  save();
  return { path, file, save, project, n };
}

test('help and strict per-command arguments', async (t) => {
  const { file, path } = fixture(t);
  const help = String(await command(['--help']));
  assert.match(help, /rsnote-plan.json/);
  assert.match(help, /--routing track\|compact\|instrument\|group/);
  assert.ok(help.includes('--support 方块ID'));
  const list = await command(['supports', file]);
  assert.ok(typeof list === 'object' && 'supports' in list);
  assert.deepEqual(
    list.supports.map((b) => b.id),
    supportsFor('26.1.2').map((b) => b.id),
  );
  await assert.rejects(run(['supports', file, '--support', 'stone']));
  assert.match(help, /configure/);
  for (const args of [
    ['check', file, '--mode', 'invalid'],
    ['plan', file, '--start', '3', '--end', '3'],
    ['export', file],
    ['plan', file, '--out', path('oops.rsn')],
    ['check', file, '--width', '1.5'],
    ['check', file, '--width', '360001'],
    ['check', file, '--layout', 'folded'],
    ['plan', file, '--routing', 'constructor'],
    ['plan', file, '--routing', 'track', '--routing', 'group'],
    ['preview', file, '--support', 'sand', '--out', path('bad.html')],
    ['bundle', file, '--routing', ' ', '--out', path('bad.zip')],
    ['configure', file, '--out', path('copy.rsn')],
    ['configure', file, '--routing', 'group'],
    ['configure', file, '--width', '48', '--start', '0', '--out', path('copy.rsn')],
    ['configure', file, '--support', 'stone', '--out', path('bad.json')],
    ['check', file, '--revision', '123'],
    ['check', file, '--start', '0', '--start', '1'],
    ['check', file, '--out', file],
    ['diff', file],
    ['listen', file, '--at', '1,2'],
    ['layers', file, '--layer', '3'],
  ])
    await assert.rejects(run(args));
  assert.equal((await run(['check', file, '--end', '3'])).valid, false);
  await assert.rejects(run(['generate', file, '--end', '3', '--out', path('empty.json')]));
  assert.ok(!existsSync(path('empty.json')));
});
test('routing pools audible tracks by group, actual voice or onset, with shared defaults', async (t) => {
  const { file, path, project, save } = fixture(t);
  Object.assign(project.tracks[0], { group: '主奏' });
  project.tracks.push(
    { ...track('回应', 0), clips: [clip(0, 10, [note(4, 2, 12)])] },
    { ...track('左', 0), clips: [clip(0, 10, [note(6, 0, 9)])] },
    { ...track('右', 0), clips: [clip(0, 10, [note(8, 0, 2)])] },
  );
  Object.assign(project.tracks[1], { group: '主奏' });
  save();
  const p = await run(['plan', file]);
  assert.deepEqual([p.routing, p.support, p.layout, p.width], ['track', 'stone', 'snake', 48]);
  assert.equal(p.lanes.length, 4);
  assert.deepEqual(p.trackNames, ['旋律', '回应', '左', '右']);
  assert.deepEqual(p.instruments, [
    { index: 0, id: 'harp', name: '竖琴' },
    { index: 2, id: 'flute', name: '长笛' },
  ]);
  const frozen = path('多轨.json');
  writeFileSync(frozen, JSON.stringify(p));
  const comparison = await command([
    'diff',
    frozen,
    file,
    '--routing',
    'group',
    '--support',
    'bricks',
  ]);
  assert.ok(typeof comparison === 'object' && 'before' in comparison);
  assert.ok(comparison.before.valid && comparison.after.valid);
  assert.deepEqual(comparison.before.lanes, p.lanes);
  assert.equal(comparison.before.support, 'stone');
  assert.equal(comparison.after.support, 'bricks');
  assert.equal(comparison.after.lanes.length, 3);
  assert.deepEqual(comparison.score, { added: [], removed: [], changed: [] });
  for (const [routing, lines] of [
    ['group', [[0, 1], [2], [3]]],
    ['instrument', [[0, 2, 3], [1]]],
    ['compact', [[0, 1, 2, 3]]],
  ] as const) {
    const report = await run(['validate', file, '--routing', routing]);
    assert.ok(report.valid);
    assert.equal(report.routing, routing);
    assert.deepEqual(report.lanes.map((l) => l.tracks).sort(), lines);
    assert.equal(
      report.lanes.reduce((n, l) => n + l.hits, 0),
      p.hits,
    );
    assert.ok(report.hints.length);
  }
  for (const { id: support } of supportsFor('26.1.2')) {
    const m = await run(['materials', file, '--support', support]);
    assert.ok(m.materials[support] > 0);
    if (support === 'dirt') assert.ok(m.materials.dirt > 6);
    else assert.equal(m.materials.dirt, 6);
  }
});

test('CLI preserves newer supports on disk but blocks incompatible targets and manifests', async (t) => {
  const { file, path, save, project } = fixture(t);
  const out = path('new.rsn'),
    plan = path('new.json');
  await assert.rejects(run(['configure', file, '--support', 'poplar_log', '--out', out]), /26\.3/);
  project.gameVersion = '26.4';
  save();
  await run(['configure', file, '--support', 'poplar_log', '--out', out]);
  assert.equal((await run(['validate', out])).support, 'poplar_log');
  await run(['export', out, '--out', plan]);
  for (const f of [out, plan]) {
    const data = JSON.parse(readFileSync(f, 'utf8'));
    (data.project ?? data).gameVersion = '1.16.5';
    writeFileSync(f, JSON.stringify(data));
    assert.equal((await run(['validate', f])).valid, false);
    await assert.rejects(run(['export', f, '--out', path('invalid.litematic')]), /26\.3/);
  }
  assert.equal((await run(['validate', out, '--support', 'stone'])).valid, true);
});

test('group routing verifies reconstructed lanes against original track groups', async (t) => {
  const { file, path, project, save } = fixture(t);
  project.tracks.push(
    { ...track('回应', 0), clips: [clip(0, 10, [note(4, 2, 12)])] },
    { ...track('独立', 0), clips: [clip(0, 10, [note(6, 0, 9)])] },
  );
  for (const r of [0, 1]) Object.assign(project.tracks[r], { group: '2' });
  save();
  const json = path('group.json');
  const opts = { routing: 'group', layout: 'snake', width: 48, mode: 'full' } as const;
  const desktop = planManifest(buildCircuit(project, opts), project, opts);
  writeFileSync(json, planJSON(desktop));
  const checked = await run(['check', json]);
  assert.ok(checked.valid);
  assert.deepEqual(checked.trackGroups, [0, 0, 2]);
  const plan = await run(['plan', file, '--routing', 'group']);
  assert.deepEqual(plan.trackGroups, checked.trackGroups);
  assert.deepEqual((await run(['plan', json])).trackGroups, checked.trackGroups);
  const compact = await run(['plan', file, '--routing', 'compact']);
  for (const bad of [
    { ...compact, routing: 'group' },
    { ...plan, trackGroups: [0, 1, 2] },
    { ...plan, trackGroups: undefined },
  ]) {
    writeFileSync(json, JSON.stringify(bad));
    const result = await run(['check', json]);
    assert.equal(result.valid, false);
    assert.ok(result.issues.some((i) => i.level === 'error' && i.message.includes('分组')));
  }
  for (const trackGroups of [null, [0], [0, 0, 1], [0, 0, 3], [0, '0', 2]]) {
    writeFileSync(json, JSON.stringify({ ...plan, trackGroups }));
    await assert.rejects(run(['check', json]), /分组索引/);
  }
});

test('noteId is optional but must be a valid score ID when present', async (t) => {
  const { file, path } = fixture(t);
  const plan = await run(['plan', file]);
  const json = path('ids.json');
  const block = plan.blocks.find((b) => b.id === 'note_block');
  for (const noteId of [null, 1, {}, ['abc'], '', 'not-an-id', 'a'.repeat(65)]) {
    Object.assign(block, { noteId });
    writeFileSync(json, JSON.stringify(plan));
    await assert.rejects(run(['check', json]), /noteId/);
  }
  delete block.noteId;
  writeFileSync(json, JSON.stringify(plan));
  assert.ok((await run(['check', json])).valid);
});

test('sheet and spatial aliases honor the same project overrides', async (t) => {
  const { file, path } = fixture(t);
  const options = ['--routing', 'instrument', '--support', 'polished_andesite', '--width', '24'];
  for (const cmd of ['layers', 'tune', 'listen', 'spatial', 'play', 'export']) {
    const out = ['layers', 'tune'].includes(cmd) ? [] : ['--out', path(cmd + '.wav')];
    const result = await run([cmd, file, ...options, ...out]);
    assert.deepEqual(
      [result.routing, result.support, result.width],
      ['instrument', 'polished_andesite', 24],
    );
  }
});

test('configure validates revision, preserves the original and writes effective settings only to a new copy', async (t) => {
  const { file, path, project, save } = fixture(t);
  Object.assign(project, { buildWidth: 24, buildLayout: 'straight' });
  save();
  const source = readFileSync(file, 'utf8');
  const copy = path('配置.rsn');
  const args = [
    'configure',
    file,
    '--routing',
    'group',
    '--support',
    'stone_bricks',
    '--out',
    copy,
  ];
  await assert.rejects(run([...args, '--revision', uid()]), /版本/);
  assert.ok(!existsSync(copy));
  const result = await command([...args, '--revision', project.revision]);
  assert.ok(typeof result === 'object' && 'outputRevision' in result);
  assert.notEqual(result.outputRevision, project.revision);
  const saved = JSON.parse(readFileSync(copy, 'utf8')).project;
  assert.deepEqual(saved, {
    ...project,
    revision: result.outputRevision,
    buildRouting: 'group',
    buildSupport: 'stone_bricks',
  });
  await assert.rejects(run(args), /存在/);
  await assert.rejects(run(['configure', file, '--width', '16', '--out', file]), /存在/);
  assert.equal(readFileSync(file, 'utf8'), source);
  const configured = await run(['diagnose', copy]);
  assert.deepEqual(
    [configured.routing, configured.support, configured.layout, configured.width],
    ['group', 'stone_bricks', 'straight', 24],
  );
  const out = path('交付.zip');
  const override = [
    '--routing',
    'instrument',
    '--support',
    'bricks',
    '--layout',
    'snake',
    '--width',
    '16',
  ];
  const bundle = await run(['bundle', copy, ...override, '--out', out]);
  assert.deepEqual(
    [bundle.routing, bundle.support, bundle.layout, bundle.width],
    ['instrument', 'bricks', 'snake', 16],
  );
  assert.ok(
    gunzipSync(unzipSync(readFileSync(out))['music.litematic']).includes('minecraft:bricks'),
  );
  assert.deepEqual(JSON.parse(readFileSync(copy, 'utf8')).project, saved);
});

test('JSON preserves reusable wiring and track labels, and reads legacy manifests', async (t) => {
  const { file, path } = fixture(t);
  const out = path('线路.json');
  const p = await run([
    'export',
    file,
    '--routing',
    'compact',
    '--support',
    'cobblestone',
    '--out',
    out,
  ]);
  const checked = await run(['check', out]);
  assert.ok(checked.valid);
  for (const key of ['routing', 'support', 'width', 'lanes', 'trackNames', 'instruments', 'hints'])
    assert.deepEqual(checked[key], p[key]);
  const csv = path('调音.csv');
  await run(['tune', out, '--out', csv]);
  assert.match(readFileSync(csv, 'utf8'), /旋律/);
  await assert.rejects(run(['plan', out, '--routing', 'track']), /--routing/);
  await assert.rejects(run(['configure', out, '--width', '48', '--out', path('x.rsn')]), /工程/);
  await assert.rejects(run(['bundle', out, '--out', path('x.zip')]), /工程/);
  const bad = JSON.parse(readFileSync(out, 'utf8'));
  bad.lanes[0].instruments = [999];
  writeFileSync(out, JSON.stringify(bad));
  const diagnosis = await run(['check', out]);
  assert.equal(diagnosis.valid, false);
  assert.ok(diagnosis.issues.some((i) => i.message.includes('分线')));
  const legacy = await run(['plan', file, '--layout', 'straight', '--routing', 'compact']);
  delete legacy.trackGroups;
  for (const key of ['routing', 'support', 'width', 'lanes', 'trackNames', 'instruments', 'hints'])
    delete legacy[key];
  writeFileSync(out, JSON.stringify(legacy));
  const old = await run(['check', out]);
  assert.ok(old.valid);
  assert.deepEqual([old.routing, old.support, old.trackNames], ['compact', 'stone', []]);
  assert.deepEqual(old.lanes, p.lanes);
  assert.match(old.hints.join(''), /轨道名/);
});

test('manifest layout and width agree with actual bends and allow equivalent widths', async (t) => {
  const { file, path } = fixture(t);
  const json = path('folded.json');
  const check = (plan: Result) => {
    writeFileSync(json, JSON.stringify(plan));
    return run(['check', json]);
  };
  const folded = await run(['plan', file, '--layout', 'snake', '--width', '48']);
  assert.equal(folded.size.x, 47);
  for (const width of [48, 47, undefined]) assert.ok((await check({ ...folded, width })).valid);
  for (const width of [9, 46, 49]) {
    const result = await check({ ...folded, width });
    assert.equal(result.valid, false);
    assert.ok(result.issues.some((i) => i.level === 'error' && i.message.includes('宽度')));
  }
  const straight = await check({ ...folded, layout: 'straight' });
  assert.equal(straight.valid, false);
  assert.ok(straight.issues.some((i) => i.level === 'error' && i.message.includes('直线')));
  await assert.rejects(run(['export', json, '--out', path('bad.json')]), /直线/);
});

test('short snakes, narrow straight fallback and explicit straight plans round trip', async (t) => {
  const { file, path } = fixture(t);
  const json = path('short.json');
  async function valid(plan: Result) {
    writeFileSync(json, JSON.stringify(plan));
    return (await run(['check', json])).valid;
  }
  const snake = ['plan', file, '--layout', 'snake', '--width'];
  const short = await run([...snake, '9', '--end', '8']);
  assert.equal(short.layout, 'snake');
  assert.ok(await valid(short));
  assert.equal(await valid({ ...short, width: 8 }), false);
  assert.ok(await valid(await run([...snake, '9'])));
  const fallback = await run([...snake, '8']);
  const straight = await run(['plan', file, '--layout', 'straight', '--width', '9']);
  for (const plan of [fallback, straight]) {
    assert.equal(plan.layout, 'straight');
    assert.ok(await valid(plan));
    assert.equal(await valid({ ...plan, layout: 'snake', width: 9 }), false);
  }
});

test('range, tails, folded layout, material totals and layer tuning', async (t) => {
  const { file } = fixture(t);
  const p = await run(['plan', file, '--layout', 'snake', '--width', '24']);
  assert.equal(p.layout, 'snake');
  assert.equal(p.hits, 4);
  assert.equal((await run(['plan', file, '--mode', 'natural'])).hits, 2);
  const args = [file, '--start', '5', '--end', '7'];
  const m = await run(['materials', ...args]);
  assert.equal(m.materials.note_block, 1);
  assert.equal(
    Object.values(m.materials).reduce((a, b) => a + b),
    m.blockCount,
  );
  const { layers } = await run(['tune', ...args, '--layer', '2']);
  const b = layers[0].blocks.find((b) => b.id === 'note_block');
  assert.equal(b.t, 5);
  assert.equal(b.base, 'dirt');
  assert.equal(b.clicks, 12);
  assert.equal(b.voice, 'harp');
  assert.equal(
    (await run(['layers', ...args])).layers.flatMap((l) => l.blocks).length,
    m.blockCount,
  );
});
test('plan round trip, physical diff and fresh diagnostics for edited plans', async (t) => {
  const { file, path, n, save } = fixture(t),
    out = path('rsnote-plan.json');
  await run(['generate', file, '--out', out]);
  const p = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(p.gameVersion, '26.1.2');
  assert.equal((await run(['validate', out])).valid, true);
  await assert.rejects(run(['export', file, '--out', out]), /存在/);
  assert.deepEqual((await run(['diff', out, file])).counts, { added: 0, removed: 0, changed: 0 });
  n.k++;
  save();
  assert.equal((await run(['diff', out, file])).counts.changed, 3);
  p.blocks.find((b) => b.id === 'note_block').props.note = '0';
  p.materials.stone++;
  writeFileSync(out, JSON.stringify(p));
  const d = await command(['diagnose', out]);
  assert.ok(typeof d === 'object' && 'diagnostics' in d && 'counts' in d);
  assert.equal(d.valid, false);
  assert.ok(d.counts.error >= 2);
  assert.ok(d.diagnostics.some((i) => i.block?.id === 'note_block'));
  await assert.rejects(run(['export', out, '--out', path('bad.nbt')]));
  await assert.rejects(run(['check', out, '--start', '1']));
});
test('gzip Litematic and structure tiles with offsets, no overwrite on tile collision', async (t) => {
  const { file, path } = fixture(t);
  const args = ['export', file, '--layout', 'straight', '--out'];
  const out = path('song.nbt'),
    second = path('song_48_0_0.nbt');
  writeFileSync(second, 'protected');
  await assert.rejects(run([...args, out]), /存在/);
  assert.ok(!existsSync(out));
  assert.equal(readFileSync(second, 'utf8'), 'protected');
  const { tiles } = await run([...args, path('a.nbt')]);
  assert.deepEqual(
    tiles.map((t) => t.x),
    [0, 48],
  );
  for (const tile of tiles) {
    const raw = gunzipSync(readFileSync(tile.out));
    assert.equal(raw[0], 10);
    assert.ok(raw.includes('palette'));
  }
  const lite = path('a.litematic');
  await run([...args, lite]);
  assert.ok(gunzipSync(readFileSync(lite)).includes('BlockStatePalette'));
  const zip = path('tiles.zip');
  await run([...args, zip]);
  const files = unzipSync(readFileSync(zip));
  assert.ok(files['rsnote_48_0_0.nbt']);
  assert.match(Buffer.from(files['offsets.csv']).toString(), /rsnote_48_0_0/);
});
test('desktop and CLI produce the same manifest and preserve leading silence on reload', async (t) => {
  const { file, path, project, save } = fixture(t);
  project.tracks.push(track('留空', 0), {
    ...track('副声部', 2),
    clips: [clip(0, 10, [note(5, 0, 9)])],
  });
  Object.assign(project, { buildLayout: 'snake', buildWidth: 16, buildSupport: 'bricks' });
  save();
  for (const routing of ['track', 'instrument'] as const) {
    const opts = {
      start: 2,
      layout: 'snake',
      width: 16,
      support: 'bricks',
      routing,
      mode: 'natural',
    } as const;
    const plan = buildCircuit(project, opts);
    const desktop = path(routing + '.json');
    writeFileSync(desktop, planJSON(planManifest(plan, project, opts)));
    const cli = path(routing + '-cli.json');
    const args = ['--start', '2', '--routing', routing, '--mode', 'natural'];
    await run(['plan', file, ...args, '--out', cli]);
    const expected = JSON.parse(readFileSync(cli, 'utf8'));
    assert.deepEqual(JSON.parse(readFileSync(desktop, 'utf8')), expected);
    const checked = await run(['check', desktop]);
    assert.ok(checked.valid);
    assert.equal(checked.origin, 2);
    assert.equal(checked.lanes.length, routing === 'track' ? 2 : 1);
    assert.deepEqual(checked.trackNames, ['旋律', '留空', '副声部']);
    const reloaded = await command(['plan', desktop]);
    assert.ok(typeof reloaded === 'object' && 'format' in reloaded);
    const encoded = planJSON(reloaded, reloaded.gameVersion);
    assert.deepEqual(JSON.parse(new TextDecoder().decode(encoded)), expected);
    const csv = path(routing + '.csv');
    await run(['tune', desktop, '--out', csv]);
    assert.match(readFileSync(csv, 'utf8'), /副声部/);
  }
});
test('legacy desktop compact plan interoperates and CSV uses the requested layer', async (t) => {
  const { file, path } = fixture(t);
  const p = await run([
    'plan',
    file,
    '--start',
    '2',
    '--routing',
    'compact',
    '--layout',
    'snake',
    '--width',
    '16',
    '--support',
    'bricks',
  ]);
  const json = path('desktop.json');
  const { name, blocks, size, start, gameVersion } = p;
  writeFileSync(json, JSON.stringify({ name, blocks, size, start, gameVersion }));
  const checked = await run(['check', json]);
  assert.ok(checked.valid);
  assert.equal(checked.origin, 3);
  assert.equal(checked.routing, 'compact');
  assert.deepEqual(checked.trackNames, []);
  assert.equal(checked.reset, p.reset);
  assert.equal(checked.support, 'bricks');
  assert.deepEqual(checked.lanes, p.lanes);
  const csv = path('materials.csv');
  await run(['materials', json, '--out', csv]);
  assert.match(readFileSync(csv, 'utf8'), /note_block/);
  const layer = path('layer.csv');
  await run(['layers', file, '--layer', '1', '--out', layer]);
  assert.doesNotMatch(readFileSync(layer, 'utf8'), /note_block/);
  assert.match(readFileSync(layer, 'utf8'), /dirt/);
});
async function attachSample(project: {
  samples?: Awaited<ReturnType<typeof makeSample>>[];
  ref: { name: string; data: string } | null;
}) {
  const wav = pcm(
    Float32Array.from({ length: 4800 }, (_, i) => Math.sin(i * 0.13) * 0.3),
    24000,
  );
  const sample = await makeSample({
    id: 'harp',
    name: 'PrivateSample',
    file: 'private.wav',
    bytes: wav,
    key: undefined,
  });
  project.samples = [sample];
  project.ref = { name: 'PrivateRef', data: Buffer.from('PrivateRefBytes').toString('base64') };
  return [sample.original, sample.ogg, sample.name, project.ref.name, project.ref.data];
}
test('custom Ogg takes precedence over the game bank and is excluded from plans and results', async (t) => {
  const { project, file, path, save } = fixture(t);
  const privateValues = await attachSample(project);
  save();
  mkdirSync(path('versions'));
  writeFileSync(
    path('versions/26.1.2.json'),
    JSON.stringify({
      version: '26.1.2',
      bank: { harp: pcm(new Float32Array(1200), 24000).toString('base64') },
    }),
  );
  const wav = path('custom.wav');
  const result = await run(['spatial', file, '--end', '4', '--out', wav]);
  assert.deepEqual(result.custom, ['harp']);
  assert.deepEqual(result.synthetic, []);
  assert.ok(
    readFileSync(wav)
      .subarray(44)
      .some((x) => x !== 0),
  );
  const json = path('custom.json');
  await run(['plan', file, '--out', json]);
  for (const v of privateValues) {
    assert.ok(!readFileSync(json, 'utf8').includes(v));
    assert.ok(!JSON.stringify(result).includes(v));
  }
  const cached = await run(['listen', json, '--out', path('cached.wav')]);
  assert.deepEqual(cached.custom, []);
  assert.deepEqual(cached.synthetic, []);
  assert.ok(
    readFileSync(cached.out)
      .subarray(44)
      .every((x) => x === 0),
  );
});
test('offline HTML requires complete target-version textures, escapes embedded content', async (t) => {
  const { file, path, project, save } = fixture(t),
    out = path('3d.html');
  const args = ['preview', file, '--routing', 'instrument', '--support', 'bricks', '--out', out];
  await assert.rejects(run(args), /rsnote assets cache 26\.1\.2/);
  assert.ok(!existsSync(out));
  mkdirSync(path('versions'));
  // Isolated test cache. This is a one-pixel PNG, never shipped in the viewer.
  const png =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const images = Object.fromEntries(
    ['stone', 'bricks', 'redstone_dust_line0', 'smooth_stone', 'repeater', 'dirt'].map((k) => [
      k,
      png,
    ]),
  );
  const cache = (version) =>
    writeFileSync(
      path('versions/26.1.2.json'),
      JSON.stringify({ version, images, textureSchema: 1 }),
    );
  cache('1.21');
  await assert.rejects(run(args), /stone_button/);
  cache('26.1.2');
  await assert.rejects(run(args), /note_block/);
  images.note_block = png;
  cache('26.1.2');
  const privateValues = await attachSample(project);
  save();
  const result = await run(args);
  assert.equal(result.routing, 'instrument');
  assert.equal(result.support, 'bricks');
  const html = readFileSync(out, 'utf8');
  assert.ok(html.includes('"id":"bricks"'));
  for (const v of privateValues) assert.ok(!html.includes(v));
  assert.ok(html.includes(png));
  const license = 'https://polyformproject.org/licenses/noncommercial/1.0.0';
  assert.ok(html.includes(license));
  assert.ok(html.includes('Required Notice: Copyright (c) 2026 SquirrelSong5'));
  assert.doesNotMatch(html.replace(license, ''), /<script>alert|https?:\/\//);
  assert.match(html, /onpointermove/);
  assert.match(html, /onwheel/);
  assert.equal(html.match(/<\/script>/g).length, 1);
  delete project.gameVersion;
  save();
  await assert.rejects(run(['preview', file, '--out', path('old.html')]), /目标游戏版本/);
});
test('score diff tracks absolute ticks independently of identical physical layouts', async (t) => {
  const { file, path, n, project, save } = fixture(t);
  const old = path('old.json');
  await command(['plan', file, '--start', '3', '--end', '4', '--out', old]);
  const revision = project.revision;
  n.t = 4;
  project.revision = uid();
  save();
  const result = await command(['diff', old, file, '--start', '4', '--end', '5']);
  assert.ok(typeof result === 'object' && 'score' in result);
  assert.deepEqual(result.counts, { added: 0, removed: 0, changed: 0 });
  assert.equal(result.before.revision, revision);
  assert.equal(result.after.revision, project.revision);
  assert.equal(result.score.changed[0].noteId, n.id);
  assert.equal(result.score.changed[0].after[0].t, 4);
});
test('WAV has stereo distance cutoff, panning, latency and explicit synthetic fallback', async (t) => {
  const { file, path } = fixture(t);
  const out = path('stereo.wav');
  const a = await run([
    'listen',
    file,
    '--start',
    '3',
    '--end',
    '4',
    '--at',
    '0,2,1',
    '--out',
    out,
  ]);
  assert.deepEqual(a.synthetic, ['harp']);
  assert.equal(a.audible, 1);
  const wav = readFileSync(out);
  assert.equal(wav.readUInt16LE(22), 2);
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.ok(wav.subarray(44, 44 + a.latency * 2400 * 4).every((x) => x === 0));
  let left = 0,
    right = 0;
  for (let j = 44; j < wav.length; j += 4) {
    left += Math.abs(wav.readInt16LE(j));
    right += Math.abs(wav.readInt16LE(j + 2));
  }
  assert.ok(right > left);
  const far = await run([
    'export',
    file,
    '--at',
    '500,2,1',
    '--radius',
    '1',
    '--out',
    path('far.wav'),
  ]);
  assert.equal(far.audible, 0);
  assert.ok(
    readFileSync(far.out)
      .subarray(44)
      .every((x) => x === 0),
  );
});
