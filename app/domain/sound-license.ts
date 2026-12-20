// 工程里用到的、许可要特别留意的音色。目前只有 TimGM6mb.sf2（GPL-2.0）：
// 它不在公共目录里，不进官方示例和商业版内容；用户自己的工程用到时提示一次。
// 界面和 CLI 共用 message 和 fix 这两句。

type SampleLike = { id?: string; name?: string; source?: string; license?: string; file?: string };

export type LicenseNotice = {
  code: 'gpl';
  sound: string;
  license: string;
  /** 用到它的乐器 id，按出现顺序去重。 */
  voices: string[];
  count: number;
  message: string;
  fix: string;
};

const timidity = /timgm6mb/i;

export function licenseNotices(q: { samples?: SampleLike[] }): LicenseNotice[] {
  const hits = (q.samples ?? []).filter((s) =>
    [s.name, s.source, s.license, s.file].some((text) => typeof text === 'string' && timidity.test(text)),
  );
  if (!hits.length) return [];
  return [
    {
      code: 'gpl',
      sound: 'TimGM6mb',
      license: 'GPL-2.0',
      voices: [...new Set(hits.flatMap((s) => (s.id ? [s.id] : [])))],
      count: hits.length,
      message: '这首用了 TimGM6mb 音色（GPL-2.0），不建议商用',
      fix: '分享工程、音色包或交付包时要附 GPL-2.0 全文和版权声明。它有一部分录音说不清出处，官方示例和商业作品都不用它。',
    },
  ];
}
