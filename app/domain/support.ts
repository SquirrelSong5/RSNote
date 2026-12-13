import releases from './releases.json' with { type: 'json' };

// Reviewed Java conductors only. A block must also hold dust, a floor button,
// a repeater and the sand instrument base. See docs/support-blocks.md.
const dataVersions = {
  '1.14': 2586,
  '1.15': 2586,
  '1.16': 2586,
  '1.17': 2724,
  '1.19': 3105,
  '1.20': 3463,
  '1.21': 3953,
  '1.21.4': 4189,
  '26.2': 4903,
  '26.3': 5023,
  '26.4': 5136,
};
type Since = keyof typeof dataVersions;
type Support = {
  id: string;
  name: string;
  category: string;
  since: Since;
  props: Record<string, string>;
  faces: string[];
};
const entries: Support[] = [];
const vertical = { axis: 'y' },
  north = { facing: 'north' };
function add(
  category: string,
  since: Since,
  id: string,
  name: string,
  side = id,
  top = side,
  props: Record<string, string> = {},
  front = side,
) {
  entries.push({ id, name, category, since, props, faces: [side, top, front] });
}
function cubes(category: string, since: Since, items: Record<string, string>) {
  for (const [id, name] of Object.entries(items)) add(category, since, id, name);
}
const stone = '石材',
  brick = '砖瓦',
  wood = '木材',
  ore = '矿物',
  natural = '自然',
  other = '装饰';
cubes(stone, '1.14', {
  stone: '石头',
  smooth_stone: '平滑石头',
  cobblestone: '圆石',
  stone_bricks: '石砖',
  bricks: '红砖块',
  polished_andesite: '磨制安山岩',
  andesite: '安山岩',
  granite: '花岗岩',
  polished_granite: '磨制花岗岩',
  diorite: '闪长岩',
  polished_diorite: '磨制闪长岩',
  mossy_cobblestone: '苔石',
  obsidian: '黑曜石',
  bedrock: '基岩',
  end_stone: '末地石',
  netherrack: '下界岩',
  prismarine: '海晶石',
  dark_prismarine: '暗海晶石',
  purpur_block: '紫珀块',
});
cubes(stone, '1.16', {
  crying_obsidian: '哭泣的黑曜石',
  polished_blackstone: '磨制黑石',
  gilded_blackstone: '镶金黑石',
});
add(stone, '1.16', 'blackstone', '黑石', 'blackstone', 'blackstone_top');
for (const [id, name] of Object.entries({ basalt: '玄武岩', polished_basalt: '磨制玄武岩' }))
  add(stone, '1.16', id, name, id + '_side', id + '_top', vertical);
cubes(stone, '1.17', {
  cobbled_deepslate: '深板岩圆石',
  polished_deepslate: '磨制深板岩',
  chiseled_deepslate: '雕纹深板岩',
  calcite: '方解石',
  smooth_basalt: '平滑玄武岩',
  dripstone_block: '滴水石块',
  tuff: '凝灰岩',
});
add(stone, '1.17', 'deepslate', '深板岩', 'deepslate', 'deepslate_top', vertical);
cubes(stone, '1.21', { polished_tuff: '磨制凝灰岩' });
for (const [id, name] of Object.entries({
  chiseled_tuff: '雕纹凝灰岩',
  chiseled_tuff_bricks: '雕纹凝灰岩砖',
}))
  add(stone, '1.21', id, name, id, id + '_top');
