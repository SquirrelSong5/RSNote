import { midi } from './score.js';
const enc = (s) => [...new TextEncoder().encode(s)],
  decode = (a) => new TextDecoder().decode(a),
  chunk = (a, n) => Array.from({ length: n }, (_, i) => Math.floor(a / 256 ** i) & 255),
  be = (a, n) => chunk(a, n).reverse();
const order = [0, 4, 7, 8, 9, 3, 2, 5, 6, 15, 14, 12, 13, 11, 10, 1, 16, 17, 18, 19],
  program = [0, 10, 73, 24, 32, 14, 9, 0, 0, 0, 105, 80, 115, 58, 11, 13, 56, 56, 56, 56];
function readNbs(buf) {
  const a = new Uint8Array(buf);
  let q = 0;
  function read(n = 1) {
    if (q + n > a.length) throw Error('文件不完整');
    let v = 0;
    for (let i = 0; i < n; i++) v += a[q++] * 256 ** i;
    return v;
  }
  function str() {
    let l = read(4);
    if (q + l > a.length) throw Error('NBS 文本无效');
    q += l;
    return decode(a.slice(q - l, q));
  }
  const ver = read(2) ? 0 : read();
  if (ver > 6) throw Error('暂不支持此 NBS 版本');
  const total = ver ? read() : 10;
  if (ver >= 3) read(2);
  const h = read(2);
  for (let i = 0; i < 4; i++) str();
  const tempo = read(2) / 100;
  if (!tempo) throw Error('文件速度无效');
  q += 23;
  str();
  if (ver >= 4) q += 4;
  let count = 0;
  const rows = new Map();
  let t = -1,
    step;
  while ((step = read(2))) {
    t += step;
    let r = -1,
      j;
    while ((j = read(2))) {
      if (++count > 60000) throw Error('音符超过 60000');
      r += j;
      const raw = read(),
        k = read() - 33,
        vol = ver >= 4 ? read() / 100 : 1;
      const pan = ver >= 4 ? read() : 100,
        fine = ver >= 4 ? (read(2) << 16) >> 16 : 0;
      if (raw >= total || order[raw] == null) throw Error('检测到自定义音色，RSNote只支持原版音色');
      const i = order[raw];
      if (!rows.has(r)) rows.set(r, { name: '音层 ' + (r + 1), ns: [] });
      rows.get(r).ns.push({
        time: (t * 10) / tempo,
        i,
        k,
        a: vol,
        source: { format: 'nbs', tick: t, tempo, layer: r, raw, key: k + 33, vol, pan, fine },
      });
    }
  }
  for (let i = 0; i < h && q < a.length; i++) {
    const name = str();
    if (ver >= 4) read();
    let v = read() / 100;
    if (ver >= 2) read();
    if (rows.has(i)) {
      if (name) rows.get(i).name = name;
      rows.get(i).ns.forEach((n) => {
        n.source.layerVolume = v;
        n.a *= v;
      });
    }
  }
  return [...rows.values()];
}
function writeNbs(ns, p) {
  const s = (v) => {
      const a = enc(v);
      return [...chunk(a.length, 4), ...a];
    },
    layers = [],
    cnt = new Map();
  let events = ns
    .map((n) => {
      const k = n.t + '/' + n.r,
        j = cnt.get(k) || 0;
      cnt.set(k, j + 1);
      let id = n.r + '/' + j,
        layer = layers.findIndex((l) => l.id === id);
      if (layer < 0)
        layer = layers.push({ id, name: p.tracks[n.r].name + (j ? ' ' + (j + 1) : '') }) - 1;
      return { ...n, layer };
    })
    .sort((a, b) => a.t - b.t || a.layer - b.layer);
  let end = events.at(-1).t + 1;
  if (end > 65535) throw Error('选段过长，请缩短后导出 NBS');
  let a = [
    0,
    0,
    6,
    20,
    ...chunk(end, 2),
    ...chunk(layers.length, 2),
    ...s(p.name),
    ...s(''),
    ...s(''),
    ...s(''),
    ...chunk(1000, 2),
    0,
    10,
    p.meter,
    ...Array(20).fill(0),
    ...s(''),
    0,
    0,
    0,
    0,
  ];
  let t = -1,
    r = -1;
  for (let n of events) {
    if(n.k+33<0||n.k+33>87||!order.includes(n.i)) throw Error('第 '+n.t+' 刻音高或音色超出 NBS 支持范围，请导出 MIDI');
    if (n.t !== t) {
      if (t !== -1) a.push(0, 0);
      a.push(...chunk(n.t - t, 2));
      r = -1;
      t = n.t;
    }
    a.push(
      ...chunk(n.layer - r, 2),
      order.indexOf(n.i),
      n.k + 33,
      Math.round(n.a * 100),
      100,
      0,
      0,
    );
    r = n.layer;
  }
  a.push(0, 0, 0, 0);
  for (let l of layers) a.push(...s(l.name), 0, 100, 100);
  a.push(0);
  return new Uint8Array(a);
}
function readMidi(buf) {
  const a = new Uint8Array(buf);
  let q = 0;
  function num(n = 1) {
    if (q + n > a.length) throw Error('MIDI 数据不完整');
    let v = 0;
    while (n--) v = v * 256 + a[q++];
    return v;
  }
  function variable() {
    let v = 0,
      b,
      count = 0;
    do {
      if (++count > 4) throw Error('MIDI 变长整数无效');
      b = num();
      v = v * 128 + (b & 127);
    } while (b & 128);
    return v;
  }
  if (num(4) !== 0x4d546864) throw Error('无效的 MIDI 文件');
  const header = num(4),
    format = num(2),
    tracks = num(2),
    div = num(2);
  if (
    header < 6 ||
    header + 8 > a.length ||
    !tracks ||
    tracks > 4096 ||
    !div ||
    div >= 32768 ||
    format > 1
  )
    throw Error('支持按拍计时的 MIDI 0 / 1');
  q = 8 + header;
  let count = 0;
  const tempo = [[0, 500000]],
    rows = [];
  for (let r = 0; r < tracks; r++) {
    if (num(4) !== 0x4d54726b) throw Error('MIDI 轨道错误');
    let len = num(4),
      end = q + len,
      t = 0,
      status = 0,
      title = '',
      parts = new Map(),
      active = new Map(),
      pr = Array(16).fill(0);
    if (end > a.length) throw Error('MIDI 轨道长度错误');
    while (q < end) {
      t += variable();
      let b = num();
      if (b >= 128) status = b;
      else q--;
      if (status < 128) throw Error('MIDI 状态无效');
      if (status === 255) {
        let type = num(),
          size = variable();
        if (type === 81 && size === 3) {
          const micros = num(3);
          if (!micros || tempo.length > 60000) throw Error('MIDI 速度无效或事件过多');
          tempo.push([t, micros]);
        } else {
          if (type === 3) title = decode(a.slice(q, q + size));
          q += size;
        }
        continue;
      }
      if (status === 240 || status === 247) {
        let size = variable();
        q += size;
        continue;
      }
      const op = status >> 4,
        ch = status & 15,
        key = num(),
        vel = op === 12 || op === 13 ? 0 : num();
      if (key > 127 || vel > 127) throw Error('MIDI 音符数据无效');
      if (op === 12) pr[ch] = key;
      const slot = ch * 128 + key;
      if (op === 8 || (op === 9 && !vel)) {
        const queue = active.get(slot);
        if (queue && queue.head < queue.items.length) queue.items[queue.head++].end = t;
      }
      if (op === 9 && vel) {
        if (++count > 60000) throw Error('音符超过 60000');
        let i =
          ch === 9
            ? [35, 36].includes(key)
              ? 7
              : [38, 40].includes(key)
                ? 8
                : 9
            : program.indexOf(pr[ch]);
        if (i < 0)
          i =
            pr[ch] >= 32 && pr[ch] < 40
              ? 4
              : pr[ch] >= 24 && pr[ch] < 32
                ? 3
                : pr[ch] >= 72 && pr[ch] < 80
                  ? 2
                  : 0;
        if (!parts.has(ch))
          parts.set(ch, { name: title || '音轨 ' + (rows.length + parts.size + 1), ns: [] });
        const source = { format: 'midi', tick: t, div, track: r, ch, program: pr[ch], key, vel };
        if (!active.has(slot)) active.set(slot, { head: 0, items: [] });
        active.get(slot).items.push(source);
        parts
          .get(ch)
          .ns.push({ time: t, i, k: ch === 9 ? 12 : key - midi(0, i), a: vel / 127, source });
      }
    }
    if (q !== end) throw Error('MIDI 越过轨道边界');
    rows.push(...parts.values());
  }
  tempo.sort((a, b) => a[0] - b[0]);
  const unit = div * 100000;
  tempo[0][2] = 0;
  for (let j = 1; j < tempo.length; j++) {
    const [tick, micros, time] = tempo[j - 1];
    tempo[j][2] = time + ((tempo[j][0] - tick) * micros) / unit;
  }
  function segment(t) {
    let lo = 0,
      hi = tempo.length;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (tempo[mid][0] <= t) lo = mid;
      else hi = mid;
    }
    return tempo[lo];
  }
  function at(t) {
    const [tick, micros, time] = segment(t);
    return time + ((t - tick) * micros) / unit;
  }
  for (const r of rows)
    for (const n of r.ns) {
      n.source.micros = segment(n.time)[1];
      n.time = at(n.time);
      if (n.source.end != null) n.source.duration = at(n.source.end) - n.time;
    }
  return rows;
}
function writeMidi(ns, p) {
  const variable = (t) => {
    let out = [t & 127];
    while ((t >>>= 7)) out.unshift((t & 127) | 128);
    return out;
  };
  const groups = new Map();
  for (let n of ns) {
    const k = n.r + '_' + n.i;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(n);
  }
  const a = [...enc('MThd'), ...be(6, 4), 0, 1, ...be(groups.size + 1, 2), 0, 100];
  function write(w) {
    w.push(0, 255, 47, 0);
    a.push(...enc('MTrk'), ...be(w.length, 4));
    for (let v of w) a.push(v);
  }
  write([0, 255, 81, 3, 7, 161, 32]);
  let channel = 0;
  for (let notes of groups.values()) {
    let { r, i } = notes[0],
      ch = [7, 8, 9].includes(i) ? 9 : channel++ % 15;
    if (ch >= 9 && ![7, 8, 9].includes(i)) ch++;
    const title = enc(p.tracks[r].name),
      w = [0, 255, 3, ...variable(title.length), ...title, 0, 192 + ch, program[i]];
    let events = [];
    for (const n of notes) {
      let key = ch === 9 ? (n.source?.ch===9 && n.source.i===i && Number.isInteger(n.source.key) && n.source.key>=0 && n.source.key<=127 ? n.source.key : [36, 38, 42][i - 7]) : midi(n.k, i);
      events.push(
        [n.t * 20, 144 + ch, key, Math.max(1, Math.round(n.a * 127))],
        [n.t * 20 + 18, 128 + ch, key, 0],
      );
    }
    let t = 0;
    for (const [v, ...msg] of events.sort((a, b) => a[0] - b[0])) {
      w.push(...variable(v - t), ...msg);
      t = v;
    }
    write(w);
  }
  return new Uint8Array(a);
}
function readLyrics(text) {
  let rows = [];
  for (const l of text.split(/\r?\n/)) {
    const name = l.replace(/\[.*?\]/g, '').trim();
    for (const m of l.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g))
      if (name) rows.push([+m[1] * 600 + +m[2] * 10, name]);
  }
  if (
    !rows.length ||
    rows.length > 50000 ||
    rows.some(([t, l]) => !Number.isFinite(t) || t > 360000 || l.length > 1024)
  )
    throw Error('请检查 LRC 时间戳或行长');
  return rows.sort((a, b) => a[0] - b[0]);
}

export { enc, chunk, writeMidi, writeNbs, readNbs, readMidi, readLyrics };
