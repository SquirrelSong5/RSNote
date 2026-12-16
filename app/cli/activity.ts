import { randomBytes } from 'node:crypto';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  lstatSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  activityCommands,
  activityDir,
  alive,
  digest,
  filePattern,
  maxLifetime,
  projectKey,
} from '../native/cli-activity.ts';
import type { ActivityNote, CliActivity } from '../domain/cli-activity.ts';
import {
  changedLocations,
  position,
  type EditOp,
  type Scope,
  type Score,
} from '../domain/activity-changes.ts';
import { vis } from '../domain/score.js';
type Row = CliActivity & { pid: number };
let current: Row | undefined, dir: string, project: string | undefined;

function optional(action: () => void) {
  try {
    action();
  } catch {
    /* Activity must never change a command's result or diagnostics. */
  }
}
function publish() {
  if (!current || !project) return;
  current.updatedAt = Date.now();
  const stem = join(dir, [project, current.startedAt, current.id].join('-'));
  const file = stem + '.json';
  writeFileSync(stem + '.tmp', JSON.stringify(current), { flag: 'wx', mode: 0o600 });
  try {
    renameSync(stem + '.tmp', file);
  } catch {
    optional(() => unlinkSync(stem + '.tmp'));
    return;
  }
}
export function beginActivity(profile: string, command: string, args: string[]) {
  optional(() => {
    dir = activityDir(profile);
    const startedAt = Date.now();
    const session = process.env.RSNOTE_SESSION;
    current = {
      pid: process.pid,
      id: randomBytes(8).toString('hex'),
      session: session ? digest(session).slice(0, 16) : undefined,
      command: activityCommands.has(command) ? command : 'unknown',
      startedAt,
      updatedAt: startedAt,
      status: 'running',
      dryRun: args.includes('--dry-run'),
      inPlace: args.includes('--in-place'),
      tracks: [],
      before: [],
      after: [],
    };
  });
}
export function activityProject(path: string, command?: string) {
  if (!current || project) return;
  optional(() => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const startedAt = Date.now();
    for (const name of readdirSync(dir)) {
      const match = filePattern.exec(name);
      if (!match || startedAt - Number(match[2]) < 30000) continue;
      optional(() => {
        const path = join(dir, name);
        const stat = lstatSync(path);
        const age = startedAt - stat.mtimeMs;
        if (!stat.isFile() || age < 30000) return;
        if (age < maxLifetime && match[4] === 'json' && stat.size <= 16384) {
          const row = JSON.parse(readFileSync(path, 'utf8'));
          if (row.status === 'running' && alive(row.pid)) return;
        }
        unlinkSync(path);
      });
    }
    project = projectKey(path);
    if (command && activityCommands.has(command)) current!.command = command;
    publish();
  });
}
export const activitySession = () => current?.session;
export function finishActivity(status: 'done' | 'failed', output?: string) {
  if (!current) return;
  optional(() => {
    current!.status = status;
    publish();
    // Retain the exact operation on its output too. Comparing sibling versions
    // alone also shows reverts of changes that only existed in the older copy.
    if (
      project &&
      status === 'done' &&
      output &&
      /\.rsn$/i.test(output) &&
      !current!.dryRun &&
      !current!.inPlace &&
      projectKey(output) !== project
    ) {
      project = projectKey(output);
      current!.writtenCopy = true;
      publish();
    }
  });
  current = undefined;
}

export function activityScope(scope: Scope, project?: Score) {
  if (!current) return;
  optional(() => {
    const tracks = scope.tracks?.slice(0, 256) ?? [];
    const before: ActivityNote[] = [];
    if (project && tracks.length === 1) {
      const track = tracks[0];
      outer: for (const clip of project.tracks[track - 1].clips)
        for (const n of clip.ns) {
          if (!vis(clip, n) || n.t < (scope.start ?? 0) || n.t >= (scope.end ?? Infinity)) continue;
          before.push(position(track, n));
          if (before.length === 64) break outer;
        }
    }
    Object.assign(current!, scope, { tracks, before });
    publish();
  });
}
export function activityChanges(
  source: Score,
  result: Score,
  scope: Scope = {},
  ops: EditOp[] = [],
) {
  if (!current) return;
  optional(() => {
    Object.assign(current!, changedLocations(source, result, scope, ops));
    publish();
  });
}
