import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { blank, uid } from '../domain/score.js';
import { createWork, editable, readWork, type Score } from '../domain/community.ts';
import { validate } from '../domain/validate.js';
import { serialize } from '../native/storage.js';
import { state } from '../ui/session.js';

const settings = {
  buildRouting: 'group',
  buildSupport: 'polished_andesite',
  buildLayout: 'straight',
  buildWidth: 37,
} as const satisfies Partial<Score>;
const share = { title: '分组布线', author: '甲', license: 'CC0 1.0' };
const documentOf = (fields = {}) => ({
  format: 'RSNote-prototype-1',
  project: { ...blank(), revision: uid(), ...fields },
});

test('旧工程和单独设置的布线字段往返后不补写默认值', () => {
  for (const fields of [
    {},
    { buildWidth: 1 },
    { buildWidth: 360000 },
    ...['track', 'compact', 'instrument', 'group'].map((buildRouting) => ({ buildRouting })),
    ...['straight', 'snake'].map((buildLayout) => ({ buildLayout })),
    ...['stone', 'smooth_stone', 'cobblestone', 'stone_bricks', 'bricks', 'polished_andesite'].map(
      (buildSupport) => ({ buildSupport }),
    ),
    settings,
  ]) {
    const doc = documentOf(fields);
    const saved = validate(JSON.parse(serialize(doc)));
    assert.deepEqual(saved.project, doc.project);
    const work = createWork(saved.project, share);
    const downloaded = readWork(JSON.parse(JSON.stringify(work)));
    const project = validate(editable(downloaded)).project;
    for (const key of Object.keys(settings)) {
      assert.equal(Object.hasOwn(project, key), Object.hasOwn(fields, key));
      assert.equal(project[key], fields[key]);
    }
  }
});

test('工程和社区作品拒绝非法布线设置', () => {
  const work = createWork(documentOf(settings).project, share);
  for (const [key, values] of Object.entries({
    buildRouting: ['other', ['track']],
    buildSupport: ['minecraft:stone', 'sand', { id: 'stone' }],
    buildLayout: ['spiral', true],
    buildWidth: [0, 360001, 1.5, '48'],
  })) {
    for (const value of [null, '', ...values]) {
      const project = { ...work.project, [key]: value };
      assert.throws(() => serialize({ format: 'RSNote-prototype-1', project }), /布线/);
      assert.throws(() => readWork({ ...work, project }), /布线/);
    }
  }
});

test('布线设置可撤销至未设置、重做，校验失败时整组还原', async (t) => {
  // Keep the real history and session, without browser rendering, sound or autosave.
  const hooks = registerHooks({
    load(url, context, next) {
      if (!/\/ui\/(projects|workspace|dom|audio)\.js$/.test(url)) return next(url, context);
      return {
        format: 'module',
        shortCircuit: true,
        source: `export const tip=()=>{}, render=tip, revealTrack=tip, autosave=tip,
          loadBank=tip, pause=tip, audioRef=null, hush=tip, refreshAudio=tip, decodeRef=tip;`,
      };
    },
  });
  t.after(() => hooks.deregister());
  const { update, undo } = await import('../ui/history.js');
  state.p = documentOf().project;
  update('调整布线', () => Object.assign(state.p, settings));
  update('无效设置', () => Object.assign(state.p, { buildRouting: 'track', buildSupport: 'sand' }));
  for (const [key, value] of Object.entries(settings)) assert.equal(state.p[key], value);
  await undo();
  for (const key of Object.keys(settings)) assert.equal(state.p[key], undefined);
  await undo(true);
  for (const [key, value] of Object.entries(settings)) assert.equal(state.p[key], value);
});
