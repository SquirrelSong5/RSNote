import { homedir } from 'node:os';
import { skillTargets } from '../domain/skill-targets.ts';
import { join, isAbsolute, dirname } from 'node:path';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  lstatSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { installedState, manifestFile, skillManifest } from '../domain/skill-version.ts';
import { readListed, skillName, stageFiles } from './skill-files.ts';
export { readSkill } from './skill-files.ts';

export function skillPath(target = 'agents', name = 'rsnote') {
  if (typeof target !== 'string' || !Object.hasOwn(skillTargets, target))
    throw Error('仅支持 status 或 install，目标可选 ' + Object.keys(skillTargets).join('、'));
  const { root, env } = skillTargets[target];
  const base = (env && process.env[env]) || join(homedir(), root);
  if (!isAbsolute(base)) throw Error('配置目录应为绝对路径');
  return join(base, 'skills', skillName(name));
}

function readManifest(path) {
  try {
    const file = join(path, manifestFile);
    const stat = lstatSync(file);
    return stat.isFile() && stat.size < 65536 ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
  } catch {
    return undefined;
  }
}

// Replace each listed file of an untouched older copy. Other files in the folder stay.
function update(path, name, files) {
  const real = (entry, kind) => {
    try {
      const stat = lstatSync(entry);
      if (!stat[kind]()) throw Error('Skill 目录含链接或异常文件，已保留原文件 ' + path);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  };
  // Never write through a junction or symlink inside the installed copy.
  for (const file of Object.keys(files)) {
    real(dirname(join(path, file)), 'isDirectory');
    real(join(path, file), 'isFile');
  }
  real(join(path, manifestFile), 'isFile');
  for (const [file, text] of Object.entries(files)) {
    const entry = join(path, file);
    mkdirSync(dirname(entry), { recursive: true });
    const temp = entry + '.rsnote-new';
    writeFileSync(temp, text);
    renameSync(temp, entry);
  }
  writeFileSync(join(path, manifestFile), JSON.stringify(skillManifest(name, files)) + '\n');
}

// Do not let a renderer supply paths, file content or shell commands.
// status: missing, installed, outdated (an untouched older copy, install updates it)
// or conflict (edited locally or unknown, never overwritten).
export function manageSkill(files, target = 'agents', action = 'status', name = 'rsnote') {
  if (!['install', 'status'].includes(action))
    throw Error('仅支持 status 或 install，目标可选 ' + Object.keys(skillTargets).join('、'));
  const path = skillPath(target, name);
  // Whether this assistant already keeps its settings on this computer.
  const found = existsSync(dirname(dirname(path)));
  let stat;
  try {
    stat = lstatSync(path);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  if (stat) {
    const state = stat.isDirectory()
      ? installedState(name, files, (file) => readListed(path, file), readManifest(path))
      : 'conflict';
    if (action === 'install' && state === 'conflict')
      throw Error('本地 Skill 与内置版本不同，可能改过，已保留原文件。如需更新，请先备份并移走 ' + path);
    if (action === 'install' && state === 'outdated') update(path, name, files);
    return { target, path, found, status: action === 'install' ? 'installed' : state };
  }
  if (action === 'status') return { target, path, found, status: 'missing' };
  const parent = dirname(path);
  mkdirSync(parent, { recursive: true });
  const temp = mkdtempSync(join(parent, '.rsnote-'));
  try {
    stageFiles(temp, name, files);
    writeFileSync(join(temp, manifestFile), JSON.stringify(skillManifest(name, files)) + '\n');
    renameSync(temp, path);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  return { target, path, found: true, status: 'installed' };
}

const names = { rsnote: '基础编曲', 'rsnote-transcribe': '扒谱与改编' };
/**
 * One plain sentence when an installed Skill is older than the bundled one or was edited.
 * Empty when all installed copies match, so healthy checks cost no extra output.
 */
export function skillNotice(bundled) {
  const seen = new Set();
  const outdated = [], edited = [];
  for (const name of Object.keys(bundled))
    for (const target of Object.keys(skillTargets)) {
      let result;
      try {
        result = manageSkill(bundled[name], target, 'status', name);
      } catch {
        continue;
      }
      if (seen.has(result.path)) continue;
      seen.add(result.path);
      if (result.status === 'outdated') outdated.push({ ...result, name });
      if (result.status === 'conflict') edited.push({ ...result, name });
    }
  const label = ({ target, name }) => skillTargets[target].name + ' 的' + names[name];
  const parts = [];
  if (outdated.length)
    parts.push(outdated.map(label).join('、') + ' Skill 比软件内置旧，运行 rsnote skill update 更新后重新打开助手。');
  if (edited.length)
    parts.push(edited.map(label).join('、') + ' Skill 与内置不同，可能改过，已保留，需要时先备份再移走后重装。');
  return parts.join('');
}

/** Updates every untouched older copy, keeping edited ones. */
export function updateSkills(bundled) {
  const updated = [], kept = [], seen = new Set();
  for (const name of Object.keys(bundled))
    for (const target of Object.keys(skillTargets)) {
      const { path, status } = manageSkill(bundled[name], target, 'status', name);
      if (seen.has(path)) continue;
      seen.add(path);
      if (status === 'outdated') updated.push(manageSkill(bundled[name], target, 'install', name).path);
      if (status === 'conflict') kept.push(path);
    }
  return { updated, kept };
}
