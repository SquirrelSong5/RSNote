import { writeDiagnostics } from '../domain/write-diagnostics.ts';
import { activityProject } from './activity.ts';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { png } from '../native/png.ts';
import { serialize } from '../native/storage.js';
import { validate } from '../domain/validate.js';
import { uid } from '../domain/score.js';
import { buildCircuit } from '../domain/circuit.ts';
import { buildSettings } from '../domain/build-settings.ts';
import { emptyShow, editShow, type Show } from '../domain/show.ts';
import { sceneFor } from '../domain/show-scene.ts';
import { renderShow, frameWidth, frameHeight, estimate } from '../domain/show-render.ts';
import { maxVideoBytes, videoDimensions, videoEnd, videoFrames } from '../domain/show-video.ts';

const help = `rsnote show inspect 工程.rsn [--blocks]
rsnote show propose 工程.rsn --revision 版本 --patch 改动.json (--dry-run | --out 提案.json)
rsnote show frame 工程.rsn --tick 游戏刻 [--seat 视角] [--proposal 提案.json] [--points] --out 帧.png
rsnote show review 工程.rsn --start 游戏刻 --end 游戏刻 [--seat 视角] [--proposal 提案.json]
rsnote show video 画面.rgb --patch 布置.json --width 像素 --height 像素 --start 游戏刻 --step 游戏刻 --out 视频布置.json
rsnote show apply 工程.rsn --proposal 提案.json (--dry-run | --out 新工程.rsn)
时间为绝对游戏刻，20 刻/秒，范围含起不含止。审阅默认全部视角，最多 600 席帧。
inspect 的 start/end 和 notes[].t 为游戏刻，scoreStart/scoreEnd、notes[].scoreTick 和 stage[].t 为红石刻（10 刻/秒）。
1 红石刻 = 2 游戏刻，stage[].gameTick 为换算值。locked 列出已锁对象 ID，仅可在编辑器中人工解锁。
图层操作示例 {"version":1,"ops":[{"op":"move","id":"线稿","by":10,"copy":"副本"}]}。支持 move、trim、key、unkey、hide。
只写新文件。演出数据包需 stage export --show 显式启用。${estimate}。`;

