import { readLayoutRule } from './layout-rule.ts';
import { readSpatialLayout } from './spatial-layout.ts';
import { checkCues } from './cues.ts';
import { supportBlocks } from './circuit-check.ts';
import { readStage } from './stage.ts';
import { readShow } from './show.ts';
import { validateSamples } from './samples.ts';
import { validArticulation } from './recording-layers.ts';
import { soundSchemes, soundRoutes } from './sound-scheme.ts';
import { voices } from './catalog.js';
import { midi, validTail, clamp, spanOf } from './score.js';
export const validId = (v) => typeof v === 'string' && /^[a-f0-9-]{1,64}$/i.test(v);
const int = (n, min = 0, max = 360000) => Number.isInteger(n) && n >= min && n <= max;
const label = (s) => typeof s === 'string' && s.length <= 1024;
const check = (ok, what) => {
  if (!ok) throw Error('工程数据无效 · ' + what);
};
export function validate(data) {
  check(
    data?.format === 'RSNote-prototype-1' && [undefined, 1].includes(data.schema),
    '格式或版本',
  );
  const q = data.project;
  check(
    q?.gameVersion === undefined ||
      (typeof q.gameVersion === 'string' &&
        /^(1\.(1[4-9]|2[01])|2[6-9]\.\d{1,2})(\.\d{1,2})?$/.test(q.gameVersion)),
    '游戏版本',
  );
  check(validId(q?.id) && validId(q.revision) && label(q.name), '标识或名称');
  check(
    int(q.meter, 2, 8) &&
      Number.isFinite(q.bpm) &&
      q.bpm >= 20 &&
      q.bpm <= 350 &&
      int(q.origin) &&
      int(q.shift, -360000),
    '节拍',
  );
  check(
    Array.isArray(q.marks) &&
      q.marks.length <= 10000 &&
      q.marks.every((m) => int(m.t) && label(m.name)),
    '标记',
  );
  check(
    Array.isArray(q.lyrics) &&
      q.lyrics.length <= 50000 &&
      q.lyrics.every(
        (l) =>
          Array.isArray(l) && Number.isFinite(l[0]) && l[0] >= 0 && l[0] <= 360000 && label(l[1]),
      ),
    '歌词',
  );
  check(
    !q.ref ||
      (label(q.ref.name) &&
        (q.ref.sample === true ||
          (typeof q.ref.data === 'string' &&
            q.ref.data.length <= 110000000 &&
            /^[A-Za-z0-9+/=]+$/.test(q.ref.data)))),
    '原曲',
  );
  check(Array.isArray(q.tracks) && int(q.tracks.length, 1, 256), '轨数');
  const ids = new Set();
  function unique(id) {
    check(validId(id) && !ids.has(id), '重复或非法编号');
    ids.add(id);
  }
  if(q.buildRange!==undefined) check(['vanilla','extended','heads'].includes(q.buildRange),'音域方案');
  if (q.buildSoundMode !== undefined)
    check(['legacy', 'recordings', 'hybrid'].includes(q.buildSoundMode), '实录分配方案');
  if (q.buildSoundScheme !== undefined)
    check(soundSchemes.includes(q.buildSoundScheme), '播放方案');
  if (q.buildRelease !== undefined) check(['natural', 'exact'].includes(q.buildRelease), '收音方式');
  if (q.buildRule !== undefined) readLayoutRule(q.buildRule);
  if (q.buildSpatial !== undefined) readSpatialLayout(q.buildSpatial);
  if (q.buildRouting !== undefined)
    check(['track', 'compact', 'instrument', 'group'].includes(q.buildRouting), '布线方式');
  if (q.buildSupport !== undefined) check(supportBlocks.includes(q.buildSupport), '布线支撑方块');
  if (q.buildLayout !== undefined) check(['straight', 'snake'].includes(q.buildLayout), '布线布局');
  if (q.buildWidth !== undefined) check(int(q.buildWidth, 1, 360000), '布线宽度');
  checkCues(q.cues);
  if (q.stage !== undefined) readStage(q.stage);
  if (q.show !== undefined) readShow(q.show);
  validateSamples(
    q.samples,
    voices.map((v) => v.id),
  );
  let count = 0,
    hits = 0;
  for (const tr of q.tracks) {
    check(
      label(tr.name) &&
        (tr.group === undefined ||
          (typeof tr.group === 'string' && tr.group.trim().length > 0 && tr.group.length <= 40)) &&
        int(tr.i, 0, 19) &&
        (tr.soundRoute === undefined || soundRoutes.includes(tr.soundRoute)) &&
        Array.isArray(tr.clips) &&
        tr.clips.length <= 30000 &&
        [tr.solo, tr.mute, tr.aux, tr.dynamics].every((x) => x === undefined || typeof x === 'boolean'),
      '音轨',
    );
    let end = 0;
    for (const c of [...tr.clips].sort((a, b) => a.a - b.a)) {
      unique(c.id);
      check(
        int(c.a, end) &&
          int(c.b, c.a + 1) &&
          Array.isArray(c.ns) &&
          (c.originalEnd == null || int(c.originalEnd, c.a + 1, c.b)),
        '片段或重叠',
      );
      end = c.b;
      for (const n of c.ns) {
        unique(n.id);
        check(
          int(n.i, 0, 19) &&
            Number.isInteger(n.k) && int(midi(n.k,n.i),0,127) &&
            int(n.t, -360000) &&
            Number.isFinite(n.a) &&
            n.a >= 0 &&
            n.a <= 1 &&
            validTail(n.tail) &&
            (n.soundRoute === undefined || soundRoutes.includes(n.soundRoute)) &&
            (n.articulation === undefined || validArticulation(n.articulation)),
          '音符',
        );
        hits += spanOf(n);
        check(++count <= 60000 && hits <= 500000, '音符数量或延音总长');
      }
    }
  }
  const v = data.view ?? {},
    view = {};
  for (const [k, min, max] of [
    ['z', v.z > 0 ? 0.000001 : 0.025, 64],
    ['cursor', 0, 360000],
    ['scroll', 0, 23040000],
  ])
    if (Number.isFinite(v[k])) view[k] = clamp(v[k], min, max);
  for (const k of ['range', 'loop'])
    if (Array.isArray(v[k]) && v[k].length === 2 && int(v[k][0]) && int(v[k][1], v[k][0] + 1))
      view[k] = v[k];
  for (const k of ['writing', 'beat', 'pro']) if (typeof v[k] === 'boolean') view[k] = v[k];
  for (const k of ['focus', 'guide']) if (int(v[k], 0, q.tracks.length - 1)) view[k] = v[k];
  return { project: q, view, format: data.format, schema: 1 };
}
