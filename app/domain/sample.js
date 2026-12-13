import { blank, clip, note, track } from './score.js';

// 山谷来信 · Original RSNote score. D major, 100 bpm, 6 redstone ticks per beat.
// Each phrase is an editable clip. A rest in the lead leaves space for a reply.
const harmony = {
  D: [8, 12, 15, 19],
  A: [3, 7, 10, 13],
  Bm: [5, 8, 12, 15],
  G: [1, 5, 8, 12],
  Em: [10, 13, 17, 20],
  Fsm: [12, 15, 19, 22],
};
const progression = 'D A Bm G Em Fsm G A Bm G D A Em G A D'.split(' ');
const melody = [
  [12, 0, 15, 17, 0, 0, 15, 10],
  [7, 0, 10, 0, 0, 8, 7, 3],
  [5, 0, 12, 15, 0, 12, 8, 0],
  [10, 8, 0, 5, 0, 0, 0, 0],
  [10, 0, 13, 17, 0, 15, 13, 10],
  [12, 0, 15, 19, 0, 0, 17, 15],
  [13, 12, 0, 8, 10, 0, 12, 0],
  [7, 0, 10, 0, 0, 0, 0, 3],
  [17, 0, 20, 22, 0, 0, 20, 15],
  [17, 0, 12, 0, 0, 13, 12, 8],
  [12, 15, 0, 19, 0, 17, 15, 12],
  [10, 7, 0, 3, 0, 0, 0, 0],
  [10, 0, 13, 17, 0, 20, 17, 13],
  [12, 8, 0, 5, 0, 0, 8, 12],
  [10, 0, 7, 0, 3, 0, 7, 10],
  [8, 0, 0, 0, 0, 0, 0, 0],
];
const parts = [
  ['主旋律', 0],
  ['山谷回声', 2],
  ['分解和弦', 3],
  ['低音', 4],
  ['星点', 6],
  ['和声', 1],
  ['底鼓', 7],
  ['踩镲', 9],
];
export const sampleTitle = '山谷来信';
export const sampleTicks = 400;

export function sampleProject() {
  const q = blank();
  q.name = sampleTitle;
  q.tracks = parts.map(([name, i]) => track(name, i));
  for (const [bar, symbol] of progression.entries()) {
    const time = bar * 24,
      chord = harmony[symbol],
      last = bar === 15,
      lift = bar >= 8 && bar < 14;
    if (bar % 4 === 0) q.marks.push({ t: time, name: ['晨雾', '回声', '越岭', '归途'][bar / 4] });
    function put(r, offset, key, level, tail) {
      const tr = q.tracks[r];
      let c = tr.clips.at(-1);
      const start = Math.floor(bar / 4) * 96;
      if (!c || c.a !== start)
        tr.clips.push((c = clip(start, start === 288 ? sampleTicks : start + 96)));
      const n = note(time + offset, tr.i, key, level);
      if (tail) n.tail = { kind: 'fade', ticks: tail };
      c.ns.push(n);
    }
    melody[bar].forEach((key, j) => {
      if (key)
        put(0, 3 * j, key, j % 4 === 0 ? 0.54 : 0.4, last ? 14 : melody[bar][j + 1] === 0 ? 5 : 0);
    });
    if (!last) {
      const reply = bar % 4 === 3 ? [10, 12, 15, 10] : [chord[1], chord[2], chord[1], chord[0]];
      reply.forEach((key, j) => put(1, 12 + j * 3, key, 0.13 + j * 0.022));
    }
    (last ? [0, 1, 2, 3] : [0, 2, 1, 3, 2, 1, 2, 3]).forEach((v, j) =>
      put(2, j * 3, chord[v], j % 4 === 0 ? 0.26 : 0.16),
    );
    put(3, 0, chord[0], 0.36, last ? 12 : 7);
    if (!last) put(3, 12, bar % 2 ? chord[0] : chord[2], 0.28, 5);
    if (lift || bar % 2 === 1) put(4, last ? 12 : 9, chord[0], 0.086);
    if (bar >= 4) for (const key of chord.slice(1, 3)) put(5, 0, key, 0.1, last ? 15 : 9);
    if (bar >= 2 && !last) {
      put(6, 0, 12, 0.32);
      put(6, 12, 12, 0.24);
      if (lift) put(6, 21, 12, 0.14);
      for (const t of lift ? [3, 6, 9, 15, 18, 21] : [6, 18])
        put(7, t, 12, t % 6 === 0 ? 0.095 : 0.05);
    }
  }
  return q;
}
