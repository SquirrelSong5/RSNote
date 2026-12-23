import { deliveryHelp, type Receipt } from './delivery-help.ts';

export type Construction = {
  pack: boolean;
  /** 游戏里不响的音数。 */
  silent: number;
};
export type Facts = {
  hasNotes: boolean;
  history?: object;
  build?: Construction;
  receipt?: Receipt;
};
export type Lesson = { id: string; label: string; detail: string };
export const lessons: Lesson[] = [
  { id: 'import', label: '导入一首曲子', detail: '用示例曲子走一遍' },
  { id: 'first', label: '补几个音', detail: '写一个音，听一听' },
  { id: 'voice', label: '换个乐器', detail: '先试听，再换' },
  { id: 'build', label: '放进游戏', detail: '导出到你的存档' },
];

export type Step = {
  title: string;
  copy: string | ((facts: Facts) => string);
  target?: string;
  click?: boolean;
  until?: (facts: Facts, before: Facts) => boolean;
  action?: 'write' | 'sample-import';
  done?: boolean;
  // Read-only step: the guide shows 下一步 instead of 跳过.
  next?: boolean;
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
const transport = '#transport ';

export const routes: Record<string, Step[]> = {
  import: [
    {
      title: '用示例曲子试试',
      copy: '你的工程不会被改动。',
      action: 'sample-import',
      until: () => present(dialog + '#score-import'),
    },
    control(
      '选你玩的游戏版本',
      '选你存档用的那个。以后可以在「文件 → 游戏版本」改。',
      dialog + '#version-pick',
      () => !!document.querySelector<HTMLInputElement>('#version-pick[aria-expanded=false]')?.value,
    ),
    done('点「开始还原」就建好了', '新工程会用这份乐谱和录音，原来的工程不受影响。'),
  ],
  first: [
    control('先听一个琴音', '点亮起的琴键。琴键只是试听。', '.pkey[data-midi="60"]'),
    {
      ...control('把这个音写进网格', '点琴键右边同一行的亮格。', '#grid', (f) => f.hasNotes),
      action: 'write',
    },
    control('听听看', '点播放，或按空格。', transport + '[data-a=play]', () =>
      present('#transport [data-play=true]'),
    ),
    done('会写音了', '写错了按 Ctrl+Z 撤销。'),
  ],
  voice: [
    control('打开换音色', '点工具栏里的当前音色。', transport + '[data-a=brush]', () =>
      present('#brush-menu'),
    ),
    control('先点扬声器试听', '试听不会改谱。', dialog + '#brush-menu [data-preview]'),
    control(
      '喜欢就点它',
      '整条轨都会换成这种乐器。',
      dialog + '#brush-menu [data-voice][aria-pressed=false]',
      (f, b) => !present('dialog[open]') && f.history !== b.history,
    ),
    done('换好了', '不喜欢按 Ctrl+Z 换回来。'),
  ],
  build: [
    control('打开「放进游戏」', '点右上角的「放进游戏」。', '#structure-launch [data-a=engineering]', () =>
      present('#engineering'),
    ),
    {
      title: '看看要不要资源包',
      target: '#eng-pack-note',
      next: true,
      copy: (f) =>
        f.build?.silent
          ? '有几个音在游戏里不响。点「定位」跳过去，改好再导出。'
          : f.build?.pack
            ? '玩家没装资源包，这些音在游戏里不会响。'
            : '全部是游戏原声，玩家直接就能听。',
    },
    control(
      '导出到游戏',
      '点「导出到游戏」，选一个保存位置。',
      '#eng-export',
      (f, b) => !!f.receipt && f.receipt !== b.receipt,
    ),
    done('放进存档', (f) => deliveryHelp(f.receipt)),
  ],
};
