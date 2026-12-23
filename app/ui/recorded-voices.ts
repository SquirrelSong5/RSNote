import { publicSounds, type Sample } from '../domain/samples.ts';

// 「换音色」里的录音乐器：每种乐器只列一个好的，名字就是乐器名。其余录音仍可用命令行加。
const listed: [string, string?][] = [
  ['recorded-meta-piano', '钢琴'],
  ['recorded-steinway-b', '三角钢琴'],
  ['recorded-wurlitzer', '电钢琴'],
  ['vcsl-harpsichord'],
  ['organ'],
  ['p1-music-box'],
  ['recorded-steel-guitar', '原声吉他'],
  ['guitar-nylon'],
  ['guitar-electric'],
  ['recorded-electric-bass', '电贝斯'],
  ['p1-violin-sustain', '小提琴'],
  ['p1-violin-pizzicato', '小提琴拨奏'],
  ['p1-viola-sustain', '中提琴'],
  ['p1-viola-pizzicato', '中提琴拨奏'],
  ['p1-cello-sustain', '大提琴'],
  ['p1-cello-pizzicato', '大提琴拨奏'],
  ['vsco-contrabass', '低音提琴拨奏'],
  ['vsco-harp'],
  ['p1-flute-sustain', '长笛'],
  ['vsco-piccolo'],
  ['vsco-clarinet'],
  ['vsco-oboe'],
  ['vsco-bassoon'],
  ['saxophone', '萨克斯'],
  ['vsco-horn'],
  ['vsco-trumpet'],
  ['vsco-trombone', '长号'],
  ['vsco-tuba'],
  ['vcsl-recorder', '竖笛'],
  ['vcsl-ocarina'],
  ['vcsl-harmonica'],
  ['p1-glockenspiel'],
  ['vsco-xylophone'],
  ['vsco-marimba'],
  ['vcsl-vibraphone'],
  ['vcsl-hand-chimes'],
  ['vcsl-kalimba'],
  ['vcsl-mbira'],
  ['vcsl-dan-tranh'],
  ['vcsl-psaltery'],
  ['vcsl-strumstick', '三弦琴'],
  ['p1-synth-lead', '合成主音'],
  ['p1-synth-pad', '合成铺底'],
  ['p1-synth-bass', '合成低音'],
  ['recorded-acoustic-drums', '鼓组'],
  ['recorded-acoustic-toms', '通鼓'],
  ['vsco-bass-drum'],
  ['vcsl-snare'],
  ['vcsl-hi-hat'],
  ['vcsl-bongo'],
  ['vcsl-conga'],
  ['vcsl-darbuka'],
  ['vcsl-tambourine'],
  ['vcsl-shaker'],
  ['vcsl-sleigh'],
  ['vsco-triangle'],
  ['vsco-cowbell'],
  ['vsco-claves'],
  ['vcsl-woodblock'],
  ['vcsl-guiro'],
  ['vcsl-ratchet'],
  ['vsco-anvil'],
];

/** [key, 名字]。工程里已经用着的其他录音也列出来，旧工程还能选到。 */
export function recordedVoices(samples: readonly Sample[] = []): [string, string][] {
  const sources = new Set(samples.map((s) => s.source));
  const keys = new Set(listed.map(([key]) => key));
  const title = (key: string) => publicSounds.find((s) => s.key === key).title;
  return [
    ...listed.map(([key, name]): [string, string] => [key, name ?? title(key)]),
    ...publicSounds
      .filter((s) => !keys.has(s.key) && (sources.has(s.source) || s.zones?.some((z) => sources.has(z.source))))
      .map((s): [string, string] => [s.key, s.title]),
  ];
}
