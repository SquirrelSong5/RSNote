import { voices } from './catalog.js';
import { compileShow, type ShowOutput } from './show-pack.ts';
import type { CircuitPlan } from './circuit.ts';
import type { Show } from './show.ts';
import { cueSound, type Cue } from './cues.ts';
import { type blank, heard, triggers, uid } from './score.js';
import { validate } from './validate.js';

export const stageKinds = Object.freeze({
  light: '灯光',
  spark: '火花',
  note: '音符',
  pulse: '计分板脉冲',
});
export type StageKind = keyof typeof stageKinds;
export type StageInput = Readonly<{ t: number; kind: string; level: number }>;
export type StageEvent = StageInput & { readonly kind: StageKind };
export type StageProject = ReturnType<typeof blank> & {
  revision: string;
  gameVersion?: string;
  stage?: unknown;
  show?: Show;
  cues?: Cue[];
};
export type StageOptions = {
  physical?: boolean;
  show?: ShowOutput;
  showPlan?: CircuitPlan;
  latency?: number;
  start?: number;
  end?: number;
};
export interface StagePack {
  files: Record<string, Uint8Array>;
  game: string;
  id: string;
  play: string;
  stop: string;
  pulse: string;
  notes: number;
  events: number;
  cues: number;
  lastGameTick: number;
  show?: ReturnType<typeof compileShow>['info'];
}
const isKind = (kind: unknown): kind is StageKind =>
  typeof kind === 'string' && Object.hasOwn(stageKinds, kind);
export const stageLimit = 4096;
const integer = (n: unknown, a: number, b: number): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= a && n <= b;

export function readStage(stage: unknown = []): StageEvent[] {
  if (!Array.isArray(stage) || stage.length > stageLimit)
    throw Error('舞台事件须为数组，最多 4096 个');
  const seen = new Set<string>();
  const result: StageEvent[] = [];
  for (const event of stage) {
    if (
      !event ||
      typeof event !== 'object' ||
      Array.isArray(event) ||
      Object.keys(event).some((k) => !['t', 'kind', 'level'].includes(k))
    )
      throw Error('事件只接受 t、kind 和 level');
    const { t, kind, level } = event;
    if (!integer(t, 0, 359999) || !isKind(kind) || !integer(level, 1, 15))
      throw Error('检查事件类型、红石刻 (0–359999) 和强度 (1–15)，数值须为整数');
    const key = kind + t;
    if (seen.has(key)) throw Error('第 ' + t + ' 刻已有' + stageKinds[kind] + '事件');
    seen.add(key);
    result.push({ t, kind, level });
  }
  return result.sort(
    (a, b) =>
      a.t - b.t ||
      Object.keys(stageKinds).indexOf(a.kind) - Object.keys(stageKinds).indexOf(b.kind),
  );
}

// Index into the sorted list. A null index appends, a null event deletes.
export function editStage(
  stage: readonly StageEvent[],
  index: number | null,
  event: StageInput | null,
): StageEvent[] {
  const next: StageInput[] = readStage(stage);
  if (index === null && event !== null) next.push(event);
  else {
    if (!integer(index, 0, next.length - 1)) throw Error('舞台事件序号无效');
    next.splice(index, 1, ...(event === null ? [] : [event]));
  }
  return readStage(next);
}

// Explicit release allowlist. Never infer a future pack format from the version string.
type PackFormat = number | [number, number];
const formats = new Map<string, PackFormat>();
for (const [base, patches] of Object.entries<PackFormat[]>({
  1.14: [4, 4, 4, 4, 4],
  1.15: [5, 5, 5],
  1.16: [5, 5, 6, 6, 6, 6],
  1.17: [7, 7],
  1.18: [8, 8, 9],
  1.19: [10, 10, 10, 10, 12],
  '1.20': [15, 15, 18, 26, 26, 41, 41],
  1.21: [48, 48, 57, 57, 61, 71, 80, 81, 81, [88, 0], [88, 0], [94, 1]],
  26.1: [
    [101, 1],
    [101, 1],
    [101, 1],
  ],
  26.2: [[107, 1]],
  26.3: [[121, 0]],
  26.4: [[129, 0]],
}))
  patches.forEach((format, i) => formats.set(base + (i ? '.' + i : ''), format));

export const stageVersions = [...formats.keys()].reverse();
function effect({ kind, level }: StageEvent, id: string) {
  if (kind === 'pulse') return 'scoreboard players set #pulse ' + id + ' ' + level;
  const particle = { light: 'end_rod', spark: 'firework', note: 'note' }[kind];
  return (
    'execute as @a at @s run particle minecraft:' +
    particle +
    ' ^ ^1.6 ^4 1 0.65 0.3 0.04 ' +
    level * 2 +
    ' normal @s'
  );
}

