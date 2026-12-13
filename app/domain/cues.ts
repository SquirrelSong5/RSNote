export type Cue = {
  kind: 'vocal' | 'effect';
  t: number;
  volume: number;
  ogg: string;
  name: string;
  duration: number;
  sha256: string;
};
export type CueInput = Pick<Cue, 'kind' | 't' | 'volume' | 'name'> & { bytes: Uint8Array };
export const cueSound = (c: Cue) => 'rsnote:clip_' + c.sha256;
export const cueLimit = 64 * 1024 * 1024;
export function checkCues(cues: Cue[] = []) {
  if (!Array.isArray(cues) || cues.length > 128) throw Error('最多可添加 128 段人声或音效');
  let size = 0,
    seconds = 0;
  for (const c of cues) {
    if (
      !c ||
      !['vocal', 'effect'].includes(c.kind) ||
      typeof c.name !== 'string' ||
      !c.name.trim() ||
      c.name.length > 200 ||
      /[\x00-\x1f]/.test(c.name)
    )
      throw Error('请检查人声或音效类型与名称');
    if (
      !Number.isInteger(c.t) ||
      c.t < 0 ||
      c.t > 359999 ||
      !Number.isFinite(c.volume) ||
      c.volume <= 0 ||
      c.volume > 1
    )
      throw Error('起点需为 0–359999 整数刻，音量需大于 0 且不超过 1');
    if (
      !Number.isFinite(c.duration) ||
      c.duration <= 0 ||
      c.duration > 600 ||
      (seconds += c.duration) > 1200
    )
      throw Error('单段最长 10 分钟，合计最长 20 分钟');
    if (
      typeof c.ogg !== 'string' ||
      (size += c.ogg.length) > 28 * 1024 * 1024 ||
      c.ogg.length % 4 ||
      !/^T2dnUw[A-Za-z0-9+/]*={0,2}$/.test(c.ogg) ||
      typeof c.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/.test(c.sha256)
    )
      throw Error('音频无效或工程内音效总量过大');
  }
}
export function editCues(cues: Cue[] = [], index: number, next: Cue | null) {
  const result = cues.slice();
  if (!Number.isInteger(index) || index < 0 || index >= result.length + Number(!!next))
    throw Error('片段序号无效');
  result.splice(index, 1, ...(next ? [next] : []));
  checkCues(result);
  return result;
}
