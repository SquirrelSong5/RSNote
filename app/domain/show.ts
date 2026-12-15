import { checkVideo, videoEnd, type ScreenCrop, type ScreenVideo } from './show-video.ts';

// Absolute game ticks, block centres, +Y up. This module accepts data only.
export type XYZ = [number, number, number];
export type PathKey = { t: number; v: XYZ; hold?: boolean };
export type Seat = {
  id: string;
  position: PathKey[];
  look: PathKey[];
  offset?: PathKey[];
  fov: number;
};
export type Screen = {
  id: string;
  at: XYZ;
  width: number;
  height: number;
  color: string;
  rotate?: XYZ;
  crop?: ScreenCrop;
  video?: ScreenVideo;
};
export type CloudKey = {
  t: number;
  points?: XYZ[];
  move?: XYZ;
  spin?: XYZ;
  scale?: number;
  radius?: number;
  color?: string;
  scatter?: XYZ;
};
export type Cloud = {
  id: string;
  at: XYZ;
  life: [number, number];
  points: XYZ[];
  radius: number;
  color: string;
  keys?: CloudKey[];
  hidden?: boolean;
  interpolateFrom?: number;
  seed?: number;
  actor?: boolean;
  turn?: boolean;
  note?: { id: string; t: number };
  route?: PathKey[];
  emit?: { period: number; ttl: number };
  pulse?: { decay: number; track?: number; move?: XYZ; scale?: number; scatter?: XYZ };
};
export type Show = {
  version: 1;
  views: Seat[];
  layers: Cloud[];
  screen?: Screen;
  locked: string[];
};
export type ShowPatch = {
  version: 1;
  views?: Seat[];
  layers?: Cloud[];
  screen?: Screen;
  remove?: string[];
  lock?: string[];
  ops?: LayerOp[];
};
export const emptyShow = (): Show => ({ version: 1, views: [], layers: [], locked: [] });
function check(ok: unknown, what: string) {
  if (!ok) throw Error('演出数据无效 · ' + what);
}
function fields(obj: object, keys: string) {
  check(
    obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      Object.keys(obj).every((k) => keys.split(' ').includes(k)),
    '未知字段',
  );
}
function number(x: number, min: number, max: number) {
  check(Number.isFinite(x) && x >= min && x <= max, '数值范围');
}
function tick(x: number, min = 0, max = 720000) {
  number(x, min, max);
  check(Number.isInteger(x), '整数刻');
}
function vector(v: XYZ) {
  check(Array.isArray(v) && v.length === 3, '坐标');
  for (const n of v) number(n, -1000000, 1000000);
}
function color(s: string) {
  check(typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s), '颜色');
}
function list(a: unknown, limit: number) {
  check(Array.isArray(a) && a.length <= limit, '列表大小');
}
function path(keys: PathKey[], look = false) {
  list(keys, 4096);
  check(keys.length, '空路径');
  let t = -1;
  for (const k of keys) {
    fields(k, 't v hold');
    tick(k.t, t + 1);
    t = k.t;
    vector(k.v);
    if (look) {
      number(k.v[1], -85, 85);
      check(k.v[2] === 0, '视角滚转');
    }
    if (k.hold !== undefined) check(typeof k.hold === 'boolean', '保持');
  }
}
function ids(names: string[]) {
  list(names, 160);
  check(
    names.every((x) => typeof x === 'string' && /^[\p{L}\d_-]{1,48}$/u.test(x)) &&
      new Set(names).size === names.length,
    '标识或重复项',
  );
}
function items(s: ShowPatch) {
  return [...(s.views ?? []), ...(s.layers ?? []), ...(s.screen ? [s.screen] : [])];
}
function screenFields(screen: Screen) {
  fields(screen, 'id at width height color rotate crop video');
}
export function readShow(data: unknown): Show {
  const s = data as Show;
  fields(s, 'version views layers screen locked');
  check(s.version === 1, '不支持的演出版本');
  list(s.views, 8);
  list(s.layers, 128);
  for (const v of s.views) {
    fields(v, 'id position look offset fov');
    path(v.position);
    path(v.look, true);
    if (v.offset !== undefined) path(v.offset);
    number(v.fov, 15, 120);
  }
  if (s.screen !== undefined) {
    const p = s.screen;
    screenFields(p);
    vector(p.at);
    color(p.color);
    number(p.width, 0.01, 10000);
    number(p.height, 0.01, 10000);
    if (p.rotate !== undefined) {
      vector(p.rotate);
      for (const angle of p.rotate) number(angle, -360, 360);
    }
    if (p.crop !== undefined) {
      check(Array.isArray(p.crop) && p.crop.length === 4 && p.video, '视频裁切');
      const [left, top, width, height] = p.crop;
      number(left, 0, 1);
      number(top, 0, 1);
      number(width, Number.EPSILON, 1);
      number(height, Number.EPSILON, 1);
      check(left + width <= 1 + Number.EPSILON && top + height <= 1 + Number.EPSILON, '视频裁切超出画面');
    }
    if (p.video !== undefined) checkVideo(p.video);
  }
  let activePoints = 0,
    stored = 0;
  for (const l of s.layers) {
    fields(
      l,
      'id at life points radius color keys seed actor turn note route emit pulse hidden interpolateFrom',
    );
    if (l.hidden !== undefined) check(typeof l.hidden === 'boolean', '图层可见性');
    if (l.interpolateFrom !== undefined) tick(l.interpolateFrom, -720000);
    vector(l.at);
    number(l.radius, 0.001, 8);
    color(l.color);
    list(l.life, 2);
    tick(l.life[0]);
    tick(l.life[1], l.life[0] + 1);
    if (l.seed !== undefined) tick(l.seed, 0, 0xffffffff);
    check([l.actor, l.note, l.route].filter((x) => x !== undefined).length <= 1, '参考系冲突');
    if (l.actor !== undefined) check(l.actor === true, '人物参考系');
    if (l.turn !== undefined) check(l.actor && typeof l.turn === 'boolean', '转头');
    if (l.note !== undefined) {
      fields(l.note, 'id t');
      tick(l.note.t);
      check(typeof l.note.id === 'string' && /^[a-f0-9-]{1,64}$/i.test(l.note.id), '音符锚点');
    }
    if (l.route !== undefined) path(l.route);
    let copies = 1;
    if (l.emit !== undefined) {
      fields(l.emit, 'period ttl');
      tick(l.emit.period, 1);
      tick(l.emit.ttl, 1, 200);
      copies = Math.ceil(l.emit.ttl / l.emit.period);
    }
    let peak = 0;
    function points(a: XYZ[]) {
      list(a, 4096);
      stored += a.length;
      peak = Math.max(peak, a.length);
      for (const v of a) vector(v);
    }
    points(l.points);
    if (l.keys !== undefined) {
      list(l.keys, 4096);
      let t = -1;
      for (const k of l.keys) {
        fields(k, 't points move spin scatter scale radius color');
        tick(k.t, t + 1);
        t = k.t;
        if (k.points !== undefined) points(k.points);
        if (k.move !== undefined) vector(k.move);
        if (k.spin !== undefined) vector(k.spin);
        if (k.scatter !== undefined) vector(k.scatter);
        if (k.scale !== undefined) number(k.scale, -100, 100);
        if (k.radius !== undefined) number(k.radius, 0.001, 8);
        if (k.color !== undefined) color(k.color);
      }
    }
    if (l.pulse !== undefined) {
      const p = l.pulse;
      fields(p, 'decay track move scale scatter');
      tick(p.decay, 1, 200);
      if (p.track !== undefined) tick(p.track, 1, 256);
      if (p.move !== undefined) vector(p.move);
      if (p.scatter !== undefined) vector(p.scatter);
      if (p.scale !== undefined) number(p.scale, -100, 100);
    }
    activePoints += copies * Math.max(peak, 1);
    check(stored <= 100000 && activePoints <= 8192, '点集过大');
  }
  const names = items(s).map((o) => o.id);
  ids(names);
  ids(s.locked);
  check(
    s.locked.every((x) => names.includes(x)),
    '锁定对象缺失',
  );
  check(JSON.stringify(s).length <= 4000000, '演出过大');
  return s;
}
export type LayerOp = { id: string } & (
  | { op: 'move'; by: number; copy?: string }
  | { op: 'trim'; life: [number, number] }
  | { op: 'key'; key: CloudKey }
  | { op: 'unkey'; t: number }
  | { op: 'hide'; hidden: boolean }
);
function applyLayerOp(source: Show, op: LayerOp): Show {
  const l = source.layers.find((a) => a.id === op?.id);
  if (!l) throw Error('特效图层不存在');
  const next = { ...l };
  switch (op.op) {
    case 'move': {
      fields(op, 'op id by copy');
      tick(op.by, -720000);
      if (op.copy !== undefined) {
        ids([op.copy]);
        check(!items(source).some((i) => i.id === op.copy), '副本标识已存在');
        next.id = op.copy;
      }
      const shift = <T extends { t: number }>(key: T) => ({ ...key, t: key.t + op.by });
      next.life = [l.life[0] + op.by, l.life[1] + op.by];
      if (l.route) next.route = l.route.map(shift);
      if (l.keys?.length) {
        next.keys = l.keys.map(shift);
        next.interpolateFrom = (l.interpolateFrom ?? 0) + op.by;
      }
      check(
        ![...(next.keys ?? []), ...(next.route ?? [])].some((k) => k.t < 0 || k.t > 720000),
        '移动后关键帧或路径超出 0–720000 刻',
      );
      break;
    }
    case 'trim':
      fields(op, 'op id life');
      next.life = op.life;
      break;
    case 'hide':
      fields(op, 'op id hidden');
      check(typeof op.hidden === 'boolean', '图层可见性');
      next.hidden = op.hidden;
      break;
    case 'key':
      fields(op, 'op id key');
      tick(op.key?.t);
      next.keys = [...(l.keys ?? []).filter((k) => k.t !== op.key.t), op.key].sort(
        (a, b) => a.t - b.t,
      );
      break;
    case 'unkey':
      fields(op, 'op id t');
      check(
        l.keys?.some((k) => k.t === op.t),
        '关键帧不存在',
      );
      next.keys = l.keys.filter((k) => k.t !== op.t);
      break;
    default:
      throw Error('未知图层操作');
  }
  return editShow(source, { version: 1, layers: [next] });
}
export function showEnd(show?: Show) {
  return (show?.layers ?? []).reduce((end, l) => {
    if (l.hidden) return end;
    const [a, b] = l.life;
    const finish = l.emit
      ? a + Math.floor((b - a - 1) / l.emit.period) * l.emit.period + l.emit.ttl
      : b;
    return Math.max(end, Math.ceil(finish / 2));
  }, 0);
}
export function showPreviewEnd(show?: Show) {
  const video = show?.screen?.video;
  return Math.max(showEnd(show), video ? Math.ceil(videoEnd(video) / 2) : 0);
}
// AI proposals cannot overwrite a human lock, replace the entire scene or supply executable code.
export function editShow(source: Show, data: unknown): Show {
  const patch = data as ShowPatch;
  fields(patch, 'version views layers screen remove lock ops');
  check(patch.version === 1, '提案版本');
  if (patch.ops !== undefined) {
    fields(patch, 'version ops');
    list(patch.ops, 128);
    return patch.ops.reduce(applyLayerOp, source);
  }
  if (patch.layers !== undefined) list(patch.layers, 128);
  if (patch.views !== undefined) list(patch.views, 8);
  if (patch.screen !== undefined) screenFields(patch.screen);
  if (patch.remove !== undefined) ids(patch.remove);
  if (patch.lock !== undefined) ids(patch.lock);
  const removed = patch.remove ?? [];
  const changes = [...removed, ...items(patch).map((o) => o.id)];
  ids(changes);
  const all = items(source).map((o) => o.id);
  check(
    removed.every((id) => all.includes(id)),
    '移除对象不存在',
  );
  check(!changes.some((id) => source.locked.includes(id)), '对象已锁定');
  check(
    !source.screen ||
      !patch.screen ||
      patch.screen.id === source.screen.id ||
      removed.includes(source.screen.id),
    '请显式移除原屏幕',
  );
  function merge<T extends { id: string }>(old: T[], put: T[] = []) {
    const map = new Map(old.filter((o) => !removed.includes(o.id)).map((o) => [o.id, o]));
    for (const obj of put) map.set(obj.id, obj);
    return [...map.values()];
  }
  return readShow({
    version: 1,
    views: merge(source.views, patch.views),
    layers: merge(source.layers, patch.layers),
    screen: patch.screen ?? (removed.includes(source.screen?.id) ? undefined : source.screen),
    locked: [...source.locked, ...(patch.lock ?? [])],
  });
}
