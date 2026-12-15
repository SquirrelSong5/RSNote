import type { AssetProgress, Report } from '../native/asset-transfer.ts';

const pending = new Map<string, ReturnType<typeof start>>();
const reports = new Map<string, Report>();
let listening = false;

export function activeDownload(version: string) {
  return pending.get(version);
}

export function downloadAssets(version: string, action: 'cache' | 'refresh') {
  const current = activeDownload(version);
  if (current) return current;
  const job = start(version, action);
  pending.set(version, job);
  return job;
}

function start(version: string, action: 'cache' | 'refresh') {
  if (!listening) {
    window.desktop.onAssetProgress((request, progress) => reports.get(request)?.(progress));
    listening = true;
  }
  const request = crypto.randomUUID();
  const listeners = new Set<Report>();
  let latest: AssetProgress = { stage: '正在准备资源…' };
  reports.set(request, (progress) => {
    latest = progress;
    for (const listener of listeners) listener(progress);
  });
  const done = window.desktop
    .assets(action, version, request)
    .then((result) => {
      if (result.version !== version) throw Error('资源版本不匹配');
    })
    .finally(() => {
      reports.delete(request);
      pending.delete(version);
      listeners.clear();
    });
  return {
    done,
    subscribe(listener: Report) {
      listeners.add(listener);
      listener(latest);
      return () => listeners.delete(listener);
    },
  };
}

function bytes(n: number) {
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KiB';
  return (n / 1048576).toFixed(2) + ' MiB';
}

export function progressText({ stage, received, total }: AssetProgress) {
  if (received === undefined) return stage;
  if (!total) return stage + ' · 已接收 ' + bytes(received);
  return (
    stage +
    ' · ' +
    bytes(received) +
    ' / ' +
    bytes(total) +
    ' · ' +
    Math.floor((received / total) * 100) +
    '%'
  );
}
