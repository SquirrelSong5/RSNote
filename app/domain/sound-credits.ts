// 公共音色的结构化许可：许可证、出处、作者、能否商用、要不要署名、固定版本。
// NOTICE.txt 的音色部分、界面「这首歌用到的录音」里的署名、CLI 的 credit 字段和
// 导出时附带的 CREDITS.txt 都从这里生成，不再各写一遍。
// 核查记录见 docs/方案/音源许可与原版标注.md 和 docs/公共音色.md「授权与变更」。

/** SPDX 许可证 id；没有许可文本、只有一句声明的写「声明」。 */
export type SoundLicense = 'CC0-1.0' | 'CC-BY-3.0' | 'CC-BY-4.0' | 'GPL-2.0-only' | '声明';
/** 能否商用、要不要署名：查清了写 true / false，查不清写「待确认」。 */
export type Answer = boolean | '待确认';

export type SoundCredit = {
  license: SoundLicense;
  /** 界面和 CREDITS.txt 上的许可名，例如「CC BY 3.0」。 */
  licenseName: string;
  licenseUrl: string;
  /** 出处：上游仓库、页面或数据集记录。 */
  source: string;
  author: string;
  commercial: Answer;
  attribution: Answer;
  /** 固定版本：仓库提交、发布版本，或「逐个文件 SHA-256」。 */
  pinned: string;
  /** 上游没说录音从哪来。 */
  origin?: '出处不明';
  /** 还没查清的事，一条一句。 */
  pending?: string[];
  /** RSNote 对录音做过的改动。 */
  changes: string;
};