async function load(file: string, limit: number) {
  const info = await stat(file);
  if (!info.isFile() || info.size > limit * 1048576)
    throw Error('输入文件无效或超过 ' + limit + ' MiB');
  return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
}
function tick(s: string) {
  if (!/^\d+$/.test(s) || Number(s) > 720000) throw Error('请指定游戏刻 0–720000');
  return Number(s);
}
export async function run(args: string[]) {
  const {
    values: v,
    positionals,
    tokens,
  } = parseArgs({
    args,
    tokens: true,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      revision: { type: 'string' },
      blocks: { type: 'boolean' },
      patch: { type: 'string' },
      proposal: { type: 'string' },
      out: { type: 'string' },
      'dry-run': { type: 'boolean' },
      seat: { type: 'string' },
      tick: { type: 'string' },
      start: { type: 'string' },
      end: { type: 'string' },
      points: { type: 'boolean' },
      width: { type: 'string' },
      height: { type: 'string' },
      step: { type: 'string' },
    },
  });
  if (!args.length || v.help) return help;
  const [cmd, file] = positionals;
  const allowed = new Map([
    ['inspect', ['blocks']],
    ['propose', ['patch', 'out', 'dry-run']],
    ['frame', ['proposal', 'out', 'tick', 'seat', 'points']],
    ['review', ['proposal', 'start', 'end', 'seat']],
    ['video', ['patch', 'width', 'height', 'start', 'step', 'out']],
    ['apply', ['proposal', 'out', 'dry-run']],
  ]);
  if (!allowed.has(cmd) || positionals.length !== 2 || !(cmd === 'video' ? /.+\.rgb$/i : /.+\.rsn$/i).test(file))
    throw Error('详见 show --help');
  const seen = new Set<string>();
  for (const token of tokens)
    if (token.kind === 'option') {
      const k = token.name;
      const allowedRevision = k === 'revision' && cmd !== 'video';
      if (seen.has(k) || v[k] === '' || (!allowed.get(cmd).includes(k) && !allowedRevision))
        throw Error('无效或重复参数 --' + k);
      seen.add(k);
    }
  if (cmd === 'video') {
    if (!v.patch || !/\.json$/i.test(v.out ?? '')) throw Error('请指定 --patch 布置和 --out 新 JSON');
    const width = tick(v.width), height = tick(v.height);
    const start = tick(v.start), step = tick(v.step);
    videoDimensions(width, height);
    const input = await stat(file);
    if (!input.isFile() || input.size > maxVideoBytes) throw Error('RGB24 视频输入过大或不是文件');
    const bytes = await readFile(file);
    if (bytes.length % (width * height * 3)) throw Error('RGB24 视频含有不完整的帧');
    const patch = await load(v.patch, 4);
    if (!patch?.screen || patch.screen.video !== undefined) throw Error('布置须包含未绑定视频的 screen');
    const video = { width, height, start, step, rgb: bytes.toString('base64') };
    const output = { ...patch, screen: { ...patch.screen, video } };
    editShow(emptyShow(), output);
    await writeFile(v.out, JSON.stringify(output), { flag: 'wx' });
    return {
      out: resolve(v.out), width, height, start, step,
      frames: videoFrames(video), end: videoEnd(video), previewOnly: true,
    };
  }
  if (cmd === 'propose' || cmd === 'apply') {
    if (
      v['dry-run']
        ? v.out !== undefined
        : !(cmd === 'propose' ? /\.json$/i : /\.rsn$/i).test(v.out ?? '')
    )
      throw Error('请使用 --dry-run 或 --out 新文件');
    if (cmd === 'apply' && !v.proposal) throw Error('请指定 --proposal');
    if (cmd === 'propose' && (!v.patch || !v.revision)) throw Error('请指定 --revision 与 --patch');
  }
  activityProject(file);
  const doc = validate(await load(file, 128)),
    q = doc.project;
  if (v.revision && v.revision !== q.revision) throw Error('工程版本已变化');
  const digest = createHash('sha256').update(JSON.stringify(q)).digest('hex');
  const base = { revision: q.revision, projectId: q.id, digest };
  // Use the whole project, including any layout rule resolved by the circuit builder.
  const options = {
    ...buildSettings(q, { width: q.buildRule?.width }),
    mode: 'full' as const,
  };
  const plan = buildCircuit(q, options);
  const settings = { ...options, layout: plan.layout, routing: plan.routing };
  let show: Show = q.show ?? emptyShow(),
    proposal;
  if (v.proposal) {
    proposal = await load(v.proposal, 8);
    if (
      proposal?.format !== 'rsnote-show-1' ||
      proposal.revision !== q.revision ||
      proposal.projectId !== q.id ||
      proposal.digest !== digest
    )
      throw Error('演出提案版本已变化，请重新读取工程');
    show = editShow(show, proposal.patch);
  }
  if (cmd === 'propose') {
    const patch = await load(v.patch, 4);
    show = editShow(show, patch);
    proposal = { format: 'rsnote-show-1', ...base, patch };
  }
  const scene = sceneFor(plan, show);
  const info = { ...base, hz: 20, estimate, missing: scene.missing, conflicts: scene.conflicts };
  if (cmd === 'inspect')
    return {
      ...info,
      show,
      locked: show.locked,
      timebase: { scoreHz: 10, gameHz: 20, gameTicksPerScoreTick: 2 },
      scoreStart: plan.origin,
      scoreEnd: plan.origin + plan.ticks,
      views: scene.views,
      settings,
      rule: plan.rule,
      size: plan.size,
      issues: plan.issues,
      start: plan.origin * 2,
      end: (plan.origin + plan.ticks) * 2,
      stage: (q.stage ?? []).map((event) => ({ ...event, gameTick: event.t * 2 })),
      notes: plan.blocks
        .filter((b) => b.id === 'note_block')
        .map((b) => ({
          id: b.noteId, t: 2 * b.t, scoreTick: b.t, track: b.r + 1, k: b.k, at: [b.x, b.y, b.z],
        })),
      blocks: v.blocks ? plan.blocks : undefined,
    };
  const error = plan.issues.find((i) => i.level === 'error');
  if (error) throw Error(error.message);
  if (cmd === 'propose' || cmd === 'apply') {
    if (scene.missing.length || scene.conflicts.length)
      throw Error('音符锚点缺失或歧义 · ' + [...scene.missing, ...scene.conflicts].join('、'));
    const revision = cmd === 'apply' && v.out ? uid() : q.revision;
    const project = { ...q, show, revision };
    const next = serialize({ ...doc, project });
    if (v.out)
      await writeFile(v.out, cmd === 'apply' ? next : JSON.stringify(proposal), { flag: 'wx' });
    const appliedDigest =
      cmd === 'apply' && v.out
        ? createHash('sha256')
            .update(JSON.stringify(project))
            .digest('hex')
        : digest;
    return {
      ...info,
      ...(cmd === 'apply' && writeDiagnostics(project)),
      sourceRevision: q.revision,
      revision,
      digest: appliedDigest,
      out: v.out ? resolve(v.out) : null,
      show,
    };
  }
  if (cmd === 'frame') {
    if (!/\.png$/i.test(v.out ?? '')) throw Error('请指定 --out 新.png');
    const frame = renderShow(scene, v.seat ?? scene.views[0].id, tick(v.tick), v.points);
    await writeFile(v.out, png(frame.rgba, frameWidth, frameHeight), { flag: 'wx' });
    return { ...info, ...frame.stats, points: frame.points, out: resolve(v.out) };
  }
  const start = tick(v.start),
    end = tick(v.end),
    seats = v.seat ? [v.seat] : scene.views.map((s) => s.id);
  if (start >= end || (end - start) * seats.length > 600) throw Error('范围须递增，最多 600 席帧');
  const rows: ReturnType<typeof renderShow>['stats'][] = [];
  const summary = seats.map((id) => {
    const frames = Array.from(
      { length: end - start },
      (_, i) => renderShow(scene, id, start + i).stats,
    );
    rows.push(...frames);
    return {
      id,
      peakPoints: Math.max(...frames.map((f) => f.active)),
      peakOverlapPx: Math.max(...frames.map((f) => f.overlapPx)),
      peakWork: Math.max(...frames.map((f) => f.work)),
      blockedFrames: frames.filter(
        (f) => f.screen && f.screen.solidBlockedPx + f.screen.frontDotPx > 0,
      ).length,
      minVisible: show.screen
        ? Math.min(...frames.map((f) => f.screen.visibleFraction ?? 0))
        : null,
    };
  });
  return { ...info, summary, rows };
}
