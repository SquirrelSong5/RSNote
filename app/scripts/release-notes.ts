// 生成一个版本的 GitHub Release 说明：docs/release.md 里这一版的小节，加上安装与反馈的固定说明。
// 用法：node scripts/release-notes.ts 1.9.12 > notes.md
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);

export function releaseSection(changelog: string, version: string) {
  const lines = changelog.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => line.startsWith('## ' + version + ' ') || line === '## ' + version);
  if (start < 0) throw Error('docs/release.md 缺少 ' + version + ' 的小节');
  const end = lines.findIndex((line, i) => i > start && line.startsWith('## '));
  const body = lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
  if (!body) throw Error('docs/release.md 中 ' + version + ' 的小节是空的');
  const title = lines[start].slice(3).split(' · ').slice(1).join(' · ').trim();
  return { title, body };
}

export function releaseNotes(version: string, changelog: string, template: string) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('版本号格式应为 1.2.3');
  const { title, body } = releaseSection(changelog, version);
  return [
    (title ? '## ' + title + '\n\n' : '') + body,
    template.replace(/\{version\}/g, version).trim(),
  ].join('\n\n') + '\n';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const version = process.argv[2] ?? '';
  process.stdout.write(
    releaseNotes(
      version,
      readFileSync(new URL('docs/release.md', root), 'utf8'),
      readFileSync(new URL('.github/release-template.md', root), 'utf8'),
    ),
  );
}
