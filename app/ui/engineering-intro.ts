import { introFiles } from '../domain/intro.ts';
import type { CircuitPlan } from '../domain/circuit.ts';

export async function exportIntro(plan: CircuitPlan, project: Parameters<typeof introFiles>[1]) {
  const { manifest, files } = await introFiles(plan, project);
  return {
    data: await window.desktop.zip(files),
    message:
      '已导出片头 · ' +
      manifest.stations.length +
      ' 台 · 含结构和对照表' +
      (manifest.needsPack ? ' · 需启用正片音色包' : ''),
  };
}