export function stagePack(
  q: StageProject,
  game = q.gameVersion,
  options: StageOptions = {},
): StagePack {
  validate({ format: 'RSNote-prototype-1', project: q });
  const { physical = false, latency = 0, start = 0, end = 360000 } = options;
  if (typeof physical !== 'boolean' || !integer(latency, 0, 360000))
    throw Error('实体线路模式或启动延迟无效');
  if (!integer(start, 0, 359999) || !integer(end, start + 1, 360000))
    throw Error('演出范围须为 0–360000 内递增的整数红石刻');
  const selected = (t: number) => t >= start && t < end;
  const gameTick = (t: number) => (t - start + latency) * 2;
  const events = readStage(q.stage).filter((e) => selected(e.t));
  const format = formats.get(game);
  if (!format) throw Error('请指定支持的 Java 正式版');
  const modern = Array.isArray(format);
  const dir = modern || format >= 48 ? 'function' : 'functions';
  const id = 'rsn_' + uid().replaceAll('-', '').slice(0, 12);
  const files: StagePack['files'] = {},
    encoder = new TextEncoder();
  const put = (path: string, text: string) => {
    files[path] = encoder.encode(text + '\n');
  };
  const fn = (name: string, lines: string[]) =>
    put('data/' + id + '/' + dir + '/' + name + '.mcfunction', lines.join('\n'));
  const frames = new Map<number, string[]>();
  function add(t: number, command: string) {
    if (!frames.has(t)) frames.set(t, []);
    const frame = frames.get(t);
    if (frame.length >= 256) throw Error('第 ' + t / 2 + ' 红石刻指令过多，最多 256 条');
    frame.push(command);
  }
  let notes = 0;
  if (!physical) {
    const active = q.tracks.map((_, i) => heard(i, q));
    for (const n of triggers(q)) {
      if (!selected(n.t) || !active[n.r] || !n.a) continue;
      if (n.i >= 16 && !game.startsWith('26.'))
        throw Error('铜号需要 Java 26.1 或更高版本，请更换音色或目标版本');
      if (++notes > 60000) throw Error('展开后超过 60000 次音符触发，请分段导出');
      if(n.k<0||n.k>24) throw Error('第 '+(n.r+1)+' 轨第 '+n.t+' 刻超出原版调音范围。命令演出只用原版 playsound 播放 0–24 调音'+(q.buildRange&&q.buildRange!=='vanilla'?'，工程音域 '+q.buildRange+' 仅由 build bundle 的实体线路与资源包交付':'，请使用扩展底座或头颅结构交付'));
      const pitch = (2 ** ((n.k - 12) / 12)).toFixed(6);
      add(
        gameTick(n.t),
        'execute as @a at @s run playsound minecraft:block.note_block.' +
          voices[n.i].id +
          ' record @s ~ ~ ~ ' +
          n.a.toFixed(6) +
          ' ' +
          pitch,
      );
    }
  }
  const sounds = new Set<string>();
  let cues = 0;
  for (const cue of q.cues ?? []) {
    if (!selected(cue.t)) continue;
    const sound = cueSound(cue);
    sounds.add(sound);
    cues++;
    add(
      gameTick(cue.t),
      'execute as @a at @s run playsound ' +
        sound +
        ' record @s ~ ~ ~ ' +
        cue.volume.toFixed(6) +
        ' 1',
    );
  }
  for (const e of events) {
    add(gameTick(e.t), effect(e, id));
    if (e.kind === 'pulse') add(gameTick(e.t) + 2, 'scoreboard players set #pulse ' + id + ' 0');
  }
  if (options.show !== undefined && physical &&
    (!options.showPlan || options.showPlan.origin !== start || options.showPlan.latency !== latency ||
      options.showPlan.gameVersion !== game))
    throw Error('实体演出图层需要同一份线路蓝图、游戏版本及启动时序');
  const visual =
    options.show === undefined
      ? undefined
      : compileShow(
          q, options.show, id, modern ? format[0] : format,
          (t, cmd) => add(t - start * 2 + latency * 2, cmd),
          { plan: options.showPlan, start: start * 2, end: end * 2 },
        );
  if (!frames.size)
    throw Error(physical ? '选区没有独立音频或舞台事件' : '选区没有可听音符、独立音频或舞台事件');
  const times = [...frames.keys()].sort((a, b) => a - b);
  const last = times.at(-1) + (visual ? 1 : 0);
  const pack = {
    description: 'RSNote · Java ' + game + ' · /function ' + id + ':play',
    ...(modern ? { min_format: format, max_format: format } : { pack_format: format }),
  };
  put('pack.mcmeta', JSON.stringify({ pack }));
  put(
    'data/minecraft/tags/' + dir + '/tick.json',
    JSON.stringify({ replace: false, values: [id + ':tick'] }),
  );
  const clock = '#time ' + id;
  const when = (range: number | string) =>
    'execute if score ' + clock + ' matches ' + range + ' run ';
  const silence = [...sounds].map((sound) => 'stopsound @a record ' + sound);
  const cleanup = 'scoreboard objectives remove ' + id;
  const clear = visual ? ['function ' + id + ':clear'] : [];
  if (visual) fn('clear', visual.cleanup);
  fn('play', [
    ...clear,
    ...(visual ? [visual.origin] : []),
    ...silence,
    'scoreboard objectives add ' + id + ' dummy',
    'scoreboard players set #pulse ' + id + ' 0',
    'scoreboard players set ' + clock + ' 0',
    // The pulse invokes play at tick zero. Waiting for the tick tag would shift all onsets.
    'function ' + id + ':step',
  ]);
  fn('stop', [...silence, ...clear, cleanup]);
  // Freeze the visual clock while its playback origin is unloaded.
  fn('tick', [when('0..') + (visual?.at ?? '') + 'function ' + id + ':step']);
  fn('step', [
    (visual?.at ?? '') + 'function ' + id + ':timeline',
    ...clear.map((cmd) => when(last + '..') + cmd),
    // Natural completion leaves long audio tails intact.
    when(last + '..') + cleanup,
    when('0..') + 'scoreboard players add ' + clock + ' 1',
  ]);
  // Only visit branches containing this game tick, even for very sparse projects.
  function branch(name: string, ticks: number[]) {
    const lines: string[] = [];
    if (ticks.length <= 32) {
      for (const t of ticks) {
        const commands = frames.get(t);
        if (commands.length <= 4) for (const cmd of commands) lines.push(when(t) + cmd);
        else {
          fn('hit/' + t, commands);
          lines.push(when(t) + 'function ' + id + ':hit/' + t);
        }
      }
    } else {
      const size = Math.ceil(ticks.length / 16);
      for (let i = 0; i < ticks.length; i += size) {
        const group = ticks.slice(i, i + size);
        const child = 'part/' + group[0] + '_' + group.at(-1);
        branch(child, group);
        lines.push(when(group[0] + '..' + group.at(-1)) + 'function ' + id + ':' + child);
      }
    }
    fn(name, lines);
  }
  branch('timeline', times);
  const play = '/function ' + id + ':play',
    stop = '/function ' + id + ':stop';
  const pulse = 'execute if score #pulse ' + id + ' matches 1..15';
  put(
    'README.txt',
    [
      'RSNote · Java ' +
        game +
        ' · ' +
        notes +
        ' 次音符盒采样 · ' +
        events.length +
        ' 个舞台事件 · ' +
        cues +
        ' 次独立音频',
      '选区 [' + start + ', ' + end + ') · 启动延迟 ' + latency + ' 红石刻（从播放函数执行时算起）',
      ...(cues
        ? ['各玩家需启用配套资源包。停止和重播会停止本选区使用的独立音频，正常结束保留尾音。']
        : []),
      ...(physical
        ? [
            '音符盒由实体线路播放。用同一信号触发线路和脉冲命令方块，方块内填写 function ' +
              id +
              ':play',
          ]
        : []),
      '先备份，在测试世界的 datapacks 放入此 ZIP，执行 /reload。需命令权限。',
      ...(visual
        ? [
            '演出配置 v1 · 视角 ' +
              visual.info.seat +
              ' · 播放函数执行位置为结构 (0,0,0) 方块中心。',
            ...visual.info.warnings,
            ...visual.info.calls.map((c) => c.t + ' 游戏刻 · ' + c.run + ' · 清理 ' + c.stop),
          ]
        : []),
      '全服播放或重播 ' + play,
      '停止并清理计分板 ' + stop,
      '卸载前请先停止，再移除 ZIP 并 /reload。播放中退出世界会保留计分。',
      '红石接口（可选） ' + pulse,
      '脉冲持续 2 游戏刻，强度 1–15。数据包不会搭建电路或改动方块。',
    ].join('\n'),
  );
  return {
    files,
    game,
    id,
    play,
    stop,
    pulse,
    notes,
    cues,
    events: events.length,
    lastGameTick: last,
    ...(visual ? { show: visual.info } : {}),
  };
}
