import { localZ } from '../domain/layout-rule.ts';
import { supportById } from '../domain/support.ts';
import { voices } from '../domain/catalog.js';
import { pitch } from '../domain/score.js';
import { midi } from '../domain/pitch.ts';
import type { SoundEvent } from '../domain/sound-plan.ts';

// Heads store the final pitch. For a base use the actual clicks, including
// neutral tuning for unpitched recordings in extended mode.
export function recordingPitch(e: SoundEvent) {
  const center = midi(12 + e.shift, e.i);
  const tuning = e.event.startsWith('note.') ? 0 : e.clicks - 12;
  return { center, target: e.sampleTarget ?? center, tuning };
}

import type {
  CircuitPosition as Point,
  CircuitBlock as Block,
  CircuitPlan as Plan,
  CircuitOptions,
  CircuitRouting,
  CircuitStructure as Tile,
} from '../domain/circuit.ts';
export type NoteBlock = Block & Required<Pick<Block, 't' | 'r' | 'k' | 'i'>>;
type Archive = (files: Record<string, Uint8Array>) => Promise<Uint8Array>;
type Row = (string | number)[];
const labels: Record<string, string> = {
  ...Object.fromEntries(voices.map((v) => [v.block, v.label])),
  note_block: '音符盒',
  player_head: '玩家头颅',
  repeater: '红石中继器',
  redstone_wire: '红石粉',
  stone: '石头',
  stone_button: '石头按钮',
  oak_button: '橡木按钮',
  lever: '拉杆',
  smooth_stone: '平滑石头',
  cobblestone: '圆石',
  stone_bricks: '石砖',
  bricks: '红砖块',
  polished_andesite: '磨制安山岩',
  redstone_torch: '红石火把',
  redstone_block: '红石块',
  white_concrete: '白色混凝土',
};
export const label = (id: string) =>
  supportById.get(id)?.name ??
  (id.startsWith('waxed_') ? '涂蜡' + (labels[id.slice(6)] ?? id.slice(6)) : (labels[id] ?? id));
export const coord = (b: Partial<Point>) => [b.x, b.y, b.z].join(', ');
export const states = (b: Partial<Block>) =>
  Object.entries(b.props ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => k + '=' + v)
    .join(' ');
export const isNote = (b: Partial<Block>): b is NoteBlock =>
  b.id === 'note_block' && Number.isFinite(b.t);
export const tuning = (b: NoteBlock, name = voices[b.i].name) =>
  name + ' · ' + pitch(b.k, b.i) + ' · ' + (b.sound?.clicks ?? b.k) + ' 次';
export function soundId(b: Partial<Block>) {
  const id = b.sound?.event;
  if (!id || id.includes(':')) return id;
  return (id.startsWith('note.') ? 'rsnote:' : 'minecraft:') + id;
}
export function noteIndex(blocks: Block[]) {
  const notes = blocks.filter(isNote).sort((a, b) => a.t - b.t || a.r - b.r);
  const groups = new Map<number, NoteBlock[]>();
  for (const n of notes) {
    if (!groups.has(n.t)) groups.set(n.t, []);
    groups.get(n.t).push(n);
  }
  return { notes, groups };
}

