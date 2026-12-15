import { key, layoutLibrary, publish, readJSON } from '../native/layout-library.ts';
import { LayoutError, readLayoutRule } from '../domain/layout-rule.ts';
import { mapSpatialTracks, readLayoutInput } from './layout-input.ts';
import { editFreeStructure, readFreeStructure, type FreeStructure } from '../domain/free-structure.ts';

const usage = `rsnote layout library list | show 名称
  save|import 名称 规则.json|自由结构.json
  replace 名称 规则.json|自由结构.json 版本摘要
  save-as|rename 名称 新名称
  delete 名称
  export 名称 新文件.json
  map 名称 '[[0,2],"*"]' 新文件.json
轨号从 0 开始。旧规则每区一项，末区 * 接收剩余轨。三维布局用 '{"模块ID":0,"另一模块":"*"}'，* 清除显式轨号。
自由结构用 '{"音符标注名":0}' 映射轨号，* 清除轨号。map 仅写新文件。
更新原布局须提供 list 的 revision。仅限本机，所有操作支持 --json。`;

export function run(args: string[]) {
  const p = args.filter((a) => a !== '--json');
  const [action, name, value, last] = p;
  if (!p.length || (p.length === 1 && action === '--help')) return usage;
  const counts = {
    list: 1,
    show: 2,
    save: 3,
    import: 3,
    replace: 4,
    'save-as': 3,
    rename: 3,
    delete: 2,
    export: 3,
    map: 4,
  };
  if (
    !Object.hasOwn(counts, action) ||
    counts[action] !== p.length ||
    p.some((a) => a.startsWith('--'))
  )
    throw Error(usage);
  try {
    const { revision, entries } = layoutLibrary({ action: 'list' });
    if (action === 'list') return { revision, names: entries.map((e) => e.name) };
    if (action === 'save' || action === 'import' || action === 'replace') {
      const raw = readJSON(value);
      const layout = raw?.format === 'rsnote-structure' ? readFreeStructure(raw) : readLayoutInput(raw);
      const input = 'blocks' in layout ? { structure: layout } : 'modules' in layout ? { spatial: layout } : { rule: layout };
      return {
        revision: layoutLibrary(
          action === 'replace'
            ? { action, name, ...input, revision: last }
            : { action: 'save', name, ...input },
        ).revision,
      };
    }
    const entry = entries.find((e) => key(e.name) === key(name));
    if (!entry) throw Error('未找到布局');
    let layout = entry.structure ?? entry.spatial ?? entry.rule;
    if (action === 'show') return layout;
    if (action === 'rename' || action === 'save-as' || action === 'delete')
      return { revision: layoutLibrary({ action, name, target: value, revision }).revision };
    if (action === 'map') {
      const groups = JSON.parse(value);
      if ('blocks' in layout) layout = mapStructureTracks(layout, groups);
      else if ('modules' in layout) layout = mapSpatialTracks(layout, groups);
      else {
        const rule = layout;
        if (!Array.isArray(groups) || groups.length !== rule.zones.length)
          throw Error('每个分区须提供一个轨道列表，末区为 *');
        layout = readLayoutRule({
          ...rule,
          zones: rule.zones.map((zone, i) => ({ ...zone, tracks: groups[i] })),
        });
      }
    }
    const path = action === 'map' ? last : value;
    if (!/\.json$/i.test(path)) throw Error('布局导出需要 .json 文件名');
    publish(path, JSON.stringify(layout, null, 2) + '\n');
    return { path };
  } catch (e) {
    if (e instanceof LayoutError)
      throw new LayoutError(e.code, e.path, [e.code, e.path, e.message].join(' · '));
    throw e;
  }
}

function mapStructureTracks(structure: FreeStructure, mapping: unknown) {
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping))
    throw new LayoutError('track', '$.mapping', '映射需要以音符标注名为键的 JSON 对象');
  const tracks = new Map(Object.entries(mapping));
  const ports = (structure.ports ?? []).map((port) => {
    if (port.kind !== 'note' || !tracks.has(port.name)) return port;
    const { track, ...other } = port;
    const next = tracks.get(port.name);
    tracks.delete(port.name);
    return next === '*' ? other : { ...other, track: next };
  });
  if (tracks.size) throw new LayoutError('track', '$.mapping.' + tracks.keys().next().value, '映射需要音符标注名');
  return editFreeStructure(structure, [{ op: 'ports', ports }]);
}
