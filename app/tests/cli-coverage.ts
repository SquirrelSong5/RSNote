// CLI 同步验收登记表。功能改动后由 cli-coverage.test.ts 静态读取命令表、界面导入和 IPC 通道，
// 再逐条实际运行命令。新增能力必须在这里登记 CLI 入口或写明仅界面的理由，否则测试失败。
import ts from 'typescript';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

// 每个命令表所在文件、变量名和对应帮助。module 为空表示顶层命令。
export const tables = [
  { module: '', file: 'cli/workflow.js', table: 'commands', help: ['--help'] },
  { module: 'build', file: 'cli/build.ts', table: 'commands', help: ['build', '--help'] },
  { module: 'adapt', file: 'cli/adapt.ts', table: 'actions', help: ['adapt', '--help'] },
  { module: 'samples', file: 'cli/samples.ts', table: 'options', help: ['samples', '--help'] },
  { module: 'cues', file: 'cli/cues.ts', table: 'flags', help: ['cues', '--help'] },
  { module: 'community', file: 'cli/community.ts', table: 'flags', help: ['community', '--help'] },
  { module: 'layout', file: 'cli/layout.ts', table: 'allowed', help: ['layout', '--help'] },
  {
    module: 'layout library',
    file: 'cli/layout-library.ts',
    table: 'counts',
    help: ['layout', 'library', '--help'],
  },
  { module: 'show', file: 'cli/show.ts', table: 'allowed', help: ['show', '--help'] },
  { module: 'stage', file: 'cli/stage.ts', table: 'allowed', help: ['stage', '--help'] },
  { module: 'timing', file: 'cli/timing.ts', table: 'commands', help: ['timing', '--help'] },
  { module: 'structure', file: 'cli/structure.ts', table: 'commands', help: ['structure', '--help'] },
];
// 不经命令表分派的入口，由 main.js 或模块自身处理。
export const directCommands = [
  'projects list',
  'projects add',
  'projects draft',
  'projects forget',
  'projects removed',
  'projects restore',
  'projects history',
  'assets cache',
  'assets list',
  'assets use',
  'voices',
  'feedback',
  'desktop',
  'skill read',
  'skill status',
  'skill install',
  'skill update',
  'stems',
];
// main.js modules 表中已不再提供能力、只返回迁移提示的模块。
export const retiredModules = { optimize: 'build plan 与 build materials 取代' };

// 有意不在本测试中执行的子命令。必须说明原因和替代验证位置。
export const unprobed: Record<string, string> = {
  'assets list': '需联网查询正式版，离线回归不访问网络',
  'assets cache': '需联网下载客户端资源，离线回归不访问网络',
  'samples cache': '需联网下载公共录音，见 tests/support-download.ts 与公共音色专项',
  'samples fetch': '离线探针核对 --from 缺失和无产物。成功打包需要民族实录台账核验过的原始取次，见 docs/民族乐器实录.md',
  'community collect': '需远程连接，见 tests/community.test.ts 本机回环服务器',
  'community publish': '需远程连接，见 tests/community.test.ts 本机回环服务器',
};

// 成功路径使用外部发行原档。离线同步验收必须实际通过这些错误与输出保护探针。
export const guardedCommands: Record<string, readonly RegExp[]> = {
  'samples prepare-meta-piano': [/MIDI.*21–108/, /原版 Meta Piano WAV ZIP/, /已存在/],
};

