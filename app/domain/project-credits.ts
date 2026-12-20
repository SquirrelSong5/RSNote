// 一首工程用到的录音的署名：导出 WAV、交付包和资源包时写进 CREDITS.txt，
// CLI 的 samples credits 也输出同一份。公共目录和民族乐器录音按 sound-credits.ts
// 的结构化字段写；用户自己导入的音频只照抄工程里记的名称、出处和许可。
import { publicSounds, type PublicSound } from './sample-catalog.ts';
import { folkArchives } from './folk-recordings.ts';
import { catalogCredit, creditBlock, creditLine, folkCredits, timidityCredit, type SoundCredit } from './sound-credits.ts';

type SampleLike = { id?: string; name?: string; source?: string; license?: string; layer?: { source?: string } };

export type CreditEntry = {
  /** 公共目录 key、民族乐器包 key、timgm6mb，或 own（用户自备）。 */
  key: string;
  title: string;
  voices: string[];
  recordings: number;
  credit?: SoundCredit;
  /** 用户自备音频：工程里记的出处和许可，RSNote 没核查。 */
  stated?: { source: string; license: string };
};

let bySource: Map<string, PublicSound> | undefined;
function catalogBySource() {
  if (!bySource) {
    bySource = new Map();
    for (const item of publicSounds) {
      bySource.set(item.source, item);
      for (const zone of item.zones ?? []) bySource.set(zone.source, item);
    }
  }
  return bySource;
}

function identify(s: SampleLike): Omit<CreditEntry, 'voices' | 'recordings'> {
  const text = [s.name, s.source, s.license].join(' ');
  if (/timgm6mb/i.test(text)) return { key: 'timgm6mb', title: 'TimGM6mb', credit: timidityCredit };
  const index = catalogBySource();
  const item =
    index.get(s.source ?? '') ??
    index.get(s.layer?.source ?? '') ??
    // 实录层的 license 里写着 provider 和 homepage；名称没改过时再按标题区分同仓库的条目。
    publicSounds.find((p) => s.license?.includes(p.homepage) && s.name === p.title) ??
    publicSounds.find((p) => p.zones?.some((z) => z.layer) && s.license?.includes(p.homepage));
  if (item) return { key: item.key, title: item.title, credit: catalogCredit(item) };
  const folk = folkArchives.find((a) => s.license?.includes(a.credit));
  if (folk) return { key: folk.key, title: folk.title, credit: folkCredits[folk.key] };
  if (/Meta Open Sound · Meta Piano/.test(s.license ?? '')) {
    const meta = publicSounds.find((p) => p.key === 'recorded-meta-piano')!;
    return { key: meta.key, title: meta.title, credit: catalogCredit(meta) };
  }
  return {
    key: 'own',
    title: s.name || '自备音频',
    stated: { source: s.source || '未记录', license: s.license || '未记录' },
  };
}

/** 按来源归组，同一来源只写一次；顺序跟工程音色表一致。 */
export function projectCredits(q: { samples?: SampleLike[] }): CreditEntry[] {
  const out = new Map<string, CreditEntry>();
  for (const s of q.samples ?? []) {
    const found = identify(s);
    const id = found.key === 'own' ? 'own:' + found.title + ':' + found.stated!.source : found.key;
    const entry = out.get(id) ?? { ...found, voices: [], recordings: 0 };
    entry.recordings++;
    if (s.id && !entry.voices.includes(s.id)) entry.voices.push(s.id);
    out.set(id, entry);
  }
  return [...out.values()];
}

