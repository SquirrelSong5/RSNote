import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { rehearsal } from './show-fixture.ts';
import { editShow, showEnd } from '../domain/show.ts';
import { sceneFor, sampleShow } from '../domain/show-scene.ts';
import { buildCircuit } from '../domain/circuit.ts';
import { stagePack } from '../domain/stage.ts';
import type { ShowOutput } from '../domain/show-pack.ts';
import { run } from '../cli/stage.ts';
import { run as showCommand } from '../cli/show.ts';

const { q, show } = rehearsal();
const project = {
  ...q,
  show,
  lyrics: [
    [0, '开场 "灯"'],
    [1.5, '落幕'],
  ],
};
const config: ShowOutput = {
  version: 1,
  seat: '移动',
  layers: show.layers.map(({ id }) => ({
    id,
    kind: id === '折线' ? 'skip' : id === '锚点' ? 'display' : id === '转头' ? 'light' : 'dust',
  })),
  lyrics: [3, 4, 5],
  calls: [{ t: 11, run: 'venue:cue/a', stop: 'venue:clear' }],
};
const functions = (files: Record<string, Uint8Array>) =>
  Object.entries(files)
    .filter(([p]) => p.endsWith('.mcfunction'))
    .map(([, d]) => new TextDecoder().decode(d))
    .join('\n');
