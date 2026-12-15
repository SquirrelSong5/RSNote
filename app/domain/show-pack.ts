import { buildCircuit, type CircuitPlan } from './circuit.ts';
import { buildSettings } from './build-settings.ts';
import { sampleShow, sceneFor, type Dot } from './show-scene.ts';
import { emptyShow, type XYZ, showEnd } from './show.ts';
import type { StageProject } from './stage.ts';

// Export settings are supplied by the operator, never executed from project data.
export type ShowOutput = {
  version: 1;
  seat?: string;
  layers?: { id: string; kind: 'dust' | 'display' | 'light' | 'skip' }[];
  lyrics?: XYZ;
  calls?: { t: number; run: string; stop: string }[];
};
function fields(o: object, keys: string) {
  if (
    !o ||
    typeof o !== 'object' ||
    Array.isArray(o) ||
    Object.keys(o).some((k) => !keys.split(' ').includes(k))
  )
    throw Error('演出输出配置包含未知字段');
}
function resource(s: string) {
  return (
    typeof s === 'string' && s.length <= 160 && /^[a-z0-9_-]+:[a-z0-9_-]+(\/[a-z0-9_-]+)*$/.test(s)
  );
}
function position(p: XYZ) {
  if (
    !Array.isArray(p) ||
    p.length !== 3 ||
    p.some((n) => !Number.isFinite(n) || Math.abs(n) > 1000000)
  )
    throw Error('相对坐标须为三维向量，分量限 ±1000000');
  return p.map((n) => '~' + n.toFixed(6)).join(' ');
}
function dust(d: Dot) {
  const size = d.r * 10;
  if (size < 0.01 || size > 4) throw Error(d.id + ' · dust 半径需在 0.001–0.4 格，请改用展示实体');
  const color = [16, 8, 0].map((n) => (((d.rgb >> n) & 255) / 255).toFixed(6) + 'f');
  return `particle minecraft:dust{color:[${color}],scale:${size.toFixed(6)}f} ${position(d.pos)} 0 0 0 0 1 normal @a`;
}
function display(d: Dot, tag: string, lit: boolean) {
  const size = (2 * d.r).toFixed(6) + 'f';
  const at = position(d.pos.map((v) => v - d.r) as XYZ);
  const state = lit ? 'sea_lantern' : 'glass';
  const light = lit ? ',brightness:{block:15,sky:15}' : '';
  return `summon minecraft:block_display ${at} {Tags:["${tag}"],block_state:{Name:"minecraft:${state}"}${light},transformation:{scale:[${size},${size},${size}],translation:[0f,0f,0f],left_rotation:[0f,0f,0f,1f],right_rotation:[0f,0f,0f,1f]}}`;
}
export function compileShow(
  q: StageProject,
  config: ShowOutput,
  id: string,
  format: number,
  add: (t: number, cmd: string) => void,
  { plan: physicalPlan, start = 0, end = 720000 }: { plan?: CircuitPlan; start?: number; end?: number } = {},
) {
  fields(config, 'version seat layers lyrics calls');
  if (config.version !== 1) throw Error('只支持演出输出配置版本 1');
  if (format < 41) throw Error('演出图层导出需要 Java 1.20.5 或更高的已支持正式版');
  const show = q.show ?? emptyShow();
  const warnings = [
    '坐标相对播放原点，人物按选定视角路径烘焙，不移动玩家。播放至清理期间须保持相关区块加载。',
  ];
  if (show.screen) warnings.push(show.screen.video ? '屏幕视频仅供预览，未输出。' : '屏幕是预览占位面，未输出。');
  const selected = new Map<string, string>();
  if (config.layers !== undefined) {
    if (!Array.isArray(config.layers) || config.layers.length > 128)
      throw Error('输出图层列表最多 128 项');
    for (const item of config.layers) {
      fields(item, 'id kind');
      if (
        !show.layers.some((l) => l.id === item.id) ||
        selected.has(item.id) ||
        !['dust', 'display', 'light', 'skip'].includes(item.kind)
      )
        throw Error('未知或重复的输出图层或类型 · ' + item.id);
      selected.set(item.id, item.kind);
    }
  }
  const layers = show.layers.filter((l) => {
    if (l.hidden) {
      warnings.push('已隐藏 · ' + l.id);
      return false;
    }
    if (!config.layers) selected.set(l.id, 'dust');
    if (!selected.has(l.id))
      throw Error('未指定图层输出方式 · ' + l.id + '，仅预览请显式指定 skip');
    if (selected.get(l.id) === 'skip') {
      warnings.push('仅预览 · ' + l.id);
      return false;
    }
    return l.life[0] < end && showEnd({ ...show, layers: [l] }) * 2 > start;
  });
  const plan = physicalPlan ?? buildCircuit(q, {
    ...buildSettings(q, { width: q.buildRule?.width }),
    mode: 'full',
  });
  const scene = sceneFor(plan, { ...show, layers });
  const seat = scene.views.find((v) => v.id === (config.seat ?? scene.views[0].id));
  if (!seat) throw Error('演出视角不存在');
  if (!config.seat && scene.views.length > 1) warnings.push('已采用第一席 · ' + seat.id);
  const issue = plan.issues.find((i) => i.level === 'error');
  if (layers.length && issue) throw Error(issue.message);
  if (scene.missing.length || scene.conflicts.length)
    throw Error('音符锚点缺失或歧义 · ' + [...scene.missing, ...scene.conflicts].join('、'));
  let commands = 0,
    particles = 0,
    displays = 0,
    lyrics = 0,
    lights = 0;
  function emit(t: number, cmd: string) {
    if (++commands > 120000) throw Error('演出输出超过 120000 条命令，请缩短或简化图层');
    if (!Number.isInteger(t) || t < 0 || t > 720000) throw Error('演出或尾迹超出 0–720000 游戏刻');
    add(t, cmd);
  }
  const marker = '@e[type=minecraft:marker,tag=' + id + ',limit=1]';
  const clear = (type: string) => 'kill @e[type=minecraft:' + type + ',tag=' + id + ']';
  const clearDisplay = clear('block_display'),
    clearText = clear('text_display');
  const first = Math.max(start, Math.min(...layers.map((l) => l.life[0])));
  const showLast = showEnd(scene.show) * 2;
  if (showLast > 720000) throw Error('尾迹超出 720000 游戏刻');
  const lastFrame = Math.min(end, showLast);
  if (lastFrame - first > 60000) throw Error('演出跨度超过 60000 游戏刻，请缩短或分段');
  const rendered = new Set<string>();
  let previous = false;
  for (let t = first; t < lastFrame; t++) {
    if (previous) emit(t, clearDisplay);
    previous = false;
    const { dots } = sampleShow(scene, seat, t);
    for (const d of dots) {
      const kind = selected.get(d.id);
      rendered.add(d.id);
      if (kind === 'dust') {
        emit(t, dust(d));
        particles++;
      } else {
        const lit = kind === 'light';
        emit(t, display(d, id, lit));
        displays++;
        if (lit) lights++;
        previous = true;
      }
    }
  }
  if (previous) emit(lastFrame, clearDisplay);
  for (const layer of layers)
    if (!rendered.has(layer.id)) warnings.push('图层在生效区间内没有可输出的点 · ' + layer.id);
  if (particles)
    warnings.push('dust 逐刻重发，大小为半径 × 10。粒子寿命和裁减由客户端控制，停止后自然消散。');
  if (displays)
    warnings.push(
      '展示实体按直径逐刻重建为玻璃或自发光海晶灯，忽略点色，可能闪烁。灯光不改变世界光照。',
    );
  if (config.lyrics !== undefined) {
    const pos = position(config.lyrics);
    if (!q.lyrics.length) throw Error('工程没有同步歌词');
    let last = -1, previous = -1;
    for (const [time, text] of q.lyrics) {
      const t = time * 2;
      if (!Number.isInteger(t) || t <= previous || t >= 720000)
        throw Error('歌词必须按游戏刻递增、无同刻冲突且早于 720000 刻 · ' + time);
      previous = t;
      if (typeof text !== 'string' || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(text) || text.length > 256)
        throw Error('歌词只支持 256 字以内单行文本 · ' + time);
      if (t < start || t >= end) continue;
      if (last >= 0) emit(t, clearText);
      const json = JSON.stringify({ text });
      const value = format >= 71 ? json : JSON.stringify(json);
      emit(
        t,
        `summon minecraft:text_display ${pos} {Tags:["${id}"],billboard:"center",text:${value}}`,
      );
      last = t;
      lyrics++;
    }
    if (last >= 0) {
      emit(end === 720000 ? last + 100 : Math.min(last + 100, end), clearText);
      warnings.push('歌词为朝向观众的文字实体，最后一句最多保留 5 秒。');
    }
  }
  const stops = new Set<string>();
  const calls: NonNullable<ShowOutput['calls']> = [];
  if (config.calls !== undefined) {
    if (!Array.isArray(config.calls) || config.calls.length > 128)
      throw Error('外部函数最多 128 次');
    for (const call of config.calls) {
      fields(call, 't run stop');
      if (!resource(call.run) || !resource(call.stop))
        throw Error('外部函数须指定命名空间路径 run 与清理函数 stop，不可输入命令');
      if (!Number.isInteger(call.t) || call.t < 0 || call.t > 720000)
        throw Error('外部函数时间须为 0–720000 游戏刻');
      if (call.t < start || call.t > end || (call.t === end && end < 720000)) continue;
      emit(call.t, 'function ' + call.run);
      calls.push(call);
      stops.add('function ' + call.stop);
    }
    if (stops.size)
      warnings.push(
        '外部函数需另装可信数据包，自行负责副作用。停止、重播和结束调用去重后的清理函数。',
      );
  }
  if (!commands) throw Error('没有可导出的演出内容，请检查隐藏图层、空点集和输出配置');
  const cleanup = [...stops].map((cmd) => 'execute at ' + marker + ' run ' + cmd);
  if (displays) cleanup.push(clearDisplay);
  if (lyrics) cleanup.push(clearText);
  cleanup.push(clear('marker'));
  return {
    info: {
      version: 1,
      seat: seat.id,
      commands,
      layers: layers.map(({ id }) => ({ id, kind: selected.get(id) })),
      particles,
      displays,
      lights,
      lyrics,
      calls,
      warnings,
    },
    cleanup,
    origin: `summon minecraft:marker ~ ~ ~ {Tags:["${id}"]}`,
    at: 'execute at ' + marker + ' run ',
  };
}