// Each return bend stays between this lane's input and the next. Notes
// sit one block to either side of a row, including the first row.
export function laneIndex(plan: Plan, notes: NoteBlock[]) {
  const lanes = plan.lanes.map((lane) => ({ ...lane, first: new Map<number, NoteBlock>() }));
  const bases = new Set<string>();
  const endpoints = plan.spatial ? new Map(plan.blocks.filter(isNote).map((b, i) => [coord(b), i])) : undefined;
  function line(b: NoteBlock) {
    if (endpoints) return endpoints.get(coord(b)) ?? 0;
    const z = localZ(plan, b);
    let lo = 0,
      hi = lanes.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (lanes[mid].z <= z + 1) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  for (const b of notes) {
    const lane = lanes[line(b)];
    if (lane && !lane.first.has(b.r)) lane.first.set(b.r, b);
    bases.add(coord({ x: b.x, y: b.y - 1, z: b.z }));
  }
  return {
    lanes,
    line,
    isBase: (b: Partial<Block>) => bases.has(coord(b)),
  };
}

export const planFormat = 'rsnote-plan';
const routingHints: Record<CircuitRouting, string> = {
  track: '按音轨独立布线。同一轨的和弦可能分到多条线路。',
  compact: '按同刻触发数复用线路，一条线可包含多条音轨和多种音色。',
  instrument: '按实际触发音色布线。同一音轨的不同音色可能分到不同线路。',
  group: '同组音轨共用线路，未分组的音轨各自独立。',
};
export function describePlan(plan: Plan, trackNames: string[]) {
  const used = new Set(plan.blocks.filter((b) => b.id === 'note_block').map((b) => b.i));
  const instruments = voices.flatMap(({ id, name }, index) =>
    used.has(index) ? [{ index, id, name }] : [],
  );
  const hints = [
    plan.spatial ? '按实体模块端口、红石刻与音轨绑定。' : plan.rule
      ? '按自定义分区分线，入口 Z 使用布局局部坐标。' +
        plan.rule.zones.map((zone, i) => ` ${i + 1} 区 · ${routingHints[zone.routing]}`).join('')
      : routingHints[plan.routing],
    '支撑方块不改变音符盒的音色底座。',
  ];
  if (!trackNames.length) hints.push('清单未保存轨道名，请按从 0 开始的轨道索引查看。');
  return { trackNames, instruments, hints };
}
type Source = {
  gameVersion?: string | null;
  revision?: string;
  tracks: { name: string; group?: string }[];
};
export type PlanManifest = Plan &
  ReturnType<typeof describePlan> & {
    format: typeof planFormat;
    schema: 1;
    gameVersion?: string | null;
    revision?: string;
    mode?: CircuitOptions['mode'];
    width?: number;
    /** First track in each track's group, or its own index if ungrouped. */
    trackGroups?: number[];
  };
export function planManifest(plan: Plan, project: Source, options: CircuitOptions): PlanManifest {
  const first = new Map<string, number>();
  const trackGroups = project.tracks.map(({ group }, r) => {
    if (!group) return r;
    if (!first.has(group)) first.set(group, r);
    return first.get(group);
  });
  return {
    ...plan,
    width: plan.spatial ? plan.size.x : plan.rule?.width ?? options.width,
    trackGroups: trackGroups.length ? trackGroups : undefined,
    ...describePlan(
      plan,
      project.tracks.map((t) => t.name),
    ),
    format: planFormat,
    schema: 1,
    gameVersion: project.gameVersion ?? null,
    revision: project.revision,
    mode: options.mode,
  };
}
export function planJSON(plan: Plan | PlanManifest, gameVersion?: string | null) {
  const manifest =
    'format' in plan
      ? plan
      : planManifest(plan, { gameVersion: gameVersion ?? plan.gameVersion, tracks: [] }, {});
  return new TextEncoder().encode(
    JSON.stringify({ ...manifest, gameVersion: gameVersion ?? manifest.gameVersion ?? null }),
  );
}
const encode = (text: string) => new TextEncoder().encode('\ufeff' + text);
function csv(rows: Row[]) {
  return encode(
    rows
      .map((row) =>
        row
          .map((value) => {
            let s = String(value ?? '');
            if (typeof value === 'string' && /^\s*[=+@-]/.test(s)) s = "'" + s;
            return '"' + s.replaceAll('"', '""') + '"';
          })
          .join(','),
      )
      .join('\r\n'),
  );
}
export function buildSheet(
  plan: Plan,
  project: { tracks: { name: string }[] },
  materials: boolean,
) {
  if (materials)
    return csv([
      ['方块 ID', '材料', '数量'],
      ...Object.entries(plan.materials).map(([id, count]) => [id, label(id), count]),
    ]);
  return csv([
    ['X', 'Y', 'Z', '方块 ID', '名称', '状态', '红石刻', '音轨', '音色', '音高',
      ...(plan.range && plan.range !== 'vanilla' ? ['声音事件'] : []), '调音次数'],
    ...[...plan.blocks]
      .sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x)
      .map((b) => [
        b.x,
        b.y,
        b.z,
        b.id,
        label(b.id),
        states(b),
        b.sound?.t ?? b.t,
        ...(b.sound || isNote(b)
          ? [project.tracks[(b.sound ?? b).r]?.name, voices[(b.sound ?? b).i].name,
            pitch((b.sound ?? b).k, (b.sound ?? b).i)]
          : ['', '', '']),
        ...(plan.range && plan.range !== 'vanilla' ? [soundId(b) ?? ''] : []),
        isNote(b) ? b.sound?.clicks ?? b.k : '',
      ]),
  ]);
}

export async function gzip(raw: Uint8Array) {
  const stream = new Blob([new Uint8Array(raw)])
    .stream()
    .pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export async function structures(tiles: Tile[], zip?: Archive) {
  if (!tiles.length) throw Error('没有可导出的结构');
  if (tiles.length === 1) return { ext: 'nbt', data: await gzip(tiles[0].bytes) };
  if (!zip) throw Error('需要 ZIP 打包接口');
  const files: Record<string, Uint8Array> = {},
    manifest: Row[] = [['文件', 'X', 'Y', 'Z']];
  for (const { bytes, name, x, y, z } of tiles) {
    const file = name.replace(/\.nbt$/i, '') + '.nbt';
    files[file] = await gzip(bytes);
    manifest.push([file, x, y, z]);
  }
  files['offsets.csv'] = csv(manifest);
  return { ext: 'zip', data: await zip(files) };
}
