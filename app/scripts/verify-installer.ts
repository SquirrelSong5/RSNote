import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdtempSync, readdirSync, readFileSync,
  realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

type Entry = { path: string; size: number; sha256: string };

async function digest(file: string) {
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk);
    size += chunk.length;
  }
  return { size, sha256: hash.digest('hex') };
}

async function scan(root: string, payload: boolean) {
  const files: Entry[] = [];
  async function visit(folder: string, prefix: string) {
    for (const item of readdirSync(folder, { withFileTypes: true })) {
      const path = prefix + item.name;
      const full = join(folder, item.name);
      if (payload && ((path === '$PLUGINSDIR' && item.isDirectory()) ||
          (path === 'Uninstall.exe' && item.isFile()))) continue;
      if (item.isDirectory()) await visit(full, path + '/');
      else if (item.isFile()) files.push({ path, ...await digest(full) });
      else throw Error('不支持链接或特殊文件 ' + full);
    }
  }
  await visit(root, '');
  return files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

function validate(files: Entry[]) {
  if (!Array.isArray(files) || !files.length) throw Error('清单为空或格式错误');
  const seen = new Set<string>();
  for (const f of files) {
    if (!f || typeof f.path !== 'string' || f.path.includes('\\') ||
        f.path.split('/').some((part: string) => !part || part === '.' || part === '..') ||
        seen.has(f.path) || !Number.isSafeInteger(f.size) || f.size < 0 ||
        typeof f.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(f.sha256))
      throw Error('清单记录无效或路径重复 ' + JSON.stringify(f));
    seen.add(f.path);
  }
  return files;
}

function compare(expected: Entry[], actual: Entry[]) {
  const remaining = new Map(actual.map(f => [f.path, f]));
  let errors = 0;
  for (const file of expected) {
    const found = remaining.get(file.path);
    remaining.delete(file.path);
    if (!found) console.error('MISSING', file.path);
    else if (found.size !== file.size || found.sha256 !== file.sha256)
      console.error('CHANGED', file.path, file.size, file.sha256, '->', found.size, found.sha256);
    else continue;
    errors++;
  }
  for (const path of remaining.keys()) console.error('EXTRA', path);
  errors += remaining.size;
  console.log('文件数', actual.length, '差异', errors);
  return errors;
}

function sevenZip() {
  const installed = join(process.env.ProgramFiles || 'C:/Program Files', '7-Zip', '7z.exe');
  return process.env.RSNOTE_7ZIP ||
    (process.platform === 'win32' && existsSync(installed) ? installed : '7z');
}

async function verifyPackage(file: string, expected: Entry[]) {
  const archive = resolve(file);
  console.log('SHA-256', (await digest(archive)).sha256, archive);
  const dir = mkdtempSync(join(tmpdir(), 'rsnote-verify-'));
  try {
    execFileSync(sevenZip(), ['x', '-y', '-bd', '-o' + dir, '--', archive],
      { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
    return compare(expected, await scan(dir, true));
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function main([mode, manifest, ...targets]: string[]) {
  if (!manifest || !targets.length || !['snapshot', 'dist', 'payload', 'installer'].includes(mode) ||
      (mode !== 'installer' && targets.length !== 1))
    throw Error('node scripts/verify-installer.ts snapshot|dist|payload|installer 清单.json 目标 [更多安装包...]');
  const root = targets[0];
  if (mode === 'snapshot') {
    const out = join(realpathSync(dirname(resolve(manifest))), basename(manifest));
    const rel = relative(realpathSync(root), out);
    if (!isAbsolute(rel) && !rel.startsWith('..' + sep))
      throw Error('清单必须保存在构建目录外');
    const files = validate(await scan(root, false));
    writeFileSync(out, JSON.stringify(files, null, 2) + '\n', { flag: 'wx' });
    console.log('已记录', files.length, out);
    return;
  }
  const expected = validate(JSON.parse(readFileSync(manifest, 'utf8')));
  let errors = 0;
  if (mode === 'installer') {
    for (const file of targets) errors += await verifyPackage(file, expected);
  } else {
    errors = compare(expected, await scan(root, mode === 'payload'));
  }
  if (errors) process.exitCode = 1;
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 2;
});
