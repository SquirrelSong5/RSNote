import { blockDrawing } from './mode-guide.ts';
﻿import { esc, ic } from './dom.js';

export type Receipt = { version?: string; files: string[] };
export type Construction = {
  version?: string;
  pack: boolean;
  heads: number;
  issues: string[];
};
export type Facts = {
  hasNotes: boolean;
  tracks: number;
  groups: number;
  marks: number;
  ref?: object;
  lyrics?: object;
  shift: number;
  mode: string;
  voice: number;
  history?: object;
  selected: string;
  build?: Construction;
  receipt?: Receipt;
};
export type Lesson = { id: string; label: string; group: string; detail: string };
// Main-line lessons come first; ids stay the same so saved progress keeps working.
export const lessons: Lesson[] = [
  { id: 'ref', label: '对照原曲听听像不像', group: '还原一首曲子', detail: '载入原曲，一起听并对齐起点' },
  { id: 'health', label: '找出不像的地方', group: '还原一首曲子', detail: '打开音乐体检，跳到问题处' },
  { id: 'build', label: '放进游戏', group: '还原一首曲子', detail: '试听游戏效果，导出交付包' },
  { id: 'cli', label: '让 AI 帮我编曲或扒谱', group: '让 AI 帮忙', detail: '看看提示词示例，再选你的 AI 助手' },
  { id: 'voice', label: '换个乐器听听', group: '改得更像', detail: '先试听，再决定是否更换整轨' },
  { id: 'first', label: '补几个音', group: '改得更像', detail: '琴键、落音、播放' },
  { id: 'track', label: '加一条伴奏轨', group: '改得更像', detail: '选择乐器，在同一组里添加' },
  { id: 'group', label: '把音轨按声部分组', group: '整理工程', detail: '在当前分组下新建' },
  { id: 'mark', label: '给乐段留个标记', group: '整理工程', detail: '在时间尺上标出位置' },
  { id: 'lyrics', label: '让歌词跟着时间走', group: '整理工程', detail: '载入 LRC 并定位到一句' },
  { id: 'quick', label: '随手查常用操作', group: '整理工程', detail: '撤销、保存、框选与快捷键' },
  { id: 'plain', label: '搭一段无需资源包的线路', group: '游戏里的声音', detail: '试建纯原版，核对音域' },
];

export type Step = {
  title: string;
  copy: string | ((facts: Facts) => string);
  target?: string;
  click?: boolean;
  until?: (facts: Facts, before: Facts) => boolean;
  action?: 'write' | 'mark';
  done?: boolean;
  format?: boolean;
  choice?: boolean;
  compare?: 'extended' | 'heads';
};
export const present = (selector: string) => !!document.querySelector(selector);
const control = (
  title: string,
  copy: Step['copy'],
  target: string,
  until?: Step['until'],
): Step => ({ title, copy, target, until, click: !until });
const done = (title: string, copy: Step['copy']): Step => ({ title, copy, done: true });
const dialog = 'dialog[open] ';
const groupAdd = '#trackList [data-a^="groupplus:"]';
const transport = '#transport ';
const reference = '#axis .reference ';
const referenceMenu = reference + '[data-a=referenceOptions]';
const noteSelector = '#grid [data-n]';
const closed = () => !present('dialog[open]');
const details = (label: string, body: string) =>
  '<details><summary>' + ic('down', 14) + esc(label) + '</summary>' + body + '</details>';

export const mixedExplanation = details(
  '游戏原声、借用方块和头颅可以一起用吗？',
  '<p>可以。创作模式选「自动混合」时，原版音域里的音用游戏原声，超出时借用其他方块，仍不够再放头颅。用到借用方块或头颅时，听众要装配套资源包。</p><p>资源包也能换掉原版方块的声音，方块一样不代表声音一样。这里的切换只是预览，点「保存到工程」才会记住，回到乐谱可以撤销。</p>',
);

