import { writeDiagnostics } from '../domain/write-diagnostics.ts';
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { askDesktop } from '../native/desktop-session.ts';
import { serialize } from '../native/storage.js';
import { profile, writeNew } from './workflow.js';
const help = `rsnote desktop [status]   当前窗口、版本、播放头、未保存状态、所选音符与片段、撤销和重做列表
rsnote desktop snapshot --out 副本.rsn [--revision 版本]   导出当前窗口，包含未保存的乐谱
rsnote desktop view --revision 版本 --ops 视图.json  切换视图、选择轨道与区间
  {"page":"write","track":1,"start":0,"end":40,"select":"notes","loop":true,"cursor":0}
  page 可用 write、arrange、fit；select 可用 notes、clips、clear；另有 zoom、fold、followPlayhead
rsnote desktop edit --revision 版本 --ops 编辑.json  对当前乐谱执行编曲操作，保留桌面撤销
rsnote desktop undo|redo --revision 版本  当前窗口撤销或重做
rsnote desktop settings [--ops 偏好.json] 读取或更改设置
  {"theme":"dark","autoDraft":true,"autoUpdate":false,"marks":true,"follow":false,"buildDetails":false,"railWidth":420,"velocityHeight":92,"velocityShown":true}
  buildDetails 对应「视图 → 显示建造细节」，默认打开。railWidth 是轨头宽度（像素，null 恢复默认），
  实际宽度不小于默认宽度、不超过窗口一半。velocityHeight 是写音底部力度栏的高度（44 至 260 像素），
  velocityShown 为 false 时收起力度栏。以上各项都记在用户设置里，所有工程通用。
  另可指定 directory 绝对目录，或 null 恢复默认。更新安装仍需本人在桌面确认。
rsnote desktop shortcuts | guide [--lesson 课程ID]   查看快捷键或引导进度，指定课程时打开
--ops - 从标准输入读取 JSON。需要同一用户配置的运行中桌面端。写入时先读 status，再传 --revision。`;
export async function run(args: string[]) {
  if (args.includes('--help')) return help;
  const {
    positionals,
    values: v,
    tokens,
  } = parseArgs({
    args,
    allowPositionals: true,
    tokens: true,
    options: {
      ops: { type: 'string' },
      out: { type: 'string' },
      revision: { type: 'string' },
      lesson: { type: 'string' },
    },
  });
  const action = positionals[0] ?? 'status';
  const allowed: Record<string, string[]> = {
    status: [],
    snapshot: ['revision', 'out'],
    view: ['revision', 'ops'],
    edit: ['revision', 'ops'],
    undo: ['revision'],
    redo: ['revision'],
    settings: ['ops'],
    shortcuts: [],
    guide: ['lesson'],
  };
  if (
    positionals.length > 1 ||
    !Object.hasOwn(allowed, action) ||
    Object.keys(v).some((k) => !allowed[action].includes(k)) ||
    tokens.filter((t) => t.kind === 'option').length !== Object.keys(v).length
  )
    throw Error('桌面命令或参数无效，请查看 desktop --help');
  if (['view', 'edit', 'undo', 'redo'].includes(action) && !v.revision)
    throw Error('需要 --revision 指定桌面版本');
  if (['view', 'edit'].includes(action) && !v.ops) throw Error('需要 --ops');
  if (action === 'snapshot' && !v.out?.toLowerCase().endsWith('.rsn'))
    throw Error('请指定 --out 新文件.rsn');
  const options =
    v.ops !== undefined
      ? JSON.parse(readFileSync(v.ops === '-' ? 0 : v.ops, 'utf8').replace(/^\uFEFF/, ''))
      : v.lesson
        ? { lesson: v.lesson }
        : {};
  if (
    action === 'settings' &&
    options?.directory != null &&
    typeof options.directory === 'string' &&
    options.directory.trim()
  )
    options.directory = resolve(options.directory);
  const result = await askDesktop(profile, { action, options, revision: v.revision });
  if (action !== 'snapshot') return result;
  return { ...result.status, ...writeNew(v.out, serialize(result.doc), false), ...writeDiagnostics(result.doc.project) };
}
