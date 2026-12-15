export type NbtCompound = { type: 'compound'; value: Record<string, NbtTag> };
export type NbtTag =
  | { type: 'byte' | 'short' | 'int'; value: number }
  | { type: 'float' | 'double'; value: number | string }
  | { type: 'long' | 'string'; value: string }
  | { type: 'byteArray' | 'intArray'; value: number[] }
  | { type: 'longArray'; value: string[] }
  | { type: 'list'; element: NbtType; value: NbtTag[] }
  | NbtCompound;
export type NbtType = NbtTag['type'] | 'end';

const tags = ['end', 'byte', 'short', 'int', 'long', 'float', 'double', 'byteArray',
  'string', 'list', 'compound', 'intArray', 'longArray'] as const satisfies readonly NbtType[];
const limit = 64 * 1024 * 1024;
const nodeLimit = 2_000_000;
const depthLimit = 512;
const invalid = (message: string) => Error('NBT ' + message);

export function nbtRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![null, Object.prototype].includes(Object.getPrototypeOf(value))) throw invalid('expected an object');
  return value as Record<string, unknown>;
}

function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
    throw invalid('integer out of range');
  return value;
}

function long(value: unknown) {
  if (typeof value !== 'string' || !/^-?(?:0|[1-9][0-9]{0,18})$/.test(value))
    throw invalid('long requires a signed decimal string');
  const n = BigInt(value);
  if (n < -(1n << 63n) || n >= 1n << 63n) throw invalid('long out of range');
  return n;
}

function checkFloat(type: 'float' | 'double', value: unknown): number | string {
  if (typeof value === 'number' && Number.isFinite(value) &&
      (type === 'double' || Number.isFinite(Math.fround(value)))) {
    if (Object.is(value, -0)) return type === 'float' ? '0x80000000' : '0x8000000000000000';
    return type === 'float' ? Math.fround(value) : value;
  }
  if (typeof value === 'string' && /^0x[0-9a-f]+$/i.test(value) &&
      value.length === (type === 'float' ? 10 : 18)) {
    const bits = new DataView(new ArrayBuffer(8));
    if (type === 'float') bits.setUint32(0, Number(value));
    else bits.setBigUint64(0, BigInt(value));
    const n = type === 'float' ? bits.getFloat32(0) : bits.getFloat64(0);
    return Number.isFinite(n) && !Object.is(n, -0) ? n : value.toLowerCase();
  }
  throw invalid('invalid floating-point value');
}

export function readNbtTag(input: unknown): NbtTag {
  let count = 0;
  function read(input: unknown, depth: number): NbtTag {
    if (++count > nodeLimit || depth > depthLimit) throw invalid('tag nesting or count exceeds limit');
    const { type, value, element } = nbtRecord(input);
    switch (type) {
      case 'byte': return { type, value: integer(value, -128, 127) };
      case 'short': return { type, value: integer(value, -32768, 32767) };
      case 'int': return { type, value: integer(value, -2147483648, 2147483647) };
      case 'long': return { type, value: long(value).toString() };
      case 'float':
      case 'double': return { type, value: checkFloat(type, value) };
      case 'string':
        if (typeof value !== 'string') throw invalid('expected a string');
        return { type, value };
      case 'byteArray':
      case 'intArray':
      case 'longArray':
        if (!Array.isArray(value) || value.length > limit / (type === 'longArray' ? 8 : type === 'intArray' ? 4 : 1))
          throw invalid('array size exceeds limit');
        if (type === 'longArray') return { type, value: Array.from(value, v => long(v).toString()) };
        return type === 'byteArray'
          ? { type, value: Array.from(value, v => integer(v, -128, 127)) }
          : { type, value: Array.from(value, v => integer(v, -2147483648, 2147483647)) };
      case 'list': {
        if (!Array.isArray(value) || value.length > nodeLimit - count || !tags.includes(element as NbtType))
          throw invalid('invalid list');
        const items = Array.from(value, item => {
          const tag = read(item, depth + 1);
          if (tag.type !== element) throw invalid('list element type mismatch');
          return tag;
        });
        return { type, element: element as NbtType, value: items };
      }
      case 'compound':
        return { type, value: Object.fromEntries(Object.entries(nbtRecord(value))
          .map(([key, item]) => [key, read(item, depth + 1)])) };
      default: throw invalid('unknown tag type');
    }
  }
  return read(input, 0);
}

