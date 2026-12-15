import { voices } from '../domain/catalog.js';
import { createHash } from 'node:crypto';

export type AssetProgress = { stage: string; received?: number; total?: number };
export type Report = (progress: AssetProgress) => void;
export const manifest = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';

// One denominator per stage. Parallel notes contribute deltas to a shared counter.
export function transfer(report: Report | undefined, stage: string, sizes?: number[]) {
  let received = 0,
    last = -Infinity;
  let total = sizes?.every((n) => Number.isSafeInteger(n) && n > 0)
    ? sizes.reduce((sum, n) => sum + n, 0)
    : undefined;
  function emit(force = false) {
    const now = performance.now();
    if (!report || (!force && now - last < 100)) return;
    last = now;
    report({ stage, received, total: received <= total ? total : undefined });
  }
  emit();
  return (delta: number, done: boolean, length?: number) => {
    if (!sizes && length > 0 && Number.isSafeInteger(length)) total = length;
    received += delta;
    emit(done || received === delta);
  };
}

export async function fetchBytes(
  url: string,
  sha?: string,
  size?: number,
  limit = 8 * 1024 * 1024,
  progress?: ReturnType<typeof transfer>,
) {
  if (
    !/^https:\/\/(piston-meta\.mojang\.com|piston-data\.mojang\.com|resources\.download\.minecraft\.net)\//.test(
      url,
    ) ||
    size > limit ||
    (url !== manifest && !/^[a-f0-9]{40}$/.test(sha))
  )
    throw Error('资源地址或摘要无效');
  const signal = AbortSignal.timeout(limit > 32 * 1024 * 1024 ? 600000 : 120000);
  try {
    const response = await fetch(url, { redirect: 'error', signal });
    if (!response.ok || !response.body) throw Error('官方资源请求失败 ' + response.status);
    // Fetch transparently decompresses encoded responses. Their wire length is not a denominator.
    const length =
      size ||
      (!response.headers.get('content-encoding') &&
        Number(response.headers.get('content-length'))) ||
      undefined;
    const chunks: Uint8Array[] = [];
    let total = 0;
    for await (const part of response.body) {
      total += part.length;
      if (total > limit) throw Error('资源过大');
      chunks.push(part);
      progress?.(part.length, false, length);
    }
    progress?.(0, true, length);
    const data = Buffer.concat(chunks);
    if ((size && total !== size) || (sha && createHash('sha1').update(data).digest('hex') !== sha))
      throw Error('资源校验失败，请重试');
    return data;
  } catch (err) {
    if (signal.aborted || err.name === 'TimeoutError') throw Error('下载超时，请重试');
    throw err;
  }
}

type Resource = { size: number; hash: string };
export async function sounds(idx: { url: string; sha1: string; size: number }, report?: Report) {
  const index = await fetchBytes(
    idx.url,
    idx.sha1,
    idx.size,
    32 * 1024 * 1024,
    transfer(report, '下载资源索引'),
  );
  const { objects } = JSON.parse(index.toString());
  function object(name: string): Resource {
    const item = objects['minecraft/' + name];
    if (!item?.hash) throw Error('官方索引缺少 ' + name);
    return item;
  }
  function read({ hash, size }: Resource, progress: ReturnType<typeof transfer>) {
    return fetchBytes(
      'https://resources.download.minecraft.net/' + hash.slice(0, 2) + '/' + hash,
      hash,
      size,
      undefined,
      progress,
    );
  }
  const events = JSON.parse(
    (await read(object('sounds.json'), transfer(report, '下载音色列表'))).toString(),
  );
  const bank: Record<string, string> = {},
    missing: string[] = [];
  const notes = voices.flatMap(({ id }) => {
    const s = events['block.note_block.' + id]?.sounds[0];
    if (!s) {
      missing.push(id);
      return [];
    }
    return [{ id, item: object('sounds/' + (s.name ?? s).replace(/^minecraft:/, '') + '.ogg') }];
  });
  const progress = transfer(
    report,
    '下载音色',
    notes.map(({ item }) => item.size),
  );
  for (let j = 0; j < notes.length; j += 4) {
    await Promise.all(
      notes.slice(j, j + 4).map(async ({ id, item }) => {
        const data = await read(item, progress);
        if (data.toString('ascii', 0, 4) !== 'OggS') throw Error('无效音频');
        bank[id] = data.toString('base64');
      }),
    );
  }
  if (!bank.harp) throw Error('该版本缺少基础音色');
  return { bank, missing };
}