for (const [id, name] of Object.entries({ sulfur: '硫黄', cinnabar: '朱砂' })) {
  add(stone, '26.2', id, name);
  add(stone, '26.2', 'polished_' + id, '磨制' + name);
  add(stone, '26.2', 'chiseled_' + id, '雕纹' + name);
  add(brick, '26.2', id + '_bricks', name + '砖');
}
cubes(stone, '26.4', {
  polished_calcite: '磨制方解石',
  chiseled_soulshale: '雕纹灵魂页岩',
  chiseled_packed_ice: '雕纹浮冰',
});
add(
  stone,
  '26.4',
  'calcite_pillar',
  '方解石柱',
  'calcite_pillar_side',
  'calcite_pillar_top',
  vertical,
);
cubes(brick, '1.14', {
  mossy_stone_bricks: '苔石砖',
  cracked_stone_bricks: '裂纹石砖',
  chiseled_stone_bricks: '雕纹石砖',
  nether_bricks: '下界砖块',
  red_nether_bricks: '红色下界砖块',
  end_stone_bricks: '末地石砖',
  prismarine_bricks: '海晶石砖',
});
cubes(brick, '1.16', {
  quartz_bricks: '石英砖',
  polished_blackstone_bricks: '磨制黑石砖',
  cracked_polished_blackstone_bricks: '裂纹磨制黑石砖',
  chiseled_polished_blackstone: '雕纹磨制黑石',
  cracked_nether_bricks: '裂纹下界砖块',
  chiseled_nether_bricks: '雕纹下界砖块',
});
cubes(brick, '1.17', {
  deepslate_bricks: '深板岩砖',
  cracked_deepslate_bricks: '裂纹深板岩砖',
  deepslate_tiles: '深板岩瓦',
  cracked_deepslate_tiles: '裂纹深板岩瓦',
});
cubes(brick, '1.19', { mud_bricks: '泥砖' });
cubes(brick, '1.21', { tuff_bricks: '凝灰岩砖' });
cubes(brick, '1.21.4', { resin_bricks: '树脂砖块', chiseled_resin_bricks: '雕纹树脂砖块' });
cubes(brick, '26.4', {
  polished_calcite_bricks: '磨制方解石砖',
  packed_ice_bricks: '浮冰砖',
  snow_bricks: '雪砖',
});
for (const [id, name] of Object.entries({ sandstone: '砂岩', red_sandstone: '红砂岩' })) {
  for (const [prefix, style] of Object.entries({
    '': '',
    cut_: '切制',
    chiseled_: '雕纹',
    smooth_: '平滑',
  }))
    add(
      stone,
      '1.14',
      prefix + id,
      style + name,
      prefix === 'smooth_' ? id + '_top' : prefix + id,
      id + '_top',
    );
}
for (const [id, name] of Object.entries({
  oak: '橡木',
  spruce: '云杉',
  birch: '白桦',
  jungle: '丛林',
  acacia: '金合欢',
  dark_oak: '深色橡木',
  mangrove: '红树',
  cherry: '樱花',
  pale_oak: '苍白橡木',
  poplar: '杨木',
  crimson: '绯红',
  warped: '诡异',
})) {
  const fungus = id === 'crimson' || id === 'warped';
  const since: Since = fungus
    ? '1.16'
    : id === 'mangrove'
      ? '1.19'
      : id === 'cherry'
        ? '1.20'
        : id === 'pale_oak'
          ? '1.21.4'
          : id === 'poplar'
            ? '26.3'
            : '1.14';
  add(wood, since, id + '_planks', name + '木板');
  for (const prefix of ['', 'stripped_']) {
    const stem = prefix + id + (fungus ? '_stem' : '_log'),
      title = (prefix ? '去皮' : '') + name;
    add(wood, since, stem, title + (fungus ? '菌柄' : '原木'), stem, stem + '_top', vertical);
    add(
      wood,
      since,
      prefix + id + (fungus ? '_hyphae' : '_wood'),
      title + (fungus ? '菌核' : name.endsWith('木') ? '' : '木'),
      stem,
      stem,
      vertical,
    );
  }
}
cubes(wood, '1.20', { bamboo_planks: '竹板', bamboo_mosaic: '竹马赛克' });
for (const [id, name] of Object.entries({
  bamboo_block: '竹块',
  stripped_bamboo_block: '去皮竹块',
}))
  add(wood, '1.20', id, name, id, id + '_top', vertical);
