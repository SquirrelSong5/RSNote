import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { releaseNotes, releaseSection } from '../scripts/release-notes.ts';

const changelog = readFileSync('../docs/release.md', 'utf8');
const template = readFileSync('../.github/release-template.md', 'utf8');
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

test('Release 说明只取当前版本一节，再接安装与反馈说明', () => {
  const notes = releaseNotes(version, changelog, template);
  assert.ok(notes.startsWith('## '), notes.slice(0, 40));
  // 不带其他版本的小节。
  assert.equal((notes.match(/^## \d+\.\d+\.\d+/gm) ?? []).length, 0);
  assert.match(notes, new RegExp('RSNote-Setup-' + version.replace(/\./g, '\\.') + '-arm64\\.pkg'));
  assert.match(notes, /隐私与安全性/);
  assert.match(notes, /仍要打开/);
  assert.match(notes, /示意图，不是系统截图/);
  assert.match(notes, /帮助 → 反馈问题/);
  assert.doesNotMatch(notes, /\{version\}/);
});

test('缺少版本小节或版本格式不对时拒绝生成', () => {
  const sample = '## 2.0.0 · 新版\n\n- 改动\n\n## 1.0.0 · 旧版\n\n- 旧改动\n';
  assert.deepEqual(releaseSection(sample, '2.0.0'), { title: '新版', body: '- 改动' });
  assert.throws(() => releaseSection(sample, '2.0.1'), /缺少 2\.0\.1/);
  assert.throws(() => releaseSection('## 3.0.0 · 空\n\n## 2.0.0 · x\n- a', '3.0.0'), /是空的/);
  assert.throws(() => releaseNotes('v2.0.0', sample, template), /版本号格式/);
});
