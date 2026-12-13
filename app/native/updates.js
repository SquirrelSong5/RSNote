import { verify, createHash } from 'node:crypto';
import { readFileSync, createReadStream } from 'node:fs';
import { mkdir, open, rename, unlink, readdir, lstat } from 'node:fs/promises';
import { join } from 'node:path';
const key = readFileSync(new URL('./update-key.pem', import.meta.url));
const base = 'https://github.com/SquirrelSong5/RSNote/releases/';
const filename =
  /^RSNote-Setup-((?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5}))-(x64\.exe|arm64\.pkg|x64\.pkg)$/;
const limit = 512 * 1024 * 1024;
function newer(a, b) {
  const other = b.split('.').map(Number);
  return (
    (a
      .split('.')
      .map((n, i) => Number(n) - other[i])
      .find((n) => n) ?? 0) > 0
  );
}
export function selectUpdate(bytes, sig, current, platform, arch, publicKey = key) {
  if (sig.length !== 64 || !verify(null, bytes, publicKey, sig)) throw Error('更新签名无效');
  const ext = platform === 'win32' ? 'exe' : platform === 'darwin' ? 'pkg' : '';
  for (const line of bytes.toString('utf8').trim().split(/\r?\n/)) {
    const [digest, name] = line.split('  ');
    const match = filename.exec(name);
    if (match && match[2] === arch + '.' + ext && /^[a-f0-9]{64}$/.test(digest)) {
      const version = match[1];
      return newer(version, current)
        ? { version, name, digest, url: base + 'download/v' + version + '/' + name }
        : null;
    }
  }
  throw Error('未提供当前平台的安装包');
}
async function matches(path, digest) {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.size > limit) return false;
    const hash = createHash('sha256');
    for await (const buf of createReadStream(path)) hash.update(buf);
    return hash.digest('hex') === digest;
  } catch {
    return false;
  }
}
async function receive(request, url, max, signal, write) {
  const res = await request(url, { signal, cache: 'no-store', credentials: 'omit' });
  if (!res.ok || !res.body) throw Error('无法获取更新');
  const total = Number(res.headers.get('content-length'));
  let n = 0;
  for await (const data of res.body) {
    n += data.length;
    if (n > max) throw Error('更新文件过大');
    await write(data, n, total);
  }
  if (!n) throw Error('更新为空');
}
export class Updates {
  constructor({
    dir,
    current,
    platform = process.platform,
    arch = process.arch,
    request = fetch,
    publicKey = key,
    notify = () => {},
  }) {
    Object.assign(this, { dir, current, platform, arch, request, publicKey, notify });
    this.status = { current, phase: 'idle' };
  }
  publish(phase, extra = {}) {
    this.status = { current: this.current, phase, ...extra };
    this.notify(this.status);
  }
  cancel() {
    this.task?.abort();
  }
  async check() {
    if (this.task || this.status.phase === 'installing') return;
    const controller = (this.task = new AbortController());
    const { signal } = controller;
    this.publish('checking');
    const small = async (name) => {
      const chunks = [];
      await receive(
        this.request,
        base + 'latest/download/' + name,
        8192,
        AbortSignal.any([signal, AbortSignal.timeout(20000)]),
        (b) => chunks.push(b),
      );
      return Buffer.concat(chunks);
    };
    try {
      const [bytes, sig] = await Promise.all(['SHA256SUMS.txt', 'SHA256SUMS.txt.sig'].map(small));
      const offer = selectUpdate(
        bytes,
        sig,
        this.current,
        this.platform,
        this.arch,
        this.publicKey,
      );
      await mkdir(this.dir, { recursive: true });
      for (const name of await readdir(this.dir)) {
        if (filename.test(name.replace(/\.part$/, '')) && name !== offer?.name)
          await unlink(join(this.dir, name)).catch(() => {});
      }
      if (!offer) return this.publish('latest');
      const { version, name, url, digest } = offer;
      const path = join(this.dir, name);
      if (!(await matches(path, digest))) {
        this.publish('downloading', { version });
        const tmp = path + '.part';
        const file = await open(tmp, 'wx', 0o600);
        try {
          let last = 0;
          try {
            await receive(
              this.request,
              url,
              limit,
              AbortSignal.any([signal, AbortSignal.timeout(1800000)]),
              async (data, n, total) => {
                await file.writeFile(data);
                if (Date.now() - last > 300) {
                  last = Date.now();
                  this.publish('downloading', { version, n, total });
                }
              },
            );
            await file.sync();
          } finally {
            await file.close();
          }
          signal.throwIfAborted();
          if (!(await matches(tmp, digest))) throw Error('文件校验失败');
          await rename(tmp, path);
        } finally {
          await unlink(tmp).catch(() => {});
        }
      }
      signal.throwIfAborted();
      this.offer = { path, digest };
      this.publish('ready', { version });
    } catch {
      this.publish(signal.aborted ? 'idle' : 'failed');
    } finally {
      this.task = null;
    }
  }
  async install(launch) {
    if (this.status.phase !== 'ready' || !this.offer) return;
    this.publish('installing');
    const { path, digest } = this.offer;
    try {
      if (!(await matches(path, digest))) throw Error('校验失败');
      await launch(path);
    } catch {
      this.publish('failed');
    }
  }
}