for (const [color, name] of Object.entries({
  white: '白',
  light_gray: '淡灰',
  gray: '灰',
  black: '黑',
  brown: '棕',
  red: '红',
  orange: '橙',
  yellow: '黄',
  lime: '黄绿',
  green: '绿',
  cyan: '青',
  light_blue: '淡蓝',
  blue: '蓝',
  purple: '紫',
  magenta: '品红',
  pink: '粉红',
})) {
  for (const [material, category] of Object.entries({
    concrete: '混凝土',
    wool: '羊毛',
    terracotta: '陶瓦',
    glazed_terracotta: '带釉陶瓦',
  })) {
    const id = color + '_' + material;
    add(
      category,
      '1.14',
      id,
      name + '色' + category,
      id,
      id,
      material === 'glazed_terracotta' ? north : {},
    );
  }
}
add('陶瓦', '1.14', 'terracotta', '陶瓦');
cubes(ore, '1.14', {
  coal_block: '煤炭块',
  iron_block: '铁块',
  gold_block: '金块',
  diamond_block: '钻石块',
  emerald_block: '绿宝石块',
  lapis_block: '青金石块',
  nether_quartz_ore: '下界石英矿石',
});
cubes(ore, '1.16', { netherite_block: '下界合金块', nether_gold_ore: '下界金矿石' });
add(ore, '1.16', 'ancient_debris', '远古残骸', 'ancient_debris_side', 'ancient_debris_top');
cubes(ore, '1.17', {
  raw_copper_block: '粗铜块',
  raw_iron_block: '粗铁块',
  raw_gold_block: '粗金块',
  amethyst_block: '紫水晶块',
});
for (const [id, name] of Object.entries({
  coal: '煤',
  iron: '铁',
  gold: '金',
  copper: '铜',
  diamond: '钻石',
  emerald: '绿宝石',
  lapis: '青金石',
  redstone: '红石',
})) {
  for (const prefix of ['', 'deepslate_']) {
    const block = prefix + id + '_ore';
    add(
      ore,
      prefix || id === 'copper' ? '1.17' : '1.14',
      block,
      (prefix ? '深层' : '') + name + '矿石',
      block,
      block,
      id === 'redstone' ? { lit: 'false' } : {},
    );
  }
}
// Wax locks the oxidation stage. Fully oxidized blocks are stable as well.
for (const [stage, title] of Object.entries({
  '': '',
  exposed_: '斑驳',
  weathered_: '锈蚀',
  oxidized_: '氧化',
})) {
  for (const [cut, style] of Object.entries({ '': '', cut_: '切制', chiseled_: '雕纹' })) {
    const texture = stage + cut + (!stage && !cut ? 'copper_block' : 'copper');
    const since = cut === 'chiseled_' ? '1.21' : '1.17';
    add(ore, since, 'waxed_' + texture, '涂蜡的' + title + style + '铜块', texture);
    if (stage === 'oxidized_') add(ore, since, texture, title + '的' + style + '铜块');
  }
}
cubes(natural, '1.14', {
  dirt: '泥土',
  coarse_dirt: '砂土',
  clay: '黏土块',
  packed_ice: '浮冰',
  blue_ice: '蓝冰',
  sponge: '海绵',
  wet_sponge: '湿海绵',
  slime_block: '黏液块',
  nether_wart_block: '下界疣块',
});
add(natural, '1.14', 'dried_kelp_block', '干海带块', 'dried_kelp_side', 'dried_kelp_top');
add(natural, '1.14', 'snow_block', '雪块', 'snow');
add(natural, '1.14', 'magma_block', '岩浆块', 'magma');
for (const [id, name] of Object.entries({
  tube: '管',
  brain: '脑纹',
  bubble: '气泡',
  fire: '火',
  horn: '鹿角',
}))
  add(natural, '1.14', 'dead_' + id + '_coral_block', '失活的' + name + '珊瑚块');
