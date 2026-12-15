import { constants, copyFileSync, lstatSync, mkdirSync, readdirSync, realpathSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export function localStat(path: string) {
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory()) || (stat.isFile() && stat.nlink !== 1))
    throw Error(`World path is a link or special file: ${path}`);
  return stat;
}

export function directory(path: string) {
  const absolute = resolve(path);
  const parents: string[] = [];
  for (let current = absolute; ; current = dirname(current)) {
    parents.push(current);
    if (dirname(current) === current) break;
  }
  for (const parent of parents.reverse())
    if (!localStat(parent)?.isDirectory()) throw Error(`World directory does not exist: ${parent}`);
  if (relative(realpathSync.native(absolute), absolute))
    throw Error(`World directory resolves to a different path: ${absolute}`);
  return absolute;
}

export function inside(parent: string, child: string) {
  const difference = relative(parent, child);
  return !isAbsolute(difference) && difference !== '..' && !difference.startsWith('..' + sep);
}

export function worldFile(path: string, limit: number) {
  const stat = localStat(path);
  if (!stat) return undefined;
  if (!stat.isFile() || stat.size > limit) throw Error(`Invalid or oversized world file: ${path}`);
  const data = readFileSync(path, { flag: constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) });
  const after = localStat(path);
  if (!after || data.length !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs ||
      after.ctimeMs !== stat.ctimeMs || after.dev !== stat.dev || after.ino !== stat.ino)
    throw Error(`World file changed during read: ${path}`);
  return data;
}

export function noSessionLock(world: string) {
  // Java uses a file lock that Node cannot probe portably without mutating the source.
  if (localStat(join(world, 'session.lock'))) throw Error('World has session.lock; supply an offline copy without the lock marker');
}

function scanTree(source: string) {
  const entries = new Map<string, { directory: boolean; stamp: string }>();
  function walk(relativePath: string) {
    const path = join(source, relativePath);
    if (!localStat(path)) throw Error(`World tree changed during scan: ${path}`);
    const stat = lstatSync(path, { bigint: true });
    if ((stat.isFile() && stat.nlink !== 1n) || !(stat.isFile() || stat.isDirectory()))
      throw Error(`World path is a link or special file: ${path}`);
    entries.set(relativePath, { directory: stat.isDirectory(),
      stamp: [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs, stat.mode].join(',') });
    if (stat.isDirectory()) for (const name of readdirSync(path)) walk(join(relativePath, name));
  }
  walk('');
  return entries;
}

export function copyWorld(source: string, target: string) {
  const before = scanTree(source);
  noSessionLock(source);
  for (const [entry, { directory: isDirectory }] of before) {
    if (!entry) continue;
    const destination = join(target, entry);
    if (isDirectory) mkdirSync(destination);
    else {
      const original = join(source, entry);
      directory(dirname(original));
      if (!localStat(original)?.isFile()) throw Error(`World tree changed during copy: ${original}`);
      copyFileSync(original, destination, constants.COPYFILE_EXCL);
    }
  }
  const after = scanTree(source);
  noSessionLock(source);
  if (before.size !== after.size || [...before].some(([name, entry]) => after.get(name)?.stamp !== entry.stamp))
    throw Error('Source world changed during copy');
}
