import { profile, readDoc, writeNew } from './workflow.js';
import { render } from './audio.js';
import { mediaAt } from '../native/minecraft.js';
import { serialize } from '../native/storage.js';
import { triggers, uid } from '../domain/score.js';
import { audibleScore, optimize } from '../domain/optimize.ts';
import type { CircuitLayout, CircuitRouting } from '../domain/circuit.ts';

const help = `rsnote optimize 工程.rsn [--blocks 512] [--protect 1] [--revision 版本] [--json]
  只比较全曲可听轨，忽略零力度。--protect 为从 1 开始的轨号，0 表示不保护。
  --routing track|compact|instrument|group  --layout snake|straight  --width 1..360000
  --support 方块ID（rsnote build supports 工程.rsn 查询）
  默认沿用工程设置，缺省按音轨折返、石头支撑。未设宽度时按全曲和分线推荐，最低 48 格。
  --width 48 固定为 48 格。直线也检查宽度上限，默认 48 格。
  应用任一方案都会保存以上四项结构设置。
  --out 报告.json 保存 AI 方案统计
  --preview full|balanced|simple|minimal|auto --out 试听.wav [--start 0 --end 150]
  指定方案可试听未达标结果，auto 只选推荐方案。默认从起点试听 150 刻，终点不含。
  范围只影响试听，不改变全曲预算。--preview 与 --apply 不能同时使用。
  --apply full|balanced|simple|minimal|auto --out 新工程.rsn 只另存达标方案`;

export async function run(args: string[]) {
  if (!args.length || args.includes('--help') || args.includes('-h')) return help;
  const [file, ...rest] = args;
  if (!/\.rsn$/i.test(file)) throw Error(help);
  const v: Record<string, string> = Object.create(null);
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i],
      val = rest[i + 1];
    if (
      !/^--(blocks|width|routing|layout|support|protect|revision|apply|preview|start|end|out)$/.test(
        flag,
      ) ||
      flag in v ||
      !val?.trim() ||
      val.startsWith('--')
    )
      throw Error('无效、重复或缺值的选项 ' + flag);
    v[flag] = val;
  }
  const num = (key: string, def?: number) => {
    if (!(key in v)) return def;
    if (!/^\d+$/.test(v[key])) throw Error('需要非负整数 ' + key);
    return Number(v[key]);
  };
  const out = v['--out'],
    apply = v['--apply'],
    preview = v['--preview'];
  if (preview && apply) throw Error('--preview 和 --apply 不能同时使用');
  if (!preview && (v['--start'] || v['--end'])) throw Error('--start 和 --end 仅用于 --preview');
  if (preview) {
    if (!out || !/\.wav$/i.test(out)) throw Error('试听请指定 --out 试听.wav');
  } else if (apply ? !out || !/\.rsn$/i.test(out) : out && !/\.json$/i.test(out))
    throw Error(apply ? '应用请指定 --out 新工程.rsn' : '报告请指定 --out 报告.json');
  const { doc } = readDoc(file);
  if (v['--revision'] && v['--revision'] !== doc.project.revision) throw Error('工程版本已变化');
  const result = optimize(doc.project, {
    blocks: num('--blocks', 512),
    width: num('--width'),
    routing: v['--routing'] as CircuitRouting,
    layout: v['--layout'] as CircuitLayout,
    support: v['--support'],
    protect: num('--protect', 1),
  });
  const { report } = result;
  if (!out) return report;
  const save = (data: string | Uint8Array) => writeNew(out, data, false).out;
  const choice = preview ?? apply;
  if (!choice) return { ...report, out: save(JSON.stringify(report, null, 2)) };
  const id = choice === 'auto' ? report.recommended : choice;
  if (!id) throw Error(report.message);
  if (preview) {
    const candidate = report.candidates.find((c) => c.id === id);
    if (!candidate) throw Error('未知方案 ' + id);
    const start = num('--start', 0),
      end = num('--end', Math.min(start + 150, 360000));
    if (start >= end || end > 360000 || end - start > 18000)
      throw Error('试听范围需满足 0 ≤ start < end ≤ 360000，最长 18000 刻');
    const score = audibleScore(result.preview(id));
    const notes = [];
    for (const hit of triggers(score))
      if (hit.t >= start && hit.t < end) notes.push({ ...hit, t: hit.t - start });
    if (!notes.length && !score.cues?.some((c) => c.t < end && c.t + c.duration * 10 > start))
      throw Error('试听范围内没有可听音符或音频片段');
    notes.sort((a, b) => a.t - b.t);
    const media = await mediaAt(profile, profile, score.gameVersion);
    const wav = await render(notes, score, media, start, end);
    return {
      ...report,
      previewed: id,
      previewFeasible: candidate.feasible,
      range: [start, end],
      hits: notes.length,
      out: save(wav),
    };
  }
  const project = { ...result.select(id), revision: uid() };
  return {
    ...report,
    applied: id,
    out: save(serialize({ ...doc, project })),
    outputRevision: project.revision,
  };
}