function bands() {
  return (
    '<div class="guide-bands" aria-label="资源包扩展音域示例">' +
    [
      { pitch: 'C4', base: '泥土', clicks: 6, drawing: blockDrawing('dirt', '泥土') },
      { pitch: 'C7', base: '荧石', clicks: 24, drawing: blockDrawing('glowstone', '荧石') },
    ]
      .map(
        ({ pitch, base, clicks, drawing }) =>
          '<div>' +
          drawing +
          '<span><b>' +
          pitch +
          ' · ' +
          base +
          '</b><small>调 ' +
          clicks +
          ' 次</small></span></div>',
      )
      .join('') +
    '</div>'
  );
}

const targetRange = (name: string) => '#eng-range label:has(input[value="' + name + '"])';
function issueText(facts: Facts) {
  const problem = facts.build?.issues[0];
  return problem ? '<p class="guide-status">' + esc(problem) + '</p>' : '';
}
export const gameSteps: Record<string, Step> = {
  plainChoose: {
    title: '预览无需资源包的线路',
    copy: '点「纯原版」用游戏自带的声音试建。切换只是预览，不会改谱。',
    target: targetRange('vanilla'),
    choice: true,
  },
  choose: {
    title: '想在游戏里听什么声音？',
    copy:
      '先预览再决定。纯原版用游戏自带的声音。音域不够时可以比较资源包扩展音域与头颅独立发声，已有实录则可按需要混用。' +
      mixedExplanation,
    target: ['vanilla', 'extended', 'heads'].map(targetRange).join(','),
    choice: true,
  },
  modernChoose: {
    title: '用当前的创作模式试建',
    target: '#eng-scheme',
    copy: '工程已经选好创作模式，可以直接试听，也可以在「创作模式」里试选别的。想看纯原版、资源包扩展音域和头颅的入门示例，选「保持原设置」。切换只是预览，不会改谱。',
  },
  modernPlain: {
    title: '预览无需资源包的线路',
    target: '#eng-scheme',
    copy: '在「创作模式」里选「纯原版」，或点上方的「只用原声」，只用游戏自带的声音试建。切换只是预览，不会改谱。',
  },
  mixed: {
    title: '试听当前工程的输出',
    target: '#eng-play',
    until: () => present('#eng-play[aria-label=暂停]'),
    copy: (f) =>
      '<p>点亮起的播放键，听游戏里的效果。自动混合优先用游戏原声，再借用方块，必要时放头颅。自定义可以按音轨或音符指定，每个音落在哪里见「调音」。</p>' +
      (f.build?.pack ? '<p>这样建需要配套资源包。不想让听众装资源包，点上方的「只用原声」。</p>' : '') +
      issueText(f) +
      mixedExplanation,
  },
  vanilla: {
    title: '用游戏自带的声音',
    target: '#eng-play',
    until: () => present('#eng-play[aria-label=暂停]'),
    copy: (facts) =>
      '<p>每种原版音色有 25 档。能建造时，点亮起的播放键试听。纯原版交付无需额外声音包。</p>' +
      issueText(facts) +
      mixedExplanation,
  },
  extended: {
    title: '让高音也能用竖琴声',
    target: '#eng-play',
    until: () => present('#eng-play[aria-label=暂停]'),
    compare: 'heads',
    copy: (facts) =>
      '<p><b>同轨竖琴示例</b>　音符盒下面垫的方块决定乐器。示例的 C4 垫泥土，C7 太高，借荧石。配套声音包把荧石原来的电子琴声换成高音竖琴。</p>' +
      bands() +
      '<p><b>当前工程</b>　点亮起的播放键，试听当前设置。在「调音」里查看每个音符垫的方块。</p>' +
      issueText(facts) +
      details(
        '借用荧石会影响什么？',
        '<p>这会多借用一种方块的声音。此示例在 Java 26.1.2 借用了 2 种方块，最多可借 20 种。资源包可能同时换掉荧石和其他被借用方块的声音，世界里同样垫着这些方块的音符盒也会跟着变，关掉这个包就能恢复原声。</p><p>实际借用哪些方块随版本和音域变化。切换只是预览，点「保存到工程」才会记住。</p>',
      ) +
      mixedExplanation,
  },
  heads: {
    title: '让头颅来播放自定义声音',
    target: '#eng-play',
    until: () => present('#eng-play[aria-label=暂停]'),
    compare: 'extended',
    copy: (facts) =>
      '<p>从 Java 1.20 起，音符盒上方的玩家头颅可以配合声音包指定声音，每个头颅占上方一格。下面垫的方块仍能看出是哪种乐器。旧采样可能移调，缺样时会用合成音。</p><p><b>当前工程</b>　点亮起的播放键，试听当前设置。' +
      (facts.build?.heads ? '这次放置 ' + facts.build.heads + ' 个头颅。' : '') +
      '</p>' +
      issueText(facts) +
      mixedExplanation,
  },
  output: control(
    '核对输出试听',
    '「原谱」听当前乐谱和声音片段，「输出试听」模拟游戏里的效果。选「输出试听」后再播放，和游戏里的混音会略有不同。',
    '#eng-listen label:has(input[value=output])',
    () => present('#eng-listen input[value=output]:checked'),
  ),
  tune: control(
    '核对建造与调音',
    '点「调音」看每个音符盒垫的方块和要点几下。现在就可以导出，想记到工程再点「保存到工程」。',
    '#engineering [data-panel=notes]',
  ),
  format: {
    title: '选「交付包」',
    copy: '交付包会把结构和使用说明放在一起，需要资源包时一并附上。在格式菜单里选「交付包」。',
    target: '#eng-format',
    format: true,
  },
  export: control(
    '导出到你选的位置',
    '点「导出」，用保存对话框选择新文件。可取消并停在本步。',
    '#eng-export',
    (f, b) => !!f.receipt && f.receipt !== b.receipt,
  ),
  where: control(
    '在预览中找启动按钮',
    '点「起点」，看启动按钮相对结构原点的坐标。游戏里实际放置整段线路后，从这个按钮启动。',
    '#eng-home',
  ),
  done: done('把交付文件放到哪里', (facts) => deliveryHelp(facts.receipt)),
};

