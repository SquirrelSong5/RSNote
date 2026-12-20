import { createOpusDecoder } from '@audio/decode-opus/core';

// Ogg Opus (RFC 7845) demuxing in plain code. Only libopus itself comes from
// @audio/decode-opus/core (MIT, libopus BSD-3-Clause), so no prebundled copy of
// the LGPL codec-parser enters the build.

type Page = { granule: bigint; serial: number; packets: Uint8Array[]; continued: boolean; open: boolean };

function* pages(bytes: Uint8Array): Generator<Page> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at + 27 <= bytes.length) {
    if (view.getUint32(at) !== 0x4f676753) throw Error('Ogg 页面无效');
    const flags = bytes[at + 5];
    const granule = view.getBigInt64(at + 6, true);
    const serial = view.getUint32(at + 14, true);
    const count = bytes[at + 26];
    let body = at + 27 + count;
    if (body > bytes.length) throw Error('Ogg 文件不完整');
    const packets: Uint8Array[] = [];
    let start = body;
    let open = false;
    for (let i = 0; i < count; i++) {
      const lace = bytes[at + 27 + i];
      body += lace;
      open = lace === 255;
      if (!open) {
        packets.push(bytes.subarray(start, body));
        start = body;
      }
    }
    if (body > bytes.length) throw Error('Ogg 文件不完整');
    if (open) packets.push(bytes.subarray(start, body));
    yield { granule, serial, packets, continued: (flags & 1) === 1, open };
    at = body;
  }
}

/** Split a single logical Ogg stream into packets and the final granule position. */
function packets(bytes: Uint8Array) {
  const list: Uint8Array[] = [];
  let serial: number | undefined;
  let carry: Uint8Array | undefined;
  let granule = -1n;
  for (const page of pages(bytes)) {
    serial ??= page.serial;
    if (page.serial !== serial) throw Error('暂不支持多路 Ogg 音频');
    page.packets.forEach((packet, index) => {
      const last = index === page.packets.length - 1;
      if (index === 0 && page.continued && carry) {
        const joined = new Uint8Array(carry.length + packet.length);
        joined.set(carry);
        joined.set(packet, carry.length);
        packet = joined;
        carry = undefined;
      }
      if (last && page.open) carry = packet;
      else list.push(packet);
    });
    if (page.granule >= 0n) granule = page.granule;
  }
  return { list, granule };
}

export async function decodeOggOpus(bytes: Uint8Array) {
  const { list, granule } = packets(bytes);
  const head = list[0];
  const ascii = (a: Uint8Array) => String.fromCharCode(...a);
  if (!head || head.length < 19 || ascii(head.subarray(0, 8)) !== 'OpusHead' || head[8] >> 4)
    throw Error('Opus 头信息无效');
  if (!list[1] || ascii(list[1].subarray(0, 8)) !== 'OpusTags') throw Error('Opus 标签缺失');
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const channels = head[9];
  const preSkip = view.getUint16(10, true);
  const outputGain = view.getInt16(16, true);
  const family = head[18];
  const layout =
    family === 0
      ? {}
      : head.length >= 21 + channels
        ? {
            streamCount: head[19],
            coupledStreamCount: head[20],
            channelMappingTable: head.subarray(21, 21 + channels),
          }
        : undefined;
  if (!layout) throw Error('Opus 声道映射无效');
  const decoder = await createOpusDecoder();
  try {
    decoder.configure({ channels, preSkip, outputGain, ...layout });
    const result = decoder.decodeFrames(list.slice(2));
    if (result.errors.length) throw Error('Opus 音频损坏：' + result.errors[0].message);
    // The last granule position counts the pre-skip and marks where the audio ends.
    const end = granule >= 0n ? Number(granule) - preSkip : result.samplesDecoded;
    const length = Math.max(0, Math.min(result.samplesDecoded, end));
    return {
      sampleRate: result.sampleRate,
      channelData: result.channelData.map((channel) => channel.subarray(0, length)),
    };
  } finally {
    decoder.free();
  }
}