/** CREDITS.txt 正文。没有录音时说明只用了游戏原声和 RSNote 合成。 */
export function creditsText(q: { name?: string; samples?: SampleLike[] }, extra: string[] = []) {
  const list = projectCredits(q);
  const head = [
    'RSNote · ' + (q.name || '未命名工程') + ' · 所用音色署名 Sound credits',
    '由 RSNote 按公共音色目录的许可字段生成。Generated from the RSNote sound catalog licence fields.',
    '',
  ];
  if (!list.length)
    return [...head, '这首没有用录音音色，只有 Minecraft 游戏原声和 RSNote 合成音。No recorded sounds are used.', ...extra, ''].join('\n');
  const blocks = list.map((e) => {
    const used = '  用在 Used by: ' + (e.voices.join('、') || '—') + '（' + e.recordings + ' 份录音 recordings）';
    if (e.credit) return creditBlock('■ ' + e.title + ' — ' + creditLine(e.credit), e.credit, [used]);
    return [
      '■ ' + e.title + ' — 自备音频，RSNote 未核查授权 User supplied, not verified by RSNote',
      '  出处 Source: ' + e.stated!.source,
      '  许可 License: ' + e.stated!.license,
      used,
    ].join('\n');
  });
  return [...head, blocks.join('\n\n'), ...(extra.length ? ['', ...extra] : []), ''].join('\n');
}

/** CLI JSON：每组的结构化字段加一句界面同款的说明。 */
export function creditsReport(q: { name?: string; samples?: SampleLike[] }) {
  return projectCredits(q).map((e) => ({
    key: e.key,
    title: e.title,
    voices: e.voices,
    recordings: e.recordings,
    ...(e.credit ? { line: creditLine(e.credit), credit: e.credit } : { line: '自备音频，RSNote 未核查授权', stated: e.stated }),
  }));
}

const noticeStart = '<!-- 以下由 node scripts/write-notice.ts 按 domain/sound-credits.ts 生成，勿手改 -->';
const noticeEnd = '<!-- 生成结束 -->';

/** NOTICE.txt 里「可选音色来源」的条目：公共目录按来源归组，再加民族乐器录音和 TimGM6mb。 */
export function noticeSoundSection() {
  const groups = new Map<string, { titles: string[]; credit: SoundCredit }>();
  for (const item of publicSounds) {
    const c = catalogCredit(item);
    const id = [c.license, c.author, c.source, c.changes].join('|');
    const g = groups.get(id) ?? { titles: [], credit: c };
    g.titles.push(item.title);
    groups.set(id, g);
  }
  for (const a of folkArchives) groups.set(a.key, { titles: [a.title + '（用户自取原档后导入 imported from the user\'s own copy）'], credit: folkCredits[a.key] });
  const order = (c: SoundCredit) => (c.attribution === true ? 0 : c.license === '声明' ? 2 : 1);
  const list = [...groups.values()].sort((a, b) => order(a.credit) - order(b.credit));
  const heading = ['需署名 Attribution required', '无需署名 No attribution required (CC0 1.0); credit is appreciated', '声明，不是许可证 Statement, not a license'];
  const out = [noticeStart];
  let last = -1;
  for (const g of list) {
    const o = order(g.credit);
    if (o !== last) out.push('', heading[o] + ':');
    last = o;
    out.push(creditBlock('- ' + g.titles.join('、'), g.credit));
  }
  out.push('', '不在目录里 Not in the catalog:',
    creditBlock('- TimGM6mb.sf2（只在用户自己的工程里检测并提示 detected and flagged in user projects only）', timidityCredit),
    noticeEnd);
  return out.join('\n');
}

/** 把生成的段落换进 NOTICE 原文；没有标记时报错。 */
export function withNoticeSection(notice: string) {
  const a = notice.indexOf(noticeStart);
  const b = notice.indexOf(noticeEnd);
  if (a < 0 || b < a) throw Error('NOTICE.txt 缺少音色段落标记');
  return notice.slice(0, a) + noticeSoundSection() + notice.slice(b + noticeEnd.length);
}

/** WAV 旁边的署名文件：同名，扩展名换成 .CREDITS.txt。工程没有录音时不写。 */
export function creditsPath(out: string) {
  return out.replace(/\.[^./\\]+$/, '') + '.CREDITS.txt';
}
export function hasRecordings(q: { samples?: unknown[] }) {
  return (q.samples?.length ?? 0) > 0;
}