test('演出输出版本、真实坐标、命名空间、歌词、停止/结束/重播清理', () => {
  for (const game of ['1.20.5', '1.21.4', '1.21.5', '26.1.2']) {
    const p = stagePack(project, game, { show: config });
    const text = functions(p.files);
    assert.equal(p.show.lyrics, 2);
    assert.equal(p.show.lights, 160);
    assert.equal(p.show.displays, 240);
    assert.ok(p.show.particles > 160);
    assert.match(text, /particle minecraft:dust\{color:\[/);
    assert.match(text, /block_display ~21.880000 ~2.880000 ~0.880000 /);
    assert.match(text, /brightness:\{block:15,sky:15\}/);
    assert.equal(text.includes('text:{"text":'), ['1.21.5', '26.1.2'].includes(game));
    assert.match(text, /function venue:cue\/a/);
    assert.match(text, /function venue:clear/);
    const fn = (name: string) =>
      new TextDecoder().decode(
        Object.entries(p.files).find(([k]) => k.endsWith('/' + name + '.mcfunction'))[1],
      );
    for (const f of ['play', 'stop', 'step'])
      assert.ok(fn(f).includes('function ' + p.id + ':clear'));
    assert.ok(
      fn('step').includes('matches ' + p.lastGameTick + '.. run function ' + p.id + ':clear'),
    );
    for (const type of ['block_display', 'marker', 'text_display'])
      assert.ok(fn('clear').includes('kill @e[type=minecraft:' + type + ',tag=' + p.id + ']'));
    assert.ok(p.show.warnings.some((s) => s.includes('折线')));
  }
  assert.doesNotMatch(functions(stagePack(project).files), /summon|venue:|:dust/);
});
test('拒绝不支持的版本、命令、无清理函数、超限、丢层和无效锚点', () => {
  const pack = (opts: unknown, q = project) => stagePack(q, '26.1.2', { show: opts as ShowOutput });
  assert.throws(() => stagePack(project, '1.20.4', { show: config }), /1.20.5/);
  for (const bad of [
    { version: 2 },
    { layers: [] },
    { layers: [...config.layers, ...config.layers] },
    { seat: 'missing' },
    { extra: true },
    { calls: [{ t: 0, run: 'bad:run' }] },
    { calls: [{ t: 1, run: 'bad:go\nsay 1', stop: 'ok:stop' }] },
    { lyrics: [1, 2] },
    { lyrics: [0, 0, Infinity] },
  ])
    assert.throws(() => pack({ ...config, ...bad }));
  assert.throws(() => pack(config, { ...project, lyrics: [[0, 'x\nsay no']] }), /单行/);
  const layer = show.layers[2];
  const single = (data: object) =>
    pack(
      { version: 1 },
      { ...project, show: { ...show, locked: [], layers: [{ ...layer, ...data }] } },
    );
  assert.throws(() => single({ points: Array(257).fill([0, 0, 0]) }), /256/);
  assert.throws(() => single({ radius: 0.5 }), /半径/);
  assert.throws(() => single({ life: [0, 60001] }), /60000/);
  assert.throws(() => single({ actor: undefined, note: { id: 'ab', t: 10 } }), /锚点/);
});
test('提案按顺序操作图层，移动保留隐式插值和锚点，锁定和失败操作不污染源', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-show-ops-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const src = join(dir, 'song.rsn'),
    file = join(dir, 'patch.json'),
    proposal = join(dir, 'p.json'),
    next = join(dir, 'new.rsn');
  const ops = [
    { op: 'move', id: '线路', copy: '路径二', by: 10 },
    { op: 'trim', id: '路径二', life: [12, 88] },
    { op: 'key', id: '路径二', key: { t: 20, move: [1, 2, 3] } },
    { op: 'key', id: '路径二', key: { t: 30, scale: 2 } },
    { op: 'unkey', id: '路径二', t: 30 },
    { op: 'hide', id: '随行', hidden: true },
    { op: 'move', id: '锚点', by: 16, copy: '副锚' },
    { op: 'key', id: '折线', key: { ...show.layers[0].keys[0], move: [2, 0, 0] } },
    { op: 'move', id: '折线', by: 10, copy: '副线' },
  ];
  writeFileSync(src, JSON.stringify({ format: 'RSNote-prototype-1', project }));
  writeFileSync(file, JSON.stringify({ version: 1, ops }));
  await showCommand(['propose', src, '--revision', q.revision, '--patch', file, '--out', proposal]);
  await showCommand(['apply', src, '--proposal', proposal, '--out', next]);
  const result = JSON.parse(readFileSync(next, 'utf8')).project.show;
  assert.deepEqual(result, editShow(show, { version: 1, ops }));
  assert.equal(result.layers[6].route[0].t, 10);
  assert.deepEqual(result.layers[6].keys, [ops[2].key]);
  assert.deepEqual(result.layers[7].note, show.layers[4].note);
  assert.equal(showEnd(result), 48);
  const plan = buildCircuit(q, { layout: 'straight' });
  const dots = (t: number) => sampleShow(sceneFor(plan, result), result.views[0], t).dots;
  assert.ok(!dots(30).some((d) => d.id === '随行'));
  // Compare the same beat phase, since the pulse remains on the original music clock.
  assert.deepEqual(
    dots(25)
      .filter((d) => d.id === '副线')
      .map((d) => d.pos),
    dots(15)
      .filter((d) => d.id === '折线')
      .map((d) => d.pos),
  );
  assert.throws(() => editShow(show, { version: 2, ops }), /版本/);
  assert.throws(
    () => editShow(show, { version: 1, ops: [...ops, { id: '锚点', op: 'move', by: 2 }] }),
    /锁定/,
  );
  assert.equal(show.layers.length, 6);
  assert.equal(show.layers[2].hidden, undefined);
});
test('CLI 明示允许外部引用，实际 ZIP 与诊断一致，不覆盖已有文件', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-pack-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const src = join(dir, 'song.rsn'),
    file = join(dir, 'config.json'),
    zip = join(dir, 'show.zip');
  writeFileSync(src, JSON.stringify({ format: 'RSNote-prototype-1', project }));
  writeFileSync(file, JSON.stringify(config));
  const args = ['export', src, '--show', file, '--out', zip];
  await assert.rejects(run(args), /allow-functions/);
  args.push('--allow-functions');
  const report = await run(args);
  assert.ok(typeof report === 'object' && 'show' in report && report.show.lights === 160);
  assert.match(functions(unzipSync(readFileSync(zip))), /function venue:cue\/a/);
  await assert.rejects(run(args), /EEXIST/);
  if (process.env.RSNOTE_SHOW_SHOTS) {
    const root = process.env.RSNOTE_SHOW_SHOTS;
    copyFileSync(zip, join(root, 'show.zip'));
    copyFileSync(src, join(root, 'song.rsn'));
    copyFileSync(file, join(root, 'config.json'));
    writeFileSync(
      join(root, 'report.json'),
      JSON.stringify({ ...report, out: join(root, 'show.zip') }, null, 2),
    );
  }
});
