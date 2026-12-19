import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { feedbackKinds, feedbackReport, scrub } from '../domain/feedback.ts';
import { feedbackLogFile, readErrors, recordError } from '../native/feedback-log.ts';

test('出错记录去掉用户目录和其他绝对路径', () => {
  assert.equal(scrub('打不开 C:\\Users\\甲\\曲子\\a.rsn 请重试'), '打不开 <路径> 请重试');
  assert.equal(scrub('读 /Users/yi/Music/b.rsn 失败'), '读 <路径> 失败');
  assert.equal(scrub('读 /home/yi/b.rsn：失败'), '读 <路径>：失败');
  assert.equal(scrub('坏了 file:///D:/x/y.rsn'), '坏了 <路径>');
  assert.equal(scrub('坏了 \\\\server\\share\\x'), '坏了 <路径>');
  assert.equal(scrub('写入 /opt/home/x 失败', '/opt/home'), '写入 <路径> 失败');
  assert.equal(scrub('需要 .rsn 或 .bak 工程'), '需要 .rsn 或 .bak 工程');
  assert.equal(scrub('多\n行\t文字'), '多 行 文字');
  assert.equal(scrub('长'.repeat(400)).length, 180);
});

test('报告只含版本、系统、芯片和勾选的出错记录', () => {
  const base = { version: '1.9.11', platform: 'darwin', arch: 'x64', system: '15.1', source: '桌面' as const };
  const plain = feedbackReport(base);
  assert.equal(plain.kind, 'broken');
  assert.equal(plain.log, '');
  assert.match(plain.environment, /软件版本：1\.9\.11\n系统：macOS 15\.1\n芯片：Intel\n来自：桌面/);
  const url = new URL(plain.url);
  assert.equal(url.origin + url.pathname, 'https://github.com/SquirrelSong5/RSNote/issues/new');
  assert.equal(url.searchParams.get('template'), 'broken.yml');
  assert.equal(url.searchParams.get('title'), '[某一步用不了] ');
  assert.equal(url.searchParams.has('log'), false);
  assert.equal(feedbackReport({ ...base, arch: 'arm64' }).environment.split('\n')[2], '芯片：Apple 芯片');
  const errors = [{ time: Date.UTC(2026, 11, 19, 4), source: '命令行', where: 'export', message: '写 C:\\a\\b.wav 失败' }];
  const withLog = feedbackReport({ ...base, kind: 'install', errors });
  assert.match(withLog.log, /命令行 export：写 <路径> 失败$/);
  assert.equal(new URL(withLog.url).searchParams.get('log'), withLog.log);
  assert.match(withLog.text, /反馈类型：装不上或打不开[\s\S]*最近的出错记录：/);
  for (const kind of Object.keys(feedbackKinds) as (keyof typeof feedbackKinds)[]) {
    const template = readFileSync(join('..', '.github', 'ISSUE_TEMPLATE', feedbackKinds[kind].template), 'utf8');
    assert.match(template, /id: environment/, kind);
    assert.match(template, /id: log/, kind);
  }
});

test('出错记录最多 20 条，写入失败不抛错', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-feedback-'));
  try {
    assert.deepEqual(readErrors(dir), []);
    for (let i = 0; i < 25; i++) recordError(dir, '命令行', 'edit', '第 ' + i + ' 次 ' + join(dir, 'x.rsn'));
    const rows = readErrors(dir);
    assert.equal(rows.length, 20);
    assert.match(rows[0].message, /^第 5 次 <路径>$/);
    assert.ok(!readFileSync(feedbackLogFile(dir), 'utf8').includes(dir.replaceAll('\\', '\\\\')));
    recordError(join(dir, 'x.rsn', 'nested'), '桌面', '窗口', '不会写入');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
