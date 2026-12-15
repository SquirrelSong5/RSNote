import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { rehearsal } from './show-fixture.ts';
import { validate } from '../domain/validate.js';
import { buildCircuit, writeLitematic } from '../domain/circuit.ts';
import { buildSettings } from '../domain/build-settings.ts';
import { run as showCommand } from '../cli/show.ts';
import { loadPlan } from '../cli/build-plan.ts';
import { exampleLayout } from '../domain/layout-rule.ts';
import { stagePack } from '../domain/stage.ts';
import { readShow, editShow, emptyShow, type XYZ } from '../domain/show.ts';
import { renderShow, project } from '../domain/show-render.ts';
import { sceneFor, sampleShow } from '../domain/show-scene.ts';

const { q, show, patch, adjust } = rehearsal();
const plan = buildCircuit(q, { layout: 'straight' });
const scene = sceneFor(plan, show);
const format = 'RSNote-prototype-1';
test('自定义布局旋转后，演出和 build plan 共用方块，按音符来源和触发刻重新定位', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-show-layout-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const positions = new Set<string>();
  for (const facing of ['east', 'south', 'west', 'north'] as const) {
    const buildRule = { ...exampleLayout(), facing };
    const file = join(dir, facing + '.rsn');
    const project = { ...q, buildWidth: 16, show, buildRule };
    writeFileSync(file, JSON.stringify({ format, project }));
    const { plan } = loadPlan(file, { start: 0, end: Infinity, mode: 'full' });
    const info = await showCommand(['inspect', file, '--blocks']);
    assert.ok(typeof info === 'object' && 'blocks' in info);
    assert.deepEqual(info.blocks, plan.blocks);
    assert.deepEqual(info.rule, buildRule);
    assert.equal(info.settings.layout, 'custom');
    assert.equal(info.settings.width, buildRule.width);
    const anchor = show.layers.find((l) => l.note).note;
    const block = plan.blocks.find((b) => b.noteId === anchor.id && b.t * 2 === anchor.t);
    const result = await showCommand([
      'frame',
      file,
      '--tick',
      '12',
      '--points',
      '--out',
      join(dir, facing + '.png'),
    ]);
    assert.ok(typeof result === 'object' && 'points' in result);
    const pos = result.points.find((p) => p.id === '锚点').pos;
    assert.deepEqual(pos, [block.x, block.y + 1, block.z]);
    positions.add(pos.join(','));
  }
  assert.equal(positions.size, 4);
});
test('演出与编辑器共用保存的布线和完整触发，长线路不额外截断', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-show-route-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = rehearsal();
  const project = {
    ...source.q,
    buildLayout: 'snake' as const,
    buildRouting: 'instrument' as const,
    buildSupport: 'polished_andesite',
    buildWidth: 128,
    show: source.show,
  };
  const clip = project.tracks[0].clips[0];
  clip.b = 44010;
  clip.ns.at(-1).t = 44000;
  clip.ns[0].tail = { kind: 'repeat', ticks: 5, step: 1 };
  const raw = JSON.stringify({ format, project });
  const file = join(dir, 'long.rsn');
  writeFileSync(file, raw);
  const editor = buildCircuit(project, { ...buildSettings(project), mode: 'full' });
  const inspected = await showCommand(['inspect', file, '--blocks']);
  assert.ok(typeof inspected === 'object' && 'blocks' in inspected);
  assert.deepEqual(inspected.blocks, editor.blocks);
  assert.ok(editor.blocks.length > 40000);
  assert.equal(inspected.notes.length, 13);
  assert.deepEqual(
    inspected.notes.filter((n) => n.id === clip.ns[0].id).map((n) => n.t),
    [0, 2, 4, 6, 8],
  );
  assert.ok(inspected.notes.some((n) => n.t === 88000));
  assert.deepEqual(inspected.missing, []);
  const frame = await showCommand(['frame', file, '--tick', '12', '--out', join(dir, 'long.png')]);
  assert.ok(typeof frame === 'object' && 'active' in frame && frame.active > 0);
  assert.equal(readFileSync(file, 'utf8'), raw);
});
test('旧工程、舞台数据和结构不变，演出仅接受声明式字段和局部未锁改动', (t) => {
  t.mock.method(Date, 'now', () => 1700000000000);
  const old = validate({ format, project: q });
  assert.equal(old.project.show, undefined);
  const next = validate({ format, project: { ...q, show } }).project;
  assert.deepEqual(next.stage, q.stage);
  assert.equal(stagePack(next).events, 1);
  assert.deepEqual(buildCircuit(next, { layout: 'straight' }), plan);
  assert.deepEqual(
    writeLitematic(buildCircuit(next, { layout: 'straight' })),
    writeLitematic(plan),
  );
  assert.throws(() => editShow(show, { version: 1, remove: ['锚点'] }), /锁定/);
  assert.throws(() => editShow(show, { version: 1, layers: [show.layers[4]] }), /锁定/);
  assert.throws(() => editShow(show, { version: 1, locked: [] }), /未知/);
  assert.deepEqual(editShow(show, adjust).layers, show.layers);
  for (const changes of [
    { version: 2 },
    { execute: 'arbitrary()' },
    { layers: [{ ...show.layers[0], actor: true, route: [] }] },
    { layers: [{ ...show.layers[0], radius: Infinity }] },
    { layers: [{ ...show.layers[0], emit: { period: 1, ttl: 200 } }] },
    {
      views: [
        {
          ...show.views[0],
          look: [
            { t: 8, v: [0, 0, 0] },
            { t: 2, v: [0, 0, 0] },
          ],
        },
      ],
    },
  ])
    assert.throws(() => validate({ format, project: { ...q, show: { ...show, ...changes } } }));
  assert.throws(() => readShow({ ...show, locked: ['不存在'] }));
  assert.deepEqual(editShow(emptyShow(), patch), show);
});
test('布局切换按真实来源重定位，缺失和多匹配不绑定', () => {
  const other = buildCircuit(q, { layout: 'snake', width: 12 });
  const layer = show.layers[4];
  const frame = (p: typeof plan) =>
    sampleShow(sceneFor(p, show), show.views[0], 7).dots.find((p) => p.id === layer.id);
  const block = other.blocks.find((b) => b.noteId === layer.note.id);
  assert.notDeepEqual(frame(plan).pos, frame(other).pos);
  assert.deepEqual(frame(other).pos, [block.x, block.y + 1, block.z]);
  other.blocks.push({ ...block, x: 99 });
  assert.deepEqual(sceneFor(other, show).conflicts, ['锚点']);
  assert.equal(frame(other), undefined);
  other.blocks = other.blocks.filter((b) => b.noteId !== layer.note.id);
  assert.deepEqual(sceneFor(other, show).missing, ['锚点']);
  assert.equal(frame(other), undefined);
});
test('运动与视线独立，出生世界坐标保留，整组跟随，跳播与重放一致', () => {
  const at = (t: number) => sampleShow(scene, show.views[2], t);
  const group = (t: number, id: string) => at(t).dots.filter((p) => p.id === id);
  assert.deepEqual(at(24).camera.at, at(32).camera.at);
  assert.deepEqual(at(48).camera.at, at(64).camera.at);
  assert.notDeepEqual(at(48).camera.forward, at(64).camera.forward);
  assert.deepEqual(group(48, '随行')[0].pos, group(64, '随行')[0].pos);
  assert.notDeepEqual(group(48, '转头')[0].pos, group(64, '转头')[0].pos);
  const xy = (t: number) => project(at(t).camera, group(t, '转头')[1].pos);
  assert.ok(Math.abs(xy(48)[0] - xy(64)[0]) < 1e-6);
  assert.notEqual(xy(64)[0], xy(79)[0]);
  assert.deepEqual(group(0, '余迹')[0], group(12, '余迹')[0]);
  assert.equal(group(14, '余迹')[0].birth, 2);
  assert.notDeepEqual(group(0, '线路')[0].pos, group(12, '线路')[0].pos);
  assert.notDeepEqual(group(0, '折线')[0].pos, group(9, '折线')[0].pos);
  assert.deepEqual(group(9, '折线')[0].pos, group(19, '折线')[0].pos);
  assert.equal(group(40, '折线').length, 100);
  const hash = (t: number) =>
    createHash('sha256')
      .update(renderShow(scene, '移动', t).rgba)
      .digest('hex');
  const seq = Array.from({ length: 80 }, (_, i) => hash(i));
  for (let i = 0; i < 80; i++) {
    const t = (i * 37 + 19) % 80;
    assert.equal(hash(t), seq[t]);
  }
  assert.equal(hash(43), hash(43));
});
test('屏幕出框、前后深度、三重重叠按像素并集，画外点不计入屏幕', () => {
  const v = show.views[0],
    points: XYZ[] = [
      [16, 3, 1],
      [16, 3, 1],
      [16, 3, 1],
      [16, 3, -3],
      [99, 99, 1],
    ];
  const data = readShow({
    ...emptyShow(),
    views: [v],
    screen: { ...show.screen, at: [16, 3, 0], width: 4, height: 3 },
    layers: [{ id: 'x', at: [0, 0, 0], points, radius: 0.28, color: '#ffffff', life: [0, 10] }],
  });
  const frame = () => renderShow(sceneFor({ ...plan, blocks: [] }, data), v.id, 1).stats;
  const m = frame();
  assert.ok(m.screen.behindDotPx > 0 && m.screen.frontDotPx > 0);
  assert.equal(m.overlapPx, m.screen.frontDotPx);
  assert.equal(m.visible, 1);
  assert.equal(m.noPixel, 1);
  data.screen.at[0] = 25;
  assert.ok(frame().screen.clipFraction > 0 && frame().screen.clipFraction < 1);
});
test('CLI 真入口检查、提案、两席反例、三席全段复核、取帧、另存和拒绝过期', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-show-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const save = (name: string, data: unknown) =>
    writeFileSync(join(dir, name), JSON.stringify(data));
  const text = (name: string) => readFileSync(join(dir, name), 'utf8');
  const cli = (args: string[], fail = false) => {
    const result = spawnSync(
      process.execPath,
      [resolve('cli/main.js'), 'show', ...args, '--json'],
      {
        cwd: dir,
        encoding: 'utf8',
        windowsHide: true,
        env: { ...process.env, RSNOTE_PROFILE: dir },
      },
    );
    assert.equal(result.status, fail ? 1 : 0, result.stderr || result.stdout);
    return JSON.parse(fail ? result.stderr : result.stdout);
  };
  save('in.rsn', { format, project: q });
  save('layers.json', patch);
  save('move.json', adjust);
  const original = text('in.rsn');
  const info = cli(['inspect', 'in.rsn', '--blocks']);
  assert.equal(info.blocks.length, plan.blocks.length);
  assert.equal(info.notes[5].id, show.layers[4].note.id);
  const create = ['propose', 'in.rsn', '--patch', 'layers.json', '--revision', q.revision];
  assert.equal(cli([...create, '--dry-run']).out, null);
  cli([...create, '--out', 'take.json']);
  const review = ['review', 'in.rsn', '--proposal', 'take.json', '--start', '0', '--end', '80'];
  const before = cli(review);
  assert.equal(before.summary[0].blockedFrames, 0);
  assert.equal(before.summary[1].blockedFrames, 80);
  assert.ok(
    before.rows.every((r) => r.screen.visibleFraction >= 0 && r.screen.visibleFraction <= 1),
  );
  const frame = [
    'frame',
    'in.rsn',
    '--tick',
    '12',
    '--seat',
    '移动',
    '--points',
    '--proposal',
    'take.json',
    '--out',
    'view.png',
  ];
  const preview = cli(frame);
  assert.deepEqual(preview.points, renderShow(scene, '移动', 12, true).points);
  assert.equal(readFileSync(join(dir, 'view.png')).readUInt32BE(16), 480);
  cli(frame, true);
  const apply = ['apply', 'in.rsn', '--proposal', 'take.json'];
  assert.equal(cli([...apply, '--dry-run']).out, null);
  cli([...apply, '--out', 'in.rsn'], true);
  const next = cli([...apply, '--out', 'out.rsn']);
  assert.notEqual(next.revision, q.revision);
  assert.equal(next.digest, cli(['inspect', 'out.rsn']).digest);
  assert.deepEqual(JSON.parse(text('out.rsn')).project.stage, q.stage);
  cli([
    'propose',
    'out.rsn',
    '--patch',
    'move.json',
    '--revision',
    next.revision,
    '--out',
    'fix.json',
  ]);
  const after = cli(['review', 'out.rsn', '--proposal', 'fix.json', '--start', '0', '--end', '80']);
  assert.equal(after.rows.length, 240);
  assert.ok(after.rows.every((r) => r.screen.visibleFraction === 1 && r.screen.clipFraction === 0));
  assert.equal(text('in.rsn'), original);
  assert.match(
    cli(['apply', 'out.rsn', '--proposal', 'take.json', '--dry-run'], true).error,
    /版本/,
  );
  save('stale.rsn', { format, project: { ...q, name: '改动' } });
  assert.match(
    cli(['apply', 'stale.rsn', '--proposal', 'take.json', '--dry-run'], true).error,
    /版本/,
  );
  cli([...create, '--revision', q.revision, '--dry-run'], true);
  cli(['review', 'in.rsn', '--start', '0', '--end', '601'], true);
});
