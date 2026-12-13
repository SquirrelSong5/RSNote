import { homedir } from 'node:os';
import { skillTargets } from '../domain/skill-targets.ts';
import { join, isAbsolute } from 'node:path';
import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  lstatSync,
} from 'node:fs';

import { matchesFile, skillName, stageFiles } from './skill-files.ts';
export { readSkill } from './skill-files.ts';

// Do not let a renderer supply paths, file content or shell commands.
export function manageSkill(files, target = 'agents', action = 'status', name = 'rsnote') {
  if (
    typeof target !== 'string' ||
    !Object.hasOwn(skillTargets, target) ||
    !['install', 'status'].includes(action)
  )
    throw Error('仅支持 status 或 install，目标可选 ' + Object.keys(skillTargets).join('、'));
  const { root, env } = skillTargets[target];
  const base = (env && process.env[env]) || join(homedir(), root);
  if (!isAbsolute(base)) throw Error('配置目录应为绝对路径');
  const parent = join(base, 'skills'),
    path = join(parent, skillName(name));
  let stat;
  try {
    stat = lstatSync(path);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  if (stat) {
    const matches =
      stat.isDirectory() &&
      Object.entries(files).every(([file, text]) => matchesFile(path, file, text));
    if (!matches && action === 'install')
      throw Error('已有同名 Skill，已保留原文件，请先备份并移走 ' + path);
    return { target, path, status: matches ? 'installed' : 'conflict' };
  }
  if (action === 'status') return { target, path, status: 'missing' };
  mkdirSync(parent, { recursive: true });
  const temp = mkdtempSync(join(parent, '.rsnote-'));
  try {
    stageFiles(temp, name, files);
    renameSync(temp, path);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  return { target, path, status: 'installed' };
}
