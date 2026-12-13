import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

import { ic } from '../ui/icons.ts';

test('自有 UI 禁止字符图标和图标字体', () => {
  const root = new URL('../ui/', import.meta.url);
  const violations: string[] = [];
  for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    if (!/\.(js|ts|html|css|svg)$/.test(file) || file.endsWith('skill-icons.ts')) continue;
    const source = readFileSync(new URL(file.replaceAll('\\', '/'), root), 'utf8');
    source.split('\n').forEach((s, i) => {
      if (
        /[✓✔✗✘✕✖★☆⌃⌄‹›«»▶▷◀◁▸▾►▼▲△▽⏸⏵⏹⏮⏭⋯⋮☰➕➖🔊🔉🔈🔇✎✏]|(?:>|['"])\s*(?:[+×−←↑→↓…]|\.{3})\s*<\/button>|(?:textContent\s*=|fillText\(|content:\s*)\s*['"][×+−…←→↑↓]['"]|<text\b|font-family:.*(?:iconfont|FontAwesome|Material Icons)/iu.test(
          s,
        )
      )
        violations.push(file + ':' + (i + 1));
    });
  }
  assert.deepEqual(violations, []);
});
test('共享操作图标使用有效路径，逐项试听与传输键不同', () => {
  for (const name of [
    'up',
    'down',
    'check',
    'speaker',
    'play',
    'pause',
    'plus',
    'minus',
    'close',
    'star',
  ]) {
    assert.match(ic(name), /<path d="M[^"]+"/);
  }
  assert.notEqual(ic('speaker'), ic('play'));
  assert.notEqual(ic('pause'), ic('play'));
});
