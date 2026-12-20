import type { CircuitPlan } from './circuit.ts';
import { writeLitematic, writeStructures } from './circuit.ts';
import { gzip, structures } from '../ui/engineering-data.ts';

import { stagePack, readStage, type StageProject } from './stage.ts';
import type { Sample, SamplePack } from './samples.ts';
import { voices } from './catalog.js';
import { hasHeadSkin, headTexture, skinPath } from './head-skin.ts';
import { circuitNeedsSoundPack, eventUsesHead } from './circuit-sound.ts';
import { bytes } from './score.js';
import { creditsText } from './project-credits.ts';
import formats from './pack-formats.json' with { type: 'json' };
type Archive = (files: Record<string, Uint8Array>) => Promise<Uint8Array>;
export async function deliverProject(
  plan: CircuitPlan,
  project: unknown,
  end: number,
  zip: Archive,
  makePack: (pack: SamplePack) => Promise<Uint8Array>,
  circuitPack?: (plan: CircuitPlan, pack: SamplePack) => Promise<Uint8Array>,
  performance?: ReturnType<typeof stagePack>,
  hideHeads = false,
) {
  const q = project as StageProject & { samples?: Sample[] };
  if (hideHeads && (!hasHeadSkin(q.gameVersion) || !plan.blocks.some(b => b.id === 'player_head')))
    throw Error('隐藏头颅需要 Java 1.21.9 或更新版本，且结构中有玩家头颅。');
  if (plan.pureVanilla) {
    if (performance) throw Error('只用游戏原声时只交付实体线路，--show 需要借用方块或头颅');
    return delivery(plan, q.gameVersion, undefined, zip);
  }
  const used = new Set(plan.blocks
    .filter((b) => b.id === 'note_block' && (!plan.sounds?.soundScheme || !b.sound?.vanilla))
    .map((b) => voices[b.i].id));
  const packaged = circuitNeedsSoundPack(plan);
  const samples = (q.samples ?? []).filter((s) => used.has(s.id) && (packaged || !s.layer));
  const selected = (c: { t: number }) => c.t >= plan.origin && c.t < end;
  const cues = (q.cues ?? []).filter(selected);
  const pack = { name: plan.name, gameVersion: q.gameVersion, samples, cues };
  let resource: Uint8Array | undefined, visibleHeads: Uint8Array | undefined;
  if (packaged) {
    if (!circuitPack) throw Error('缺少线路资源包导出接口。');
    resource = await circuitPack(plan, hideHeads ? { ...pack, hideHeads } : pack);
    if (hideHeads) {
      visibleHeads = await circuitPack(plan, {
        name: plan.name, gameVersion: q.gameVersion, samples: [], visibleHeadsOnly: true,
      });
      if (!visibleHeads?.length) throw Error('未生成恢复头颅外观的资源包。');
    }
  } else if (samples.length || cues.length) resource = await makePack(pack);
  const stage = performance ?? (
    cues.length || readStage(q.stage).some(selected)
      ? stagePack(q, q.gameVersion, {
          physical: true,
          start: plan.origin,
          end: Math.min(360000, end),
          latency: plan.latency,
        })
      : undefined
  );
  return delivery(plan, q.gameVersion, resource, zip, stage, visibleHeads, creditsText(q));
}
export async function delivery(
  plan: CircuitPlan,
  game: string,
  resource: Uint8Array | undefined,
  zip: Archive,
  stage?: ReturnType<typeof stagePack>,
  visibleHeads?: Uint8Array,
  credits?: string,
) {
  const headBlocks = plan.blocks.filter((b) => b.id === 'player_head');
  const heads = headBlocks.length > 0;
  const overrides = plan.sounds?.events.filter((e) => !e.vanilla && !eventUsesHead(e, plan.range)) ?? [];
  if (circuitNeedsSoundPack(plan) && !resource?.length)
    throw Error('交付包缺少配套音色资源包。');
  const structure = await structures(writeStructures(plan), zip);
  const files: Record<string, Uint8Array> = {
    ['structure.' + structure.ext]: structure.data,
  };
  const projection = plan.size.x * plan.size.y * plan.size.z <= 32000000;
  if (projection) files['music.litematic'] = await gzip(writeLitematic(plan));
  const folder = Number(game?.split('.')[0]) >= 26 ? 'resourcepacks/' : '';
  if (stage) files['performance.zip'] = await zip(stage.files);
  if (resource) files['resources.zip'] = resource;
  if (visibleHeads) files['visible-heads.zip'] = visibleHeads;
  else if (heads && hasHeadSkin(game)) {
    // 64x64 RGBA zeroes encoded once by native/png.ts. This module also runs in the renderer.
    const clear = bytes(
      'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAJ0lEQVR4nO3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAAAAAAAAAAIB3A0BAAAGP8slRAAAAAElFTkSuQmCC',
    );
    const pack = {
      description: 'RSNote · ' + plan.name + ' · 透明头颅（可选）',
      min_format: formats[game],
      max_format: formats[game],
    };
    const overlay: Record<string, Uint8Array> = {
      'pack.mcmeta': new TextEncoder().encode(JSON.stringify({ pack })),
    };
    for (const i of new Set(headBlocks.map((b) => b.sound.i)))
      overlay[skinPath(headTexture(i, plan))] = clear;
    files['transparent-heads.zip'] = await zip(overlay);
  }
  if (credits) files['CREDITS.txt'] = new TextEncoder().encode(credits);
  files['使用说明.txt'] = new TextEncoder().encode(
    [
      plan.name + ' · Minecraft Java ' + (game ?? '未指定'),
      projection
        ? '解压本交付包，按需选择原版结构或投影文件，二者包含相同的红石线路。'
        : '投影体积超限，已提供分片原版结构。',
      structure.ext === 'zip'
        ? '解压 structure.zip，按 offsets.csv 标出的相对偏移导入各个结构。'
        : '原版结构文件为 structure.nbt。',
      '启动按钮相对位置 ' +
        [plan.start.x, plan.start.y, plan.start.z].join(', ') +
        '。确保整段线路都在模拟距离内。',
      ...(heads
        ? [
            '请保留音符盒正上方已放置的 ' + headBlocks.length +
              ' 个玩家头颅，其余音符盒正上方须为空。请使用能保留方块实体声音数据的导入方式。',
            visibleHeads
              ? '主资源包已隐藏头颅。要恢复外观，在游戏内启用 visible-heads.zip 并放在 resources.zip 上方。仅改变贴图，头颅仍占上方一格并照常发声。'
              : hasHeadSkin(game)
              ? '默认显示头颅。在游戏内启用 transparent-heads.zip 并放在 resources.zip 上方即可隐藏。仅改变贴图，头颅仍占上方一格并照常发声。'
              : '此版本不支持本地头颅贴图，显示默认玩家头颅。',
          ]
        : ['请保持音符盒正上方为空气。']),
      ...(plan.pureVanilla ? ['只用游戏原声时只交付实体线路，不含自定义音色、人声、音效及舞台事件。'] : []),
      ...(plan.range === 'extended' && overrides.length
        ? [
            '本包会影响世界中使用以下底座音色的所有音符盒：' +
              [...new Set(overrides.map((e) => voices[e.slot].name))].join('、') +
              '。',
          ]
        : []),
      '线路启动延迟 ' + plan.latency + ' 红石刻，启动后约 ' + plan.reset + ' 红石刻可再次触发。',
      ...(stage
        ? [
            '将 performance.zip 放入存档 datapacks，执行 /reload。需命令权限。用同一启动信号同时触发实体线路和脉冲命令方块，命令为 ' +
              stage.play.slice(1) +
              ' 。停止附加音频与特效 ' +
              stage.stop +
              ' 。',
            '演出包触发 ' +
              stage.cues +
              ' 段声音和 ' +
              stage.events +
              ' 个舞台事件，已补偿线路启动延迟。请勿再启动独立的全曲演出包。',
            ...(stage.show
              ? ['已附加观众图层与歌词配置。命令方块用 execute positioned X Y Z run function '
                  + stage.play.slice('/function '.length)
                  + ' 从结构局部 (0,0,0) 方块中心启动，X Y Z 为该中心的世界坐标。']
              : []),
          ]
        : []),
      resource
        ? '音色与音效请将 resources.zip 原样放入单人存档的 ' +
          folder +
          'resources.zip。若文件已存在，请先备份并自行合并。也可在游戏中作为普通资源包启用。请勿同时启用其他同名声音事件包。'
        : '仅使用原版音色。',
    ].join('\n'),
  );
  return zip(files);
}