export function readNbt(bytes: Uint8Array): { name: string; tag: NbtCompound } {
  if (bytes.byteLength > limit) throw invalid('input exceeds 64 MiB');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0, count = 0;
  function take(size: number) {
    const begin = offset;
    offset += size;
    if (offset > view.byteLength) throw invalid('truncated input');
    return begin;
  }
  const byte = () => view.getUint8(take(1));
  function utf() {
    const end = view.getUint16(take(2)) + offset;
    if (end > view.byteLength) throw invalid('truncated string');
    let text = '';
    function continuation() {
      if (offset >= end) throw invalid('invalid modified UTF-8');
      const b = byte();
      if ((b & 192) !== 128) throw invalid('invalid modified UTF-8');
      return b & 63;
    }
    while (offset < end) {
      const b = byte();
      if (b < 128) text += String.fromCharCode(b);
      else if (b < 224 && b >= 192) text += String.fromCharCode(((b & 31) << 6) | continuation());
      else if (b < 240 && b >= 224) text += String.fromCharCode(((b & 15) << 12) | (continuation() << 6) | continuation());
      else throw invalid('invalid modified UTF-8');
    }
    return text;
  }
  function length(width: number) {
    const n = view.getInt32(take(4));
    if (n < 0 || n > (view.byteLength - offset) / width) throw invalid('invalid collection length');
    return n;
  }
  function payload(type: NbtType, depth: number): NbtTag {
    if (++count > nodeLimit || depth > depthLimit) throw invalid('tag nesting or count exceeds limit');
    switch (type) {
      case 'byte': return { type, value: view.getInt8(take(1)) };
      case 'short': return { type, value: view.getInt16(take(2)) };
      case 'int': return { type, value: view.getInt32(take(4)) };
      case 'long': return { type, value: view.getBigInt64(take(8)).toString() };
      case 'float':
      case 'double': {
        const pos = take(type === 'float' ? 4 : 8);
        const value = type === 'float' ? view.getFloat32(pos) : view.getFloat64(pos);
        if (Number.isFinite(value) && !Object.is(value, -0)) return { type, value };
        const bits = type === 'float' ? view.getUint32(pos) : view.getBigUint64(pos);
        return { type, value: '0x' + bits.toString(16).padStart(type === 'float' ? 8 : 16, '0') };
      }
      case 'byteArray':
        return { type, value: Array.from({ length: length(1) }, () => view.getInt8(take(1))) };
      case 'intArray':
        return { type, value: Array.from({ length: length(4) }, () => view.getInt32(take(4))) };
      case 'longArray':
        return { type, value: Array.from({ length: length(8) }, () => view.getBigInt64(take(8)).toString()) };
      case 'string': return { type, value: utf() };
      case 'list': {
        const element = tags[byte()], n = length(1);
        if (!element || (element === 'end' && n) || n > nodeLimit - count) throw invalid('invalid list');
        return { type, element, value: Array.from({ length: n }, () => payload(element, depth + 1)) };
      }
      case 'compound': {
        const value: NbtCompound['value'] = {};
        for (let code = byte(); code; code = byte()) {
          const key = utf();
          if (Object.hasOwn(value, key)) throw invalid('duplicate compound field ' + key);
          Object.defineProperty(value, key, { value: payload(tags[code], depth + 1), enumerable: true,
            writable: true, configurable: true });
        }
        return { type, value };
      }
      default: throw invalid('unknown tag type');
    }
  }
  if (byte() !== 10) throw invalid('root must be a compound');
  const name = utf(), tag = payload('compound', 0) as NbtCompound;
  if (offset !== view.byteLength) throw invalid('trailing input');
  return { name, tag };
}

export function writeNbt(input: NbtCompound, name = ''): Uint8Array {
  const root = readNbtTag(input);
  if (root.type !== 'compound') throw invalid('root must be a compound');
  let bytes = new Uint8Array(4096), view = new DataView(bytes.buffer), offset = 0;
  function reserve(size: number) {
    const begin = offset;
    offset += size;
    if (offset > limit) throw invalid('output exceeds 64 MiB');
    if (offset > bytes.length) {
      const expanded = new Uint8Array(Math.max(offset, bytes.length * 2));
      expanded.set(bytes);
      bytes = expanded;
      view = new DataView(bytes.buffer);
    }
    return begin;
  }
  function byte(n: number) {
    const pos = reserve(1);
    view.setUint8(pos, n);
  }
  function int(n: number) {
    const pos = reserve(4);
    view.setInt32(pos, n);
  }
  function utf(s: string) {
    const pos = reserve(2);
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c > 0 && c < 128) byte(c);
      else {
        if (c < 2048) byte(192 | (c >> 6));
        else {
          byte(224 | (c >> 12));
          byte(128 | ((c >> 6) & 63));
        }
        byte(128 | (c & 63));
      }
      if (offset - pos - 2 > 65535) throw invalid('modified UTF-8 string exceeds 65535 bytes');
    }
    view.setUint16(pos, offset - pos - 2);
  }
  function payload(tag: NbtTag) {
    switch (tag.type) {
      case 'byte': byte(tag.value); break;
      case 'short': {
        const pos = reserve(2);
        view.setInt16(pos, tag.value);
        break;
      }
      case 'int': int(tag.value); break;
      case 'long': {
        const pos = reserve(8);
        view.setBigInt64(pos, BigInt(tag.value));
        break;
      }
      case 'float':
      case 'double': {
        const pos = reserve(tag.type === 'float' ? 4 : 8);
        if (tag.type === 'float') {
          if (typeof tag.value === 'string') view.setUint32(pos, Number(tag.value));
          else view.setFloat32(pos, tag.value);
        } else if (typeof tag.value === 'string') view.setBigUint64(pos, BigInt(tag.value));
        else view.setFloat64(pos, tag.value);
        break;
      }
      case 'string': utf(tag.value); break;
      case 'byteArray':
        int(tag.value.length);
        for (const n of tag.value) byte(n);
        break;
      case 'intArray':
        int(tag.value.length);
        for (const n of tag.value) int(n);
        break;
      case 'longArray':
        int(tag.value.length);
        for (const n of tag.value) {
          const pos = reserve(8);
          view.setBigInt64(pos, BigInt(n));
        }
        break;
      case 'list':
        byte(tags.indexOf(tag.element));
        int(tag.value.length);
        for (const item of tag.value) payload(item);
        break;
      case 'compound':
        for (const [key, value] of Object.entries(tag.value)) {
          byte(tags.indexOf(value.type));
          utf(key);
          payload(value);
        }
        byte(0);
    }
  }
  byte(10);
  utf(name);
  payload(root);
  return bytes.slice(0, offset);
}