for (const [id, name] of Object.entries({ melon: '西瓜', pumpkin: '南瓜' }))
  add(natural, '1.14', id, name, id + '_side', id + '_top');
cubes(natural, '1.15', { honeycomb_block: '蜜脾块' });
cubes(natural, '1.16', {
  soul_soil: '灵魂土',
  warped_wart_block: '诡异疣块',
  shroomlight: '菌光体',
});
cubes(natural, '1.17', { rooted_dirt: '缠根泥土', moss_block: '苔藓块' });
cubes(natural, '1.19', { packed_mud: '泥坯', sculk: '幽匿块' });
add(
  natural,
  '1.19',
  'muddy_mangrove_roots',
  '沾泥的红树根',
  'muddy_mangrove_roots_side',
  'muddy_mangrove_roots_top',
  vertical,
);
cubes(natural, '1.21.4', { resin_block: '树脂块', pale_moss_block: '苍白苔藓块' });
for (const [id, name] of Object.entries({
  bone_block: '骨块',
  hay_block: '干草捆',
  quartz_pillar: '石英柱',
  purpur_pillar: '紫珀柱',
}))
  add(other, '1.14', id, name, id.includes('pillar') ? id : id + '_side', id + '_top', vertical);
add(other, '1.14', 'bookshelf', '书架', 'bookshelf', 'oak_planks');
add(other, '1.14', 'quartz_block', '石英块', 'quartz_block_side', 'quartz_block_top');
add(
  other,
  '1.14',
  'chiseled_quartz_block',
  '雕纹石英块',
  'chiseled_quartz_block',
  'chiseled_quartz_block_top',
);
add(other, '1.14', 'smooth_quartz', '平滑石英块', 'quartz_block_bottom');
add(other, '1.16', 'lodestone', '磁石', 'lodestone_side', 'lodestone_top');
for (const [id, name] of Object.entries({
  ochre_froglight: '赭黄蛙明灯',
  verdant_froglight: '青翠蛙明灯',
  pearlescent_froglight: '珠光蛙明灯',
}))
  add(other, '1.19', id, name, id + '_side', id + '_top', vertical);
add(natural, '1.14', 'podzol', '灰化土', 'podzol_side', 'podzol_top', { snowy: 'false' });
add(natural, '1.19', 'mangrove_roots', '红树根', 'mangrove_roots_side', 'mangrove_roots_top', {
  waterlogged: 'false',
});
add(
  stone,
  '1.19',
  'reinforced_deepslate',
  '强化深板岩',
  'reinforced_deepslate_side',
  'reinforced_deepslate_top',
);
add(other, '1.14', 'loom', '织布机', 'loom_side', 'loom_top', north, 'loom_front');
// Mojang renamed the two older pillar side textures in Java 26.2.
export function supportFaces(item: Support, game: string) {
  if (
    (item.id === 'quartz_pillar' || item.id === 'purpur_pillar') &&
    releases.indexOf(game) >= 0 &&
    releases.indexOf(game) <= releases.indexOf('26.2')
  )
    return [item.id + '_side', item.id + '_top', item.id + '_side'];
  return item.faces;
}
export const supportCatalog: readonly Support[] = entries;
export const supportBlocks: readonly string[] = Object.freeze(entries.map((b) => b.id));
export const supportById = new Map(entries.map((b) => [b.id, b]));
export function supportError(id: string, game?: string) {
  const item = supportById.get(id);
  if (!item) return '不支持的支撑方块。';
  const index = releases.indexOf(game);
  if (item.since !== '1.14' && (index < 0 || index > releases.indexOf(item.since)))
    return item.name + '需要 Java ' + item.since + ' 或更新的受支持正式版，请重新选择支撑方块。';
  return '';
}
export const supportsFor = (game?: string) => entries.filter((b) => !supportError(b.id, game));
export const supportDataVersion = (id: string) => dataVersions[supportById.get(id)?.since] ?? 2586;