export function deliveryHelp(receipt?: Receipt) {
  const files = receipt?.files ?? [];
  const has = (name: string) => !receipt || files.includes(name);
  const folder = receipt?.version
    ? Number(receipt.version.split('.')[0]) >= 26
      ? 'structure'
      : 'structures'
    : 'structure（26.1 起）或 structures（较早版本）';
  const list = [
    has('structure.nbt')
      ? '<li><code>structure.nbt</code> 放入存档的 <code>generated/rsnote/' +
        folder +
        '</code>，在结构方块用 <code>rsnote:structure</code> 加载并放置。</li>'
      : '',
    has('structure.zip')
      ? '<li>解压 <code>structure.zip</code>，按 <code>offsets.csv</code> 把每片结构放到对应偏移位置。</li>'
      : '',
    has('resources.zip')
      ? '<li>需要自定义声音时，每位听众在客户端「选项 → 资源包」打开资源包文件夹，将 <code>resources.zip</code> 原样放入并启用。</li>'
      : '<li>这一包用游戏原版声音，听众可直接听。</li>',
  ].join('');
  return (
    (receipt
      ? '<p><b>此交付包的文件</b>　' + esc(files.join('、')) + '</p>'
      : '<p>解压交付包，根据里面实际提供的文件操作。</p>') +
    '<ol>' +
    list +
    '<li>按 <code>使用说明.txt</code> 的相对坐标找启动按钮，确保线路在模拟距离内。</li></ol>' +
    details(
      '其他格式与排错',
      (has('music.litematic')
        ? '<p><code>music.litematic</code> 可用 Litematica 加载投影，仍需实际搭建或粘贴线路。</p>'
        : '') +
        (has('performance.zip')
          ? '<p>附加演出包按说明放到存档 <code>datapacks</code>，用同一启动信号同步触发。</p>'
          : '') +
        (has('transparent-heads.zip') ? '<p>要隐藏头颅，启用 <code>transparent-heads.zip</code> 并放在声音包上方。头颅仍占位。</p>' : '') +
        (has('visible-heads.zip') ? '<p>头颅已隐藏，仍占位。要恢复外观，启用 <code>visible-heads.zip</code> 并放在声音包上方。</p>' : '') +
        '<p>没声先查起点、模拟距离和资源包。用了头颅时，还要保留结构里头颅的方块实体数据。编辑器下载的贴图和采样只用于本机预览。</p>',
    )
  );
}

