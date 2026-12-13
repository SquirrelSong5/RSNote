import type { CircuitPlan } from './circuit.ts';
import { writeLitematic, writeStructures } from './circuit.ts';
import { gzip, structures } from '../ui/engineering-data.ts';

import { stagePack, readStage, type StageProject } from './stage.ts';
import type { Sample, SamplePack } from './samples.ts';
import { voices } from './catalog.js';
type Archive = (files: Record<string, Uint8Array>) => Promise<Uint8Array>;
export async function deliverProject(
  plan: CircuitPlan,
  project: unknown,
  end: number,
  zip: Archive,
  makePack: (pack: SamplePack) => Promise<Uint8Array>,
) {
  const q = project as StageProject & { samples?: Sample[] };
  const used = new Set(plan.blocks.filter((b) => b.id === 'note_block').map((b) => voices[b.i].id));
  const samples = (q.samples ?? []).filter((s) => used.has(s.id));
  const selected = (c: { t: number }) => c.t >= plan.origin && c.t < end;
  const cues = (q.cues ?? []).filter(selected);
  const resource =
    samples.length || cues.length
      ? await makePack({ name: plan.name, gameVersion: q.gameVersion, samples, cues })
      : undefined;
  const stage =
    cues.length || readStage(q.stage).some(selected)
      ? stagePack(q, q.gameVersion, {
          physical: true,
          start: plan.origin,
          end: Math.min(360000, end),
          latency: plan.latency,
        })
      : undefined;
  return delivery(plan, q.gameVersion, resource, zip, stage);
}
export async function delivery(
  plan: CircuitPlan,
  game: string,
  resource: Uint8Array | undefined,
  zip: Archive,
  stage?: ReturnType<typeof stagePack>,
) {
  const structure = await structures(writeStructures(plan), zip);
  const files: Record<string, Uint8Array> = {
    ['structure.' + structure.ext]: structure.data,
  };
  const projection = plan.size.x * plan.size.y * plan.size.z <= 32000000;
  if (projection) files['music.litematic'] = await gzip(writeLitematic(plan));
  const folder = Number(game?.split('.')[0]) >= 26 ? 'resourcepacks/' : '';
  if (stage) files['performance.zip'] = await zip(stage.files);
  if (resource) files['resources.zip'] = resource;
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
        '。请预留音符盒上方空间，确保整段线路都在模拟距离内。',
      '线路启动延迟 ' + plan.latency + ' 红石刻，启动后约 ' + plan.reset + ' 红石刻可再次触发。',
      ...(stage
        ? [
            '将 performance.zip 放入存档 datapacks，执行 /reload。需命令权限。用同一启动信号同时触发实体线路和脉冲命令方块，命令为 ' +
              stage.play.slice(1) +
              ' 。停止附加音频与特效 ' +
              stage.stop +
              ' 。',
            '命令仅触发 ' +
              stage.cues +
              ' 段声音和 ' +
              stage.events +
              ' 个舞台事件，已补偿线路启动延迟。请勿再启动独立的全曲演出包。',
          ]
        : []),
      resource
        ? '音色与音效请将 resources.zip 原样放入单人存档的 ' +
          folder +
          'resources.zip。若文件已存在，请先备份并自行合并。也可在游戏中作为普通资源包启用。自定义音色替换对应槽位，独立音效不占槽位。'
        : '仅使用原版音色。',
    ].join('\n'),
  );
  return zip(files);
}