// 界面使用但 CLI 依赖图未引用的 domain/native 导出。键为 文件#导出名。
export const uiOnly: Record<string, string> = {
  'domain/adapt.ts#View': '类型',
  'domain/adapt.ts#precise': '绘制起音残差，导出与试听已在 adapt 和 export 内计入',
  'domain/community.ts#Credit': '类型',
  'domain/feedback.ts#FeedbackKind': '类型',
  'domain/community.ts#Note': '类型',
  'domain/community.ts#ancestry': '界面署名链显示，community show 返回完整 community 元数据',
  'domain/loudness.ts#VelocityKind': '类型',
  'domain/loudness.ts#velocityKinds': '力度栏判断一个音能不能调力度，CLI 的 export、build 用同一模块的 loudness 决定响度',
  'domain/materials.ts#Part': '类型',
  'domain/pack-need.ts#packNeed': 'CLI 经 packReport 返回同一判定：inspect 和 build 各子命令的 pack 字段，探针见 tests/pack-need.test.ts',
  'domain/playback-gain.ts#auditionGain': '界面单音预听，CLI 的 export、play 用同一模块的 playbackGains',
  'domain/range-selection.js#alignRange': '框选吸附，CLI 用 --start/--end 直接给范围',
  'domain/range-selection.js#rangeSelection': '框选手势，CLI 用 --track/--start/--end',
  'domain/range-selection.js#trialTransform': '打开旧版单轨修改建议，CLI 用 propose/apply',
  'domain/recording-layers.ts#RecordingRequest': '类型',
  'domain/recording-layers.ts#articulationLabel': '奏法中文名，CLI 的缺录音 message 已用同一函数生成',
  'domain/sample.js#sampleTicks': '开始页展示动画',
  'domain/score.js#clock': '列表时间 0:12 的显示格式，CLI 返回刻 t',
  'domain/score.js#base': '音色底座显示，voices 返回 block',
  'domain/score.js#durationNames': '时值菜单文案',
  'domain/score.js#free': '拖放避让，edit 操作由调用方给出目标位置',
  'domain/score.js#hits': '界面逐音预听，triggers 返回同一触发',
  'domain/score.js#oct': '导入预览八度标签',
  'domain/score.js#pad': '时间格式化文案',
  'domain/score.js#tailText': '音符时值文案',
  'domain/show.ts#LayerOp': '类型',
  'domain/show.ts#showPreviewEnd': '演出预览时间轴长度，show review 由调用方给出范围',
  'domain/sound-plan.ts#TrackBand': '类型',
  'domain/sound-plan.ts#headSince': '头颅版本提示，build diagnose 返回版本问题',
  'domain/stage.ts#StageInput': '类型',
  'domain/stage.ts#StageKind': '类型',
  'domain/stage.ts#stageKinds': '菜单文案，stage --help 列出同一类型',
  'domain/stems.ts#Stems': '类型',
  'domain/stems.ts#stemLimit': '界面提示，stems 命令内部执行同一上限',
  'domain/transport.js#transport': '界面播放头时钟，CLI 不提供播放器',
  'native/asset-transfer.ts#AssetProgress': '类型',
  'native/asset-transfer.ts#Report': '类型',
  'native/desktop-session.ts#desktopInbox': '桌面窗口接收端，对应 CLI askDesktop，tests/desktop-session.ts 使用实际 Electron 与命令行验证。',
  'native/cli-activity.ts#readCliActivity': '桌面端按已打开文件筛选 CLI 通知。tests/cli-activity.test.ts 用真实 CLI 进程验证读写双方。',
  'native/layout-library.ts#Request': '类型',
  'native/sample-cache.ts#DownloadStatus': '类型',
  'native/samples.ts#cacheSample': '桌面 IPC 包装，CLI 直接调用 native/sample-cache.ts',
  'native/samples.ts#sampleStatus': '桌面 IPC 包装，CLI 直接调用 native/sample-cache.ts',
  'native/skills.js#readSkill': '设置页预览 Skill 文本，skill status 返回路径',
  'native/updates.js#Updates': '桌面自动更新，CLI 随安装包更新',
};

// preload 暴露的每个 IPC 通道对应的 CLI 入口，或仅桌面的理由。
export const channels: Record<string, string> = {
  textures: 'assets status 版本、build preview',
  zip: 'build export 分片 ZIP、build bundle',
  'circuit-pack': 'build pack、build bundle，含 --hide-heads 主包透明贴图及交付包恢复覆盖层',
  'layout-library': 'layout library',
  sample: 'samples status、samples cache',
  community: 'community',
  repository: '仅桌面：打开项目主页',
  feedback: 'feedback 生成同一份反馈内容和 GitHub 链接，--log 附出错记录。命令行失败自动记入同一份记录',
  preferences: 'desktop settings，资源来源用 assets use',
  remember: 'projects add',
  locate: 'projects list 返回 path',
  assets: 'assets list、assets cache、assets use',
  skill: 'skill status、skill install（含更新未改动的旧版）、skill update',
  media: 'assets status 版本',
  draft: 'projects draft',
  read: 'recover',
  reveal: '仅桌面：在文件管理器中显示',
  forget: 'projects forget / restore',
  discard: 'projects history 取回丢弃前的自动备份；文件内容用 inspect 读取',
  history: 'projects history 列出，--entry --out 取出为新文件',
  'desktop-session': 'desktop 读活动工程和未保存快照、设置、选区及撤销，tests/desktop-session.ts 实测 desktop-request 通知',
  'cli-version': 'edit --out、apply 和 import --into 生成的同源版本，tests/cli-versions.ts 验证跟随与原件隔离',
  'cli-activity': '仅桌面：显示当前文件的 CLI 活动，真实命令与跨进程探针见 tests/cli-activity-ui.ts',
  changes: '仅桌面：外部修改提示，CLI 用 --revision 检测',
  accept: '仅桌面：外部修改提示，CLI 用 --revision 检测',
  recent: 'projects list，new 新建后桌面打开见 tests/desktop-session.ts',
  save: 'edit、apply 等的 --out 或 --in-place',
  output: 'export、build export、stage export 等的 --out',
};

