// AIFF PCM, as published by the University of Iowa. The audio stays in the
// source channel layout and every stored frame is decoded.
export function decodeAiff(input: Uint8Array) {
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const is = (at: number, name: string) =>
    Array.from(name).every((letter, i) => input[at + i] === letter.charCodeAt(0));
  const invalid = () => Error('AIFF 原录音格式或长度无效');
  if (view.byteLength < 12 || !is(0, 'FORM') || !is(8, 'AIFF')) throw invalid();
  const end = view.getUint32(4) + 8;
  if (end > view.byteLength) throw invalid();
  let channels = 0;
  let frames = 0;
  let sampleRate = 0;
  let soundStart = 0;
  let soundEnd = 0;
  let bits = 0;
  for (let at = 12; at + 8 <= end;) {
    const length = view.getUint32(at + 4);
    const from = at + 8;
    const to = from + length;
    if (to > end) throw invalid();
    if (is(at, 'COMM')) {
      bits = view.getUint16(from + 6);
      // Iowa publishes 16-bit originals and 24-bit post-2012 single-note files.
      if (channels || length < 18 || (bits !== 16 && bits !== 24)) throw invalid();
      channels = view.getUint16(from);
      frames = view.getUint32(from + 2);
      const exponent = view.getUint16(from + 8) - 16383;
      const mantissa = view.getUint32(from + 10) * 2 ** 32 + view.getUint32(from + 14);
      sampleRate = mantissa * 2 ** (exponent - 63);
    }
    if (is(at, 'SSND')) {
      if (soundStart || length < 8) throw invalid();
      soundStart = from + 8 + view.getUint32(from);
      soundEnd = to;
    }
    at = to + (length % 2);
  }
  if (
    !frames ||
    channels < 1 ||
    channels > 2 ||
    !Number.isInteger(sampleRate) ||
    sampleRate < 8000 ||
    sampleRate > 48000 ||
    frames > sampleRate * 90 ||
    !soundStart ||
    soundStart + frames * channels * (bits / 8) > soundEnd
  )
    throw invalid();
  const width = bits / 8;
  const channelData = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let frame = 0, offset = soundStart; frame < frames; frame++) {
    for (const channel of channelData) {
      channel[frame] =
        width === 2
          ? view.getInt16(offset) / 32768
          : ((view.getInt8(offset) << 16) | (input[offset + 1] << 8) | input[offset + 2]) / 8388608;
      offset += width;
    }
  }
  return { sampleRate, channelData };
}
