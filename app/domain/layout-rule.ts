import type { CircuitRouting } from './circuit.ts';

export type Segment = { to: number; gap?: 4 | 8 };
export type LayoutZone = {
  z: number;
  tracks: number[] | '*';
  routing: CircuitRouting;
  segments: Segment[];
};
const compass = ['east', 'south', 'west', 'north'] as const;
export type LayoutRule = {
  format: 'rsnote-layout';
  schema: 1;
  facing: (typeof compass)[number];
  width: number;
  depth: number;
  reserved: { x: number; z: number; width: number; depth: number }[];
  zones: LayoutZone[];
};
export class LayoutError extends Error {
  code: string;
  path: string;
  constructor(code: string, path: string, message: string) {
    super(message);
    this.name = 'LayoutError';
    this.code = code;
    this.path = path;
  }
}
export function exampleLayout(): LayoutRule {
  return {
    format: 'rsnote-layout',
    schema: 1,
    facing: 'east',
    width: 48,
    depth: 48,
    reserved: [{ x: 8, z: 4, width: 14, depth: 5 }],
    zones: [
      {
        z: 2,
        tracks: [0],
        routing: 'track',
        segments: [{ to: 24, gap: 8 }, { to: 4 }, { to: 34 }],
      },
      { z: 18, tracks: '*', routing: 'compact', segments: [{ to: 36 }, { to: 6 }, { to: 40 }] },
    ],
  };
}

function fail(path: string, message: string, code = 'invalid'): never {
  throw new LayoutError(code, path, message);
}
function object(v: unknown, path: string, allowed: string[]) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail(path, '需要 JSON 对象');
  for (const key of Object.keys(v))
    if (!allowed.includes(key)) fail(path + '.' + key, '不支持的字段');
  return v as Record<string, unknown>;
}
function num(v: unknown, path: string, min: number, max: number) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max)
    fail(path, '需要 ' + min + ' 到 ' + max + ' 的整数');
  return v;
}
function list(v: unknown, path: string, max: number, min = 1): unknown[] {
  if (!Array.isArray(v) || v.length < min || v.length > max)
    fail(path, '需要 ' + min + ' 到 ' + max + ' 项');
  return v;
}
// Reconstruct only the declarative fields. Never retain references to source JSON.
export function readLayoutRule(value: unknown): LayoutRule {
  const input = value as Partial<LayoutRule>;
  if (input?.format !== 'rsnote-layout') fail('$.format', '无法验证外部布局格式', 'unverified');
  if (input.schema !== 1) fail('$.schema', '无法验证此布局版本', 'unverified');
  const r = object(value, '$', [
    'format',
    'schema',
    'width',
    'depth',
    'facing',
    'reserved',
    'zones',
  ]);
  const width = num(r.width, '$.width', 3, 4096),
    depth = num(r.depth, '$.depth', 4, 4096);
  const facing = input.facing;
  if (!compass.includes(facing)) fail('$.facing', '朝向须为 east、south、west 或 north');
  const reserved = list(r.reserved, '$.reserved', 64, 0).map((v, i) => {
    const p = '$.reserved[' + i + ']',
      a = object(v, p, ['x', 'z', 'width', 'depth']);
    const x = num(a.x, p + '.x', 0, width - 1),
      z = num(a.z, p + '.z', 0, depth - 1);
    return {
      x,
      z,
      width: num(a.width, p + '.width', 1, width - x),
      depth: num(a.depth, p + '.depth', 1, depth - z),
    };
  });
  const seen = new Set<number>();
  let previous = -2;
  const zones = list(r.zones, '$.zones', 256).map((v, i, all): LayoutZone => {
    const p = '$.zones[' + i + ']',
      a = object(v, p, ['z', 'tracks', 'routing', 'segments']);
    const z = num(a.z, p + '.z', previous + 4, depth - 2);
    if (z % 4 !== 2) fail(p + '.z', '入口 Z 应为 2 + 4n');
    previous = z;
    const routing = a.routing as CircuitRouting;
    if (!['compact', 'track', 'instrument', 'group'].includes(routing))
      fail(p + '.routing', '未知的分线方式');
    const tracks =
      a.tracks === '*'
        ? '*'
        : list(a.tracks, p + '.tracks', 256).map((t, j) => {
            const path = p + '.tracks[' + j + ']',
              n = num(t, path, 0, 255);
            if (seen.has(n)) fail(path, '重复分配音轨');
            seen.add(n);
            return n;
          });
    if ((i === all.length - 1) !== (tracks === '*'))
      fail(p + '.tracks', '仅末分区使用 * 接收其余音轨');
    let x = 0;
    const segments = list(a.segments, p + '.segments', 256).map((v, j, items): Segment => {
      const path = p + '.segments[' + j + ']',
        s = object(v, path, ['to', 'gap']);
      const to = num(s.to, path + '.to', j % 2 ? 4 : 2, width - 1);
      if (to % 2 || (j % 2 ? to >= x : to <= x))
        fail(path + '.to', '终点 X 须为偶数，依次向东、西交替前进');
      if (j < items.length - 1 && to + 2 >= width && j % 2 === 0)
        fail(path + '.to', '折返点外侧需留两格');
      x = to;
      if (s.gap === undefined) return { to };
      if (j === items.length - 1 || (s.gap !== 4 && s.gap !== 8))
        fail(path + '.gap', '仅非末段可指定折返间距 4 或 8');
      return { to, gap: s.gap };
    });
    return { z, tracks, routing, segments };
  });
  return { format: 'rsnote-layout', schema: 1, width, depth, facing, reserved, zones };
}

type Point = { x: number; z: number };
type WithRule = { rule?: LayoutRule };
export function localZ({ rule }: WithRule, b: Point) {
  switch (rule?.facing) {
    case 'south':
      return rule.depth - 1 - b.x;
    case 'west':
      return rule.depth - 1 - b.z;
    case 'north':
      return b.x;
    default:
      return b.z;
  }
}
export function localX({ rule }: WithRule, b: Point) {
  switch (rule?.facing) {
    case 'south':
      return b.z;
    case 'west':
      return rule.width - 1 - b.x;
    case 'north':
      return rule.width - 1 - b.z;
    default:
      return b.x;
  }
}
export function orient(rule: LayoutRule, { x, z }: Point) {
  switch (rule.facing) {
    case 'south':
      return { x: rule.depth - 1 - z, z: x };
    case 'west':
      return { x: rule.width - 1 - x, z: rule.depth - 1 - z };
    case 'north':
      return { x: z, z: rule.width - 1 - x };
    default:
      return { x, z };
  }
}
export function rotateFacing(rule: LayoutRule, dir: string) {
  return compass[(compass.indexOf(dir as LayoutRule['facing']) + compass.indexOf(rule.facing)) % 4];
}