const cc0 = { license: 'CC0-1.0', licenseName: 'CC0 1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', commercial: true, attribution: false } as const;
const by3 = { license: 'CC-BY-3.0', licenseName: 'CC BY 3.0', licenseUrl: 'https://creativecommons.org/licenses/by/3.0/', commercial: true, attribution: true } as const;
const by4 = { license: 'CC-BY-4.0', licenseName: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', commercial: true, attribution: true } as const;
const original = '工程保留原文件，另存一份单声道 Ogg Vorbis 给资源包';
const legacyMono = '混为单声道，转 44.1 kHz Ogg Vorbis；VSCO 和 VCSL 按峰值 0.7 归一';
const perFile = '逐个文件 SHA-256（见目录）';

type Base = Omit<SoundCredit, 'source' | 'pinned' | 'author' | 'changes'> & { author?: string; changes?: string };
type Rule = { match: (provider: string) => boolean; credit: Base };
/** 按目录里的 provider 归组；出处、固定版本和作者默认从条目本身取。 */
const rules: Rule[] = [
  { match: (p) => p === 'tonejs-instruments', credit: { ...by3, author: 'Nicholas Brosowsky（nbrosowsky / tonejs-instruments）', origin: '出处不明',
    pending: ['仓库只写了「Samples: CC-by 3.0」，没说录音从哪来。若转用了别人的录音，这份许可是否有效无法判断'], changes: legacyMono } },
  { match: (p) => p === 'VCSL' || p === 'VSCO 2 CE', credit: { ...cc0, author: 'Versilian Studios', changes: legacyMono } },
  { match: (p) => /Salamander|Greg Sullivan/.test(p), credit: { ...by3, licenseName: 'CC BY 3.0 Unported' } },
  { match: (p) => p.startsWith('University of Iowa'), credit: { license: '声明', licenseName: 'Iowa MIS 声明（可用于任何项目，无限制）',
    licenseUrl: 'https://theremin.music.uiowa.edu/MIS.html', commercial: '待确认', attribution: false,
    pending: ['没有正式许可文本，只有学院官网一句声明', '能否用于商业作品以声明为准，未经权利人书面确认，不在 RSNote 商业授权范围内'] } },
  { match: (p) => p.startsWith('Jeff Learman'), credit: { ...cc0, changes: original + '。CC0 写在 .sfz 文件头' } },
  { match: (p) => p.startsWith('Meta Platforms'), credit: { ...cc0, changes: original + '。同仓库 CC BY 4.0 的 Oculus Audio Pack 不使用' } },
  // 其余条目（Osiris、Karoryfer、Virtuosity、VSCO/VCSL 实录、Freesound、FreePats、BigSoundBank）都是 CC0。
  { match: () => true, credit: { ...cc0 } },
];

type CatalogItem = { key: string; provider: string; license: string; homepage: string; revision?: string; licenseUrl?: string };

/** 公共目录一个条目的许可字段。许可证与条目自己写的 license 不一致时报错，防止两处说法分叉。 */
export function catalogCredit(item: CatalogItem): SoundCredit & { evidence: string } {
  const legacy = item.provider === 'VCSL' || item.provider === 'VSCO 2 CE' || item.provider === 'tonejs-instruments';
  const base = rules.find((r) => r.match(item.provider))!.credit;
  const stated = item.license.includes('CC BY 3.0') ? 'CC-BY-3.0' : item.license.includes('CC0') ? 'CC0-1.0' : '声明';
  if (stated !== base.license) throw Error(item.key + ' 的许可字段（' + base.license + '）和目录说明（' + item.license + '）不一致');
  const commit = /^[0-9a-f]{40}$/.test(item.revision ?? '') ? item.revision! : item.homepage.match(/[0-9a-f]{40}/)?.[0];
  const pinned = commit ? '提交 ' + commit : item.revision ? item.revision + ' · ' + perFile : perFile;
  const iowa = item.provider.startsWith('University of Iowa');
  return {
    ...base,
    author: base.author ?? (iowa ? item.provider : item.provider.split(' · ')[0]),
    source: item.homepage,
    pinned: iowa ? pinned + '；2026-12-21 与学院官网逐个核对一致（两个 Iowa 条目共 257 个文件，无 404）' : pinned,
    changes: base.changes ?? (legacy ? legacyMono : original),
    evidence: item.licenseUrl ?? item.homepage,
  };
}

/** 民族乐器录音包（用户自取原档后导入）的许可字段，键与 folk-recordings.ts 一致。 */
export const folkCredits: Record<string, SoundCredit> = {
  'folk-erhu': { ...by4, author: 'Berklee Intersectional Soundbox Archive（BISA）· Yu Chun Chan（演奏）· Josefina Ugarte（录音）· Asher Deverna（编辑）',
    source: 'https://remix.berklee.edu/bisa-chinese-erhu/', pinned: perFile,
    changes: '按音切出完整的单音，不变速、不调增益',
    pending: ['二胡页只写「CC BY License」没写版本；BISA 合集页 remix.berklee.edu/bisa/ 的同一句链接到 CC BY 4.0（2026-12-21 核对），按 4.0 署名'] },
  'folk-dizi': { ...by4, author: 'Changhong Wang、Emmanouil Benetos、Elaine Chew（CBFdataset v1.2）', source: 'https://zenodo.org/records/5744336', pinned: 'Zenodo 5744336 v1.2', changes: '按音切出完整的单音，不变速、不调增益' },
  'folk-guzheng': { ...cc0, author: 'nanliu_music（Freesound 847157）', source: 'https://freesound.org/s/847157/', pinned: perFile, changes: '按音切出完整的单音，不变速、不调增益' },
  'folk-pipa': { ...by4, author: 'Yuancheng Wang、Yuyang Jing、Wei Wei、Dorian Cazau、Olivier Adam、Qiao Wang（PipaSet preview v1）', source: 'https://zenodo.org/records/6760047', pinned: 'Zenodo 6760047 preview v1', changes: '按音切出完整的单音，不变速、不调增益' },
};

/** TimGM6mb.sf2 不在目录里，只用来给用户工程里检测到的录音写署名。 */
export const timidityCredit: SoundCredit = {
  license: 'GPL-2.0-only', licenseName: 'GPL-2.0', licenseUrl: 'https://www.gnu.org/licenses/old-licenses/gpl-2.0.html',
  author: 'Tim Brechbill（2004）、David Bolton（2010）', source: 'https://packages.debian.org/source/sid/timgm6mb-soundfont',
  commercial: '待确认', attribution: true, pinned: '本机文件', origin: '出处不明',
  pending: ['作者自述部分录音为自制，其余为公有领域或 GPL，逐条来源说不清'],
  changes: '由用户本机的 sf2 加工后写入工程',
};

const answer = (a: Answer, yes: string, no: string) => (a === '待确认' ? '待确认' : a ? yes : no);

/** 界面上的一句话，例如「CC BY 3.0 · 可商用 · 分享时需署名 Alexander Holm」。 */
export function creditLine(c: SoundCredit) {
  return [
    c.licenseName,
    answer(c.commercial, '可商用', '不可商用').replace(/^待确认$/, '商用待确认'),
    c.attribution === true ? '分享时需署名 ' + c.author : c.attribution === false ? '无需署名' : '署名要求待确认',
    c.origin,
  ].filter(Boolean).join(' · ');
}

/** CREDITS.txt / NOTICE 里一段，中英字段名都给。 */
export function creditBlock(title: string, c: SoundCredit, extra: string[] = []) {
  return [
    title,
    '  作者 Author: ' + c.author,
    '  许可 License: ' + c.licenseName + (c.license === '声明' ? '' : ' (SPDX: ' + c.license + ')') + ' ' + c.licenseUrl,
    '  出处 Source: ' + c.source,
    '  固定版本 Pinned: ' + c.pinned,
    '  可商用 Commercial use: ' + answer(c.commercial, '可以 yes', '不可以 no'),
    '  需署名 Attribution: ' + answer(c.attribution, '需要 required', '不需要 not required'),
    ...(c.origin ? ['  出处不明 Origin unclear: 上游没说录音从哪来 upstream does not say where the recordings come from'] : []),
    ...(c.pending ?? []).map((p) => '  待确认 Open question: ' + p),
    '  改动 Changes: ' + c.changes,
    ...extra,
  ].join('\n');
}
