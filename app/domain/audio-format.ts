export type AudioFormat = 'wav' | 'vorbis' | 'opus' | 'flac' | 'aiff' | 'mp3';

const ascii = (bytes: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...bytes.subarray(start, end));

// The first Ogg page carries one identification packet. Its header starts at
// byte 27 + segment count, which is byte 28 for single-segment first pages.
function oggCodec(bytes: Uint8Array) {
  const start = 27 + (bytes[26] ?? 0);
  if (ascii(bytes, start, start + 8) === 'OpusHead') return 'opus';
  if (bytes[start] === 1 && ascii(bytes, start + 1, start + 7) === 'vorbis') return 'vorbis';
  return undefined;
}

/** Sniff the container from the first bytes. Anything unknown is tried as MP3. */
export function audioFormat(bytes: Uint8Array): AudioFormat | undefined {
  const magic = ascii(bytes, 0, 4);
  if (magic === 'RIFF') return 'wav';
  if (magic === 'fLaC') return 'flac';
  if (magic === 'FORM') return 'aiff';
  if (magic === 'OggS') return oggCodec(bytes);
  return 'mp3';
}

/** Mono Ogg Vorbis is what resource packs play, so it can be kept byte for byte. */
export function isMonoVorbis(bytes: Uint8Array) {
  return audioFormat(bytes) === 'vorbis' && bytes[27 + bytes[26] + 11] === 1;
}

/** File extensions that may hold each format. */
export const audioExtensions: Record<AudioFormat, string[]> = {
  wav: ['wav'],
  vorbis: ['ogg'],
  opus: ['opus', 'ogg'],
  flac: ['flac'],
  aiff: ['aiff', 'aif'],
  mp3: ['mp3'],
};
