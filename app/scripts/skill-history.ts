// Collects every committed version of the bundled Skill files. Installs written before
// .rsnote-skill.json existed are recognised as unmodified only when they match one of these.
// Run from app/: node scripts/skill-history.ts > domain/skill-history.json
import { execFileSync } from 'node:child_process';
import { skillPaths } from '../native/skill-files.ts';
import { textHash } from '../domain/skill-version.ts';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
const history: Record<string, string[]> = {};
for (const path of skillPaths) {
  const key = path.slice('skills/'.length);
  const hashes = new Set<string>();
  for (const line of git('log', '--follow', '--format=%H', '--name-only', '--', path).split('\n')) {
    if (!line || /^[0-9a-f]{40}$/.test(line)) continue;
  }
  const log = git('log', '--follow', '--format=@%H', '--name-only', '--', path).trim().split('@').filter(Boolean);
  for (const entry of log) {
    const [commit, file] = entry.trim().split('\n').map((s) => s.trim()).filter(Boolean);
    if (!file) continue;
    let text: string;
    try {
      text = git('show', commit + ':' + file);
    } catch {
      continue; // Deleted in this commit.
    }
    hashes.add(textHash(text));
  }
  history[key] = [...hashes].sort();
}
process.stdout.write(JSON.stringify(history, null, 2) + '\n');
