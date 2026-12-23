export type Receipt = { version?: string; files: string[] };

/** 导出后要动手的两步：放到哪、按哪个按钮。 */
export function deliveryHelp(receipt?: Receipt) {
  const files = receipt?.files ?? [];
  const has = (name: string) => files.includes(name);
  // Players see a place in their save. The exact folder is on hover and focus.
  const folder = Number(receipt?.version?.split('.')[0]) >= 26
    ? 'generated/rsnote/structure' : 'generated/rsnote/structures';
  const place = (text: string) =>
    '<span class="save-folder" tabindex="0" data-tip="存档里的 ' + folder + '">' + text + '</span>';
  return '<ol><li>解压后，' +
    (has('structure.zip')
      ? '再解压 <code>structure.zip</code>，把里面的结构放进' + place('存档的结构文件夹') + '，按 <code>offsets.csv</code> 的位置逐块加载。'
      : '把 <code>structure.nbt</code> 放进' + place('存档的结构文件夹') + '，用结构方块加载 <code>rsnote:structure</code>。') +
    (has('resources.zip') ? '把 <code>resources.zip</code> 放进游戏的资源包文件夹并启用。' : '') +
    (has('performance.zip') ? '声音片段和演出按「使用说明」打开。' : '') +
    '</li><li>按线路起点的按钮播放。走远了听不到，就调大游戏的模拟距离。</li></ol>';
}
