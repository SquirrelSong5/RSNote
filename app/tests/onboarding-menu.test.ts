// 新手引导让用户点的菜单项必须真实存在，名字也要一模一样。
// 菜单取自界面源码里的命令表，改了菜单名而没改引导，这里就会失败。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import type { Facts, Step } from '../ui/onboarding-lessons.ts';

const ui = join(import.meta.dirname, '../ui');
/** 命令 → 菜单上写的字，例如 import → 还原一首曲子… */
const items = new Map<string, Set<string>>();
for (const file of readdirSync(ui).filter((f) => /\.[jt]s$/.test(f) && f !== 'onboarding-lessons.ts'))
  for (const [, id, label] of readFileSync(join(ui, file), 'utf8').matchAll(/\['([\w-]+:?[\w-]*)'(?:\s*\+[^,\]]+)?,\s*'([^']*\p{Script=Han}[^']*)'/gu)) {
    const names = items.get(id) ?? new Set();
    items.set(id, names.add(label));
  }
const menuBar = readFileSync(join(ui, 'workspace.js'), 'utf8');
const menuNames = [...menuBar.slice(menuBar.indexOf("$('#menus').innerHTML")).matchAll(/\[\d, '(\p{Script=Han}+)'\]/gu)].map((m) => m[1]);

(globalThis as { document?: unknown }).document = { querySelector: () => null, querySelectorAll: () => [] };
const code = buildSync({ entryPoints: [join(ui, 'onboarding-lessons.ts')], bundle: true, write: false, format: 'esm', platform: 'node' }).outputFiles[0].text;
const { routes, gameSteps } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const facts: Facts = { hasNotes: true, tracks: 1, groups: 1, marks: 0, shift: 0, mode: 'mix', voice: 0, selected: '' };
const steps: [string, Step, string][] = [...Object.entries(routes as Record<string, Step[]>), ['game', Object.values(gameSteps)] as [string, Step[]]]
  .flatMap(([lesson, list]) => list.map((step): [string, Step, string] => [`${lesson} · ${step.title}`, step,
    step.title + '\n' + (typeof step.copy === 'string' ? step.copy : step.copy(facts))]));

test('引导高亮菜单项时，文字写的就是那一项的名字', () => {
  let checked = 0;
  for (const [where, { target = '' }, text] of steps) {
    if (!target.includes('#popup')) continue;
    const ids = [...target.matchAll(/\[data-a\^?=["']?([\w-]+:?[\w-]*)/g)].map((m) => m[1]);
    const names = ids.flatMap((id) => [...(items.get(id) ?? [])]);
    assert.ok(names.length, where + '：高亮的菜单项不存在 ' + target);
    assert.ok(names.some((name) => text.includes('「' + name + '」')), `${where}：应写「${names.join('」或「')}」，现在是：${text}`);
    checked++;
  }
  assert.ok(checked >= 7, '检查了 ' + checked + ' 步');
});

test('引导文字里带「…」的菜单名和「菜单 → 项目」都真实存在', () => {
  assert.ok(menuNames.includes('文件') && menuNames.includes('帮助'), String(menuNames));
  const labels = [...items.values()].flatMap((names) => [...names]);
  for (const [where, , text] of steps) {
    for (const [, name] of text.matchAll(/「([^「」→]+…)」/g))
      assert.ok(labels.includes(name), `${where}：菜单里没有「${name}」`);
    for (const [, menu, name] of text.matchAll(/「(\p{Script=Han}+) → ([^「」]+)」/gu)) {
      if (menu === '选项') continue; // 游戏里的菜单
      assert.ok(menuNames.includes(menu), `${where}：没有「${menu}」菜单`);
      assert.ok(labels.some((l) => l.startsWith(name)), `${where}：菜单里没有「${name}」`);
    }
  }
});
