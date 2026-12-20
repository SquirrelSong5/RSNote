// 公共音色的结构化许可字段：每个条目都齐全，NOTICE 由字段生成，工程署名按来源归组。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { publicSounds } from '../domain/sample-catalog.ts';
import { folkArchives } from '../domain/folk-recordings.ts';
import { catalogCredit, creditLine, folkCredits } from '../domain/sound-credits.ts';
import { creditsReport, creditsText, projectCredits, withNoticeSection } from '../domain/project-credits.ts';

const licenses = ['CC0-1.0', 'CC-BY-3.0', 'CC-BY-4.0', 'GPL-2.0-only', '声明'];

test('每个公共音色都有完整的许可字段', () => {
  for (const item of publicSounds) {
    const c = catalogCredit(item);
    assert.ok(licenses.includes(c.license), item.key);
    for (const field of ['licenseName', 'licenseUrl', 'source', 'author', 'pinned', 'changes'] as const)
      assert.ok(c[field]?.trim(), item.key + ' 缺 ' + field);
    assert.match(c.licenseUrl, /^https:\/\//, item.key);
    assert.match(c.source, /^https:\/\//, item.key);
    assert.ok([true, false, '待确认'].includes(c.commercial), item.key);
    assert.ok([true, false, '待确认'].includes(c.attribution), item.key);
    // GitHub 来源固定到提交；其余逐个文件核对 SHA-256。
    if (c.source.includes('github.com')) assert.match(c.pinned, /提交 [0-9a-f]{40}/, item.key);
    for (const zone of item.zones ?? []) assert.match(zone.sha256, /^[0-9a-f]{64}$/, item.key);
    if (c.license === '声明') assert.equal(c.commercial, '待确认', item.key);
    if (c.license.startsWith('CC-BY')) assert.equal(c.attribution, true, item.key);
  }
});

test('tonejs 标出处不明，Iowa 标待确认，BISA 二胡按 CC BY 4.0', () => {
  const tone = publicSounds.filter((p) => p.provider === 'tonejs-instruments');
  assert.equal(tone.length, 6);
  for (const item of tone) {
    assert.equal(catalogCredit(item).origin, '出处不明');
    assert.match(creditLine(catalogCredit(item)), /出处不明/);
  }
  const iowa = publicSounds.filter((p) => p.provider.startsWith('University of Iowa'));
  assert.equal(iowa.length, 2);
  for (const item of iowa) {
    const c = catalogCredit(item);
    assert.equal(c.license, '声明');
    assert.match(creditLine(c), /商用待确认/);
    assert.match(c.pinned, /257 个文件/);
  }
  const erhu = folkCredits['folk-erhu'];
  assert.equal(erhu.license, 'CC-BY-4.0');
  assert.match(erhu.pending!.join(), /remix\.berklee\.edu\/bisa\//);
});

test('民族乐器录音包的许可说法和结构化字段一致', () => {
  for (const a of folkArchives) {
    const c = folkCredits[a.key];
    assert.ok(c, a.key);
    assert.equal(a.license, c.licenseName, a.key);
    assert.equal(a.licenseUrl, c.licenseUrl, a.key);
  }
});

test('NOTICE.txt 的音色段落和生成结果一致', () => {
  const file = readFileSync(join(import.meta.dirname, '..', 'licenses', 'NOTICE.txt'), 'utf8');
  assert.equal(file, withNoticeSection(file), '请运行 node scripts/write-notice.ts');
  for (const item of publicSounds) assert.ok(file.includes(item.title), item.title);
  assert.match(file, /TimGM6mb[\s\S]*GPL-2\.0/);
});

test('工程署名按来源归组，自备音频照抄工程记录', () => {
  const meta = publicSounds.find((p) => p.key === 'recorded-meta-piano')!;
  const salamander = publicSounds.find((p) => p.key === 'recorded-salamander-grand')!;
  const zone = (item: typeof meta, i: number) => item.zones![i];
  const samples = [
    { id: 'harp', name: meta.title, source: zone(meta, 0).source, license: 'x', layer: zone(meta, 0).layer },
    { id: 'harp', name: '改名的钢琴', source: zone(meta, 1).source, license: 'x', layer: zone(meta, 1).layer },
    { id: 'pling', name: salamander.title, source: zone(salamander, 0).source, license: 'x' },
    { id: 'bass', name: '竖琴', source: '本机 TimGM6mb.sf2', license: 'GPL-2.0' },
    { id: 'bell', name: '我的铃', source: '本地文件', license: '自己录的' },
  ];
  const list = projectCredits({ samples });
  assert.deepEqual(list.map((e) => [e.key, e.recordings, e.voices.join()]), [
    ['recorded-meta-piano', 2, 'harp'],
    ['recorded-salamander-grand', 1, 'pling'],
    ['timgm6mb', 1, 'bass'],
    ['own', 1, 'bell'],
  ]);
  const text = creditsText({ name: '晨光', samples });
  assert.match(text, /Meta Platforms[\s\S]*CC0 1\.0/);
  assert.match(text, /Alexander Holm[\s\S]*需要 required/);
  assert.match(text, /GPL-2\.0/);
  assert.match(text, /自备音频，RSNote 未核查授权[\s\S]*自己录的/);
  const report = creditsReport({ samples });
  assert.equal(report[1].line, 'CC BY 3.0 Unported · 可商用 · 分享时需署名 Alexander Holm');
  assert.match(creditsText({ samples: [] }), /只有 Minecraft 游戏原声和 RSNote 合成音/);
});

test('实录层按 license 里的来源页识别民族乐器录音', () => {
  const a = folkArchives[0];
  const list = projectCredits({ samples: [{ id: 'pling', name: a.instrument, source: '本地文件', license: `${a.license} · ${a.credit} · ${a.licenseUrl} · x` }] });
  assert.equal(list[0].key, a.key);
});
