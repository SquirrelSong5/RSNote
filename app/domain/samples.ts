export type Sample = {
  id: string;
  name: string;
  file: string;
  source: string;
  license: string;
  original: string;
  ogg: string;
  sha256: string;
};
export type SamplePack = {
  cues?: import('./cues.ts').Cue[];
  name: string;
  gameVersion: string;
  samples: Sample[];
};
export type SampleInput = {
  id: string;
  name?: string;
  file?: string;
  key?: string;
  license?: string;
  source?: string;
  bytes?: Uint8Array;
};
export const publicSounds = [
  ['piano', '钢琴'],
  ['cello', '大提琴'],
  ['organ', '管风琴'],
  ['saxophone', '萨克斯'],
  ['guitar-acoustic', '原声吉他'],
  ['guitar-electric', '电吉他'],
  ['guitar-nylon', '尼龙弦吉他'],
].map(([key, title]) => ({
  key,
  title,
  license:
    'nbrosowsky / tonejs-instruments · CC BY 3.0 · https://creativecommons.org/licenses/by/3.0/',
  source:
    'https://raw.githubusercontent.com/nbrosowsky/tonejs-instruments/622c2f1c32c8cfce4158ddc3eb26e518ddef37e5/samples/' +
    key +
    '/Fs4.ogg',
}));
export const sourceLimit = 4 * 1024 * 1024;
function short(s: unknown) {
  return typeof s === 'string' && s.length <= 512 && !/[\x00-\x1f]/.test(s);
}
function audio(data: string) {
  return (
    typeof data === 'string' &&
    data.length > 0 &&
    data.length <= Math.ceil(sourceLimit / 3) * 4 &&
    data.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(data)
  );
}
export function validateSamples(list: Sample[] | undefined, ids: readonly string[]) {
  if (list === undefined) return;
  if (!Array.isArray(list) || list.length > ids.length) throw Error('音色数量无效');
  const used = new Set();
  let size = 0;
  for (const s of list) {
    if (
      !s ||
      !ids.includes(s.id) ||
      used.has(s.id) ||
      ![s.name, s.source, s.license, s.file].every(short) ||
      !s.name.trim() ||
      !s.file.trim() ||
      !/\.(wav|flac|ogg|mp3)$/i.test(s.file) ||
      /[\\/]/.test(s.file) ||
      !audio(s.original) ||
      !audio(s.ogg) ||
      !s.ogg.startsWith('T2dnUw') ||
      typeof s.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/.test(s.sha256)
    )
      throw Error('音色文件或槽位无效');
    used.add(s.id);
    size += s.original.length + s.ogg.length;
  }
  if (size > 32 * 1024 * 1024) throw Error('工程音色编码总量超过 32 MiB，请缩短采样');
}
export function mergeSamples(list: Sample[], additions: Sample[], replace = false) {
  const ids = new Set(additions.map((s) => s.id));
  if (!replace && list.some((s) => ids.has(s.id))) throw Error('已有自定义音色，请明确选择替换');
  return [...list.filter((s) => !ids.has(s.id)), ...additions];
}
export function sampleInfo(list: Sample[]) {
  return list.map(({ name, id, source, license, file, sha256 }) => ({
    name,
    id,
    source,
    license,
    file,
    sha256,
  }));
}