export const routes: Record<string, Step[]> = {
  first: [
    control('先听一个琴音', '点亮起的琴键，或按 Enter。琴键只是试听。', '.pkey[data-midi="60"]'),
    {
      ...control(
        '把这个音写进网格',
        '点琴键右边同一行的亮格。松开后就会在谱面看到彩色音符。需要时可用撤销。',
        '#grid',
        (f) => f.hasNotes,
      ),
      action: 'write',
    },
    control(
      '听听现在的乐谱',
      '点播放，或按空格。只想在这里听，到这一步就可以结束。',
      transport + '[data-a=play]',
      () => present('#transport [data-play=true]'),
    ),
    done(
      '你已走过写音和试听',
      () =>
        '以后从「帮助 → 我想…」单独练习后续操作。' +
        (present('[data-a=playback-plan]')
          ? '点播放键旁的「创作模式」，可以原地对比原谱和游戏效果。'
          : ''),
    ),
  ],
  voice: [
    control(
      '为当前音轨试听另一种声音',
      '点工具栏里的当前音色，打开整轨换音色。',
      transport + '[data-a=brush]',
      () => present('#brush-menu'),
    ),
    control('先点扬声器', '点扬声器只试听，保留乐谱。', dialog + '#brush-menu [data-preview]'),
    control(
      '喜欢就点音色卡片',
      '更换会应用到本轨现有和之后写入的音符。也可跳过这一项。',
      dialog + '#brush-menu [data-voice][aria-pressed=false]',
      (f, b) => closed() && f.history !== b.history,
    ),
    done('已走过试听与换音色', '工具栏显示当前乐器。可以用左上角的撤销恢复整轨原音色。'),
  ],
  track: [
    control('给编曲添一条音轨', '点分组标题旁的「＋」。', groupAdd, () =>
      present('#popup:not([hidden]) [data-a^="inGroup:"]'),
    ),
    control('打开添加音轨', '点菜单里的「添加音轨…」。', '#popup [data-a^="inGroup:"]', () =>
      present('#trackName'),
    ),
    control(
      '选一种乐器',
      '点乐器卡片选择并试听。轨名也可在上方选填。',
      dialog + '[data-sound], ' + dialog + '#trackName',
    ),
    control(
      '添加并写音',
      '确认后新音轨才会写进工程。',
      dialog + 'form:has(#trackName) [type=submit]',
      (f, b) => f.tracks > b.tracks,
    ),
    done('新轨已加入', '轨头高亮显示当前写入轨。可以正常撤销这次添加。'),
  ],
  group: [
    control('把音轨按声部分组', '点分组标题旁的「＋」。', groupAdd, () =>
      present('#popup:not([hidden]) [data-a^="below:"]'),
    ),
    control(
      '在下方新建分组',
      '这个动作会新建分组，并在其中添加一条空轨。',
      '#popup [data-a^="below:"]',
      (f, b) => f.groups > b.groups,
    ),
    done('新分组已建立', '可从新组的「＋」继续添轨，或撤销新建操作。'),
  ],
  mark: [
    {
      ...control(
        '给时间尺上的乐段留个记号',
        '在想标记的位置右键，或用气泡里的按钮在播放头处添加。',
        '#ruler',
        () => present('#new-marker,#popup:not([hidden]) [data-a^="mark:"]'),
      ),
      action: 'mark',
    },
    control('从菜单添加标记', '点「添加标记」，再输入名字。', '#popup [data-a^="mark:"]', () =>
      present('#new-marker'),
    ),
    control(
      '给标记命名',
      '输入段落名并按 Enter 保存。',
      '#new-marker',
      (f, b) => f.marks > b.marks,
    ),
    done('标记已写入这段时间', '时间尺上的标记行显示段落名，音符的时间保持原样。'),
  ],
  ref: [
    control(
      '把参考音频载进乐谱',
      '打开「文件」。已有原曲时也可从原曲轨头进入。',
      '#menus [data-a="menu:0"]',
      () => present('#popup:not([hidden]) [data-a=import]'),
    ),
    control(
      '选一份参考音频',
      '点「导入素材…」，选本地音频。已有同类素材时，软件会先询问是否替换。',
      '#popup [data-a=import]',
      (f, b) => !!f.ref && f.ref !== b.ref,
    ),
    control(
      '打开原曲对齐',
      '点原曲轨头的偏移量，正值推迟，负值提前。',
      reference + '[data-a=shift]',
      () => present('#offset'),
    ),
    control(
      '应用偏移',
      '输入目标刻数并确认。每刻是 0.1 秒。',
      dialog + '#offset, ' + dialog + 'form:has(#offset) [type=submit]',
      () => closed(),
    ),
    control(
      '叠听对齐结果',
      '点「叠听」同时听编曲和原曲。原曲是编辑参考，实体线路演奏写入的音符。',
      transport + '[data-a="mode:mix"]',
      (f) => f.mode === 'mix',
    ),
    done('原曲已可用来对照', '仍可拖动原曲波形或重新输入偏移。'),
  ],
  lyrics: [
    control(
      '找到原曲与歌词入口',
      '从「文件」导入 LRC。已有原曲时，也可以点原曲轨头的更多操作。',
      '#menus [data-a="menu:0"], ' + referenceMenu,
      () => present('#popup:not([hidden]) :is([data-a=import],[data-a=reference])'),
    ),
    control(
      '选择歌词文件',
      '「导入素材…」可直接选 LRC。走「原曲与歌词…」时可单独添加歌词。',
      '#popup :is([data-a=import],[data-a=reference])',
      (f, b) => present('#reference-editor') || f.lyrics !== b.lyrics,
    ),
    control(
      '添加 LRC 后确认导入',
      '选择一份带时间标签的 LRC。再点「导入」，软件会保留未选择的素材。',
      dialog + '[data-pick=lrc], ' + dialog + 'form:has(#reference-editor) [type=submit]',
      (f, b) => f.lyrics !== b.lyrics,
    ),
    control('点一句歌词定位', '点同步歌词行的一句，跳到对应片段。', '.lyric'),
    done('歌词已可按时间查看', '谱面歌词用于对照。要在游戏里显示，需另外配置演出和歌词图层。'),
  ],
  health: [
    control(
      '查查这段乐谱',
      '点左下角「音乐体检」。检查本身不会改谱。',
      'footer [data-a="adapt:health"]',
      () => present('.health-dialog'),
    ),
    control(
      '点一条提醒定位',
      '点报告里的条目可回到相应音符或时间。没有提示时可跳过本步。',
      '.health-dialog button[id^=ad-issue]',
      () => closed(),
    ),
    done('看定位结果', '判断这是不是有意安排的音乐变化。定位和选择音符本身不会改谱。'),
  ],
  quick: [
    control('找到快捷键说明', '打开「帮助」。', '#menus [data-a="menu:3"]', () =>
      present('#popup:not([hidden]) [data-a=help]'),
    ),
    control(
      '打开操作与快捷键',
      '说明里有保存、撤销、时间选区和常用写音操作。',
      '#popup [data-a=help]',
      () => present('.operation-help'),
    ),
    done('快捷键可随时查阅', 'Ctrl+Z 撤销，Ctrl+S 保存。拖时间尺选一段后，可按 L 循环试听。'),
  ],
  cli: [
    control('先打开「帮助」', 'CLI 已随软件安装。要让 AI 了解怎么用它，可以再装 Skill。', '#menus [data-a="menu:3"]', () =>
      present('#popup:not([hidden]) [data-a=patch]'),
    ),
    control('打开「命令行与 Skill」', '写曲、加伴奏选「基础编曲」。听录音写谱、校对已有谱选「扒谱与改编」。', '#popup [data-a=patch]', () =>
      present('#skill-name'),
    ),
    control(
      '试着选「扒谱与改编」',
      '两个 Skill 可以单独用。这里先看看扒谱示例，切换选项不会安装。',
      '#skill-name label:has(input[value=rsnote-transcribe])',
    ),
    done(
      '提示词示例',
      '<div data-guide-prompt></div><p>回到安装页后，选好 AI 助手即可安装 Skill。两项都需要时分别安装，重新打开助手后生效。</p>',
    ),
  ],
};
export const openStructure = control(
  '打开「放进游戏」',
  '点右下角的「放进游戏」。引导沿用你打开的工程、创作模式和游戏版本。',
  '#structure-launch [data-a=engineering]',
  () => present('#engineering'),
);