type Value = string | number | Value[];
function literal(node: ts.Node, consts: Map<string, ts.Expression>): Value[] {
  if (ts.isAsExpression(node) && node.type.getText() === 'const')
    return literal(node.expression, consts);
  if (ts.isArrayLiteralExpression(node))
    return node.elements.flatMap((e) =>
      ts.isSpreadElement(e) ? literal(resolveId(e.expression, consts), consts) : [one(e, consts)],
    );
  if (ts.isStringLiteral(node)) return node.text ? node.text.split(' ') : [];
  return [one(node, consts)];
}
function one(node: ts.Node, consts: Map<string, ts.Expression>): Value {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isNumericLiteral(node)) return +node.text;
  if (ts.isIdentifier(node)) return literal(resolveId(node, consts), consts);
  if (ts.isArrayLiteralExpression(node)) return literal(node, consts);
  throw Error('无法静态读取 ' + node.getText());
}
function resolveId(node: ts.Node, consts: Map<string, ts.Expression>): ts.Expression {
  if (!ts.isIdentifier(node)) return node as ts.Expression;
  const init = consts.get(node.text);
  if (!init) throw Error('找不到常量 ' + node.text);
  return init;
}
// 读取命令表：对象字面量或 new Map([[名称, 选项]])，值可含展开的常量数组。
export function readTable(file: string, table: string): Map<string, string[]> {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const consts = new Map<string, ts.Expression>();
  const visit = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer)
      if (!consts.has(n.name.text)) consts.set(n.name.text, n.initializer);
    n.forEachChild(visit);
  };
  visit(src);
  const init = consts.get(table);
  if (!init) throw Error(file + ' 缺少命令表 ' + table);
  const result = new Map<string, string[]>();
  const add = (name: string, value: ts.Node | undefined) =>
    result.set(
      name,
      (value ? literal(value, consts) : [])
        .flat(Infinity as 1)
        .filter((x): x is string => typeof x === 'string'),
    );
  if (ts.isObjectLiteralExpression(init)) {
    for (const p of init.properties) {
      if (!ts.isPropertyAssignment(p)) throw Error(file + ' 命令表含非常量属性');
      const name = ts.isStringLiteral(p.name) ? p.name.text : p.name.getText();
      add(name, p.initializer);
    }
  } else if (ts.isNewExpression(init) && init.arguments?.[0] && ts.isArrayLiteralExpression(init.arguments[0])) {
    for (const pair of init.arguments[0].elements) {
      if (!ts.isArrayLiteralExpression(pair)) throw Error(file + ' Map 项不是数组');
      add(one(pair.elements[0], consts) as string, pair.elements[1]);
    }
  } else throw Error(file + ' 的 ' + table + ' 不是对象或 Map');
  return result;
}
// main.js 中按需加载的子命令模块。
export function lazyModules(): string[] {
  const src = ts.createSourceFile('m', readFileSync('cli/main.js', 'utf8'), ts.ScriptTarget.Latest, true);
  const names: string[] = [];
  const visit = (n: ts.Node) => {
    if (
      ts.isVariableDeclaration(n) &&
      n.name.getText() === 'modules' &&
      n.initializer &&
      ts.isObjectLiteralExpression(n.initializer)
    )
      for (const p of n.initializer.properties) names.push(p.name!.getText().replace(/'/g, ''));
    n.forEachChild(visit);
  };
  visit(src);
  return names;
}

// 界面和桌面主进程引用的 domain/native 导出，与 CLI 实际依赖图对比。
export function importsOf(file: string) {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const out: [string, string[]][] = [];
  src.forEachChild((n) => {
    if (!ts.isImportDeclaration(n) || !n.importClause) return;
    const spec = (n.moduleSpecifier as ts.StringLiteral).text;
    if (!spec.startsWith('.')) return;
    const target = relative(process.cwd(), resolve(dirname(file), spec)).split('\\').join('/');
    const names: string[] = [];
    const c = n.importClause;
    if (c.name) names.push('default');
    if (c.namedBindings)
      if (ts.isNamespaceImport(c.namedBindings)) names.push('*');
      else for (const e of c.namedBindings.elements) names.push((e.propertyName ?? e.name).text);
    out.push([target, names]);
  });
  return out;
}
export function uiFiles() {
  return readdirSync('ui')
    .filter((f) => /\.[jt]s$/.test(f) && !f.endsWith('.d.ts'))
    .map((f) => 'ui/' + f)
    .concat(['native/main.js']);
}
export function preloadChannels() {
  const text = readFileSync('native/preload.cjs', 'utf8');
  return [...text.matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map((m) => m[1]);
}

// 写入回执中不发声的音符总数，按轨汇总后求和。
export const silentCount = (d?: { silent?: { notes: number }[] }) =>
  (d?.silent ?? []).reduce((sum, row) => sum + row.notes, 0);
