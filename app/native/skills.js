import { homedir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  renameSync,
  rmSync,
  lstatSync,
} from 'node:fs';

export function readSkill(root) {
  return { 'SKILL.md': readFileSync(join(root, 'skills', 'rsnote', 'SKILL.md'), 'utf8') };
}

// Do not let a renderer supply paths, file content or shell commands.
export function manageSkill(files, target = 'agents', action = 'status') {
  const roots = {
    agents: join(homedir(), '.agents'),
    codex: process.env.CODEX_HOME || join(homedir(), '.codex'),
    claude: process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'),
    cursor: join(homedir(), '.cursor'),
  };
  if (
    typeof target !== 'string' ||
    !Object.hasOwn(roots, target) ||
    !['install', 'status'].includes(action)
  )
    throw Error('请选择 agents、codex、claude 或 cursor');
  const base = roots[target];
  if (!isAbsolute(base)) throw Error('配置目录应为绝对路径');
  const parent = join(base, 'skills'),
    path = join(parent, 'rsnote');
  let stat;
  try {
    stat = lstatSync(path);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  if (stat) {
    const matches =
      stat.isDirectory() &&
      Object.entries(files).every(([file, text]) => {
        try {
          const entry = join(path, file),
            s = lstatSync(entry);
          return (
            s.isFile() &&
            s.size < 1024 * 1024 &&
            readFileSync(entry, 'utf8').replaceAll('\r\n', '\n') === text.replaceAll('\r\n', '\n')
          );
        } catch {
          return false;
        }
      });
    if (!matches && action === 'install')
      throw Error('已有同名 Skill，已保留原文件，请先备份并移走 ' + path);
    return { target, path, status: matches ? 'installed' : 'conflict' };
  }
  if (action === 'status') return { target, path, status: 'missing' };
  mkdirSync(parent, { recursive: true });
  const temp = mkdtempSync(join(parent, '.rsnote-'));
  try {
    for (const [file, text] of Object.entries(files))
      writeFileSync(join(temp, file), text, { flag: 'wx' });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  return { target, path, status: 'installed' };
}
