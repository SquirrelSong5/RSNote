import { watch } from 'node:fs';
import { mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const openFile = /^(\d{13})-([a-f0-9]{64})\.open$/;

export function noteCliProject(dir: string, id: string) {
  // Keep the request separate so a following CLI edit cannot overwrite it.
  return writeFile(join(dir, `${Date.now()}-${id}.open`), '', { flag: 'wx', mode: 0o600 });
}

export async function observeProjectIndex(dir: string, changed: (openId?: string) => void) {
  await mkdir(dir, { recursive: true });
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let names = new Set<string>();
  let rescan = false;
  let latest = '';

  async function notify() {
    timer = undefined;
    const batch = names;
    names = new Set();
    const scan = rescan;
    rescan = false;
    if (scan) for (const name of await readdir(dir).catch(() => [] as string[])) batch.add(name);
    const requests = await Promise.all(
      [...batch]
        .filter((name) => openFile.test(name))
        .map(async (name) => {
          const removed = await unlink(join(dir, name)).then(
            () => true,
            () => false,
          );
          return removed && Number(name.slice(0, 13)) >= started ? name : '';
        }),
    );
    const next = requests.sort().at(-1);
    if (next && next > latest) {
      latest = next;
      changed(openFile.exec(next)[2]);
    } else if (scan || [...batch].some((name) => name.endsWith('.json'))) changed();
  }

  const watcher = watch(dir, { persistent: false }, (_, name) => {
    if (name && !name.endsWith('.json') && !openFile.test(name)) return;
    if (name) names.add(name);
    else rescan = true;
    // Flush during a long run of writes, not only after the last rename.
    timer ??= setTimeout(() => void notify(), 16);
  });
  watcher.on('error', () => watcher.close());
  for (const name of await readdir(dir)) {
    if (openFile.test(name) && Number(name.slice(0, 13)) < started)
      await unlink(join(dir, name)).catch(() => {});
  }
}
