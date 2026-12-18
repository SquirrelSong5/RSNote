import { join, dirname } from 'node:path';
import { readFileSync, lstatSync, mkdirSync, writeFileSync } from 'node:fs';

// Only reviewed resources belong in the desktop distribution, offline CLI and source archive.
const files = {
  rsnote: ['SKILL.md'],
  'rsnote-transcribe': [
    'SKILL.md',
    'references/cases.md',
    'references/scoring.md',
    'scripts/check_score.ts',
  ],
};
export const skillPaths = Object.entries(files).flatMap(([name, entries]) =>
  entries.map((file) => 'skills/' + name + '/' + file),
);

export function skillName(value: unknown = 'rsnote'): string {
  if (typeof value !== 'string' || !Object.hasOwn(files, value))
    throw Error('Skill 仅支持 rsnote 或 rsnote-transcribe');
  return value;
}

export function readSkill(root: string, name = 'rsnote'): Record<string, string> {
  const paths: string[] = files[skillName(name)];
  return Object.fromEntries(
    paths.map((file) => [file, readFileSync(join(root, 'skills', name, file), 'utf8')]),
  );
}

export function bundledSkills(root: string) {
  return Object.fromEntries(Object.keys(files).map((name) => [name, readSkill(root, name)]));
}

// Reads one listed file of an installed copy, or undefined when absent or unsafe.
export function readListed(path: string, file: string): string | undefined {
  try {
    const entry = join(path, file);
    // A nested references/ or scripts/ junction must never be followed.
    if (!lstatSync(dirname(entry)).isDirectory()) return undefined;
    const stat = lstatSync(entry);
    return stat.isFile() && stat.size < 1024 * 1024 ? readFileSync(entry, 'utf8') : undefined;
  } catch {
    return undefined;
  }
}

export function stageFiles(temp: string, name: string, contents: Record<string, string>) {
  for (const file of files[skillName(name)]) {
    const path = join(temp, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents[file], { flag: 'wx' });
  }
}
