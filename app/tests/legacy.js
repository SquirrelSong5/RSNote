import { blank, track, clip, note } from '../domain/score.js';
export function sketch() {
  const q = blank();
  q.name = '月下小调';
  const parts = [
    [
      '旋律',
      0,
      [
        [0, 8],
        [3, 10],
        [6, 13],
        [9, 15],
        [12, 18],
        [16, 15],
        [18, 13],
        [21, 10],
        [24, 8],
        [27, 6],
        [30, 8],
        [32, 10],
        [36, 13],
        [39, 15],
        [42, 17],
        [45, 15],
        [48, 13],
        [52, 10],
        [54, 8],
        [57, 6],
      ],
    ],
    [
      '分解和弦',
      1,
      [6, 3, 1, 6, 6].flatMap((k, j) =>
        [0, 7, 12, j === 1 ? 15 : 16, 12, 7].map((offset, i) => [12 * j + 2 * i, k + offset]),
      ),
    ],
    [
      '低音',
      4,
      [
        [0, 6],
        [9, 13],
        [12, 3],
        [21, 10],
        [24, 1],
        [33, 8],
        [36, 6],
        [45, 13],
        [48, 6],
        [54, 13],
      ],
    ],
    ['节奏', 7, Array.from({ length: 10 }, (_, j) => [j * 6, 12])],
  ];
  q.tracks = parts.map(([name, i, notes], j) => {
    const tr = track(name, i);
    tr.clips = [
      clip(
        0,
        60,
        notes.map(([t, k]) => note(t, i, k, [0.62, 0.32, 0.44, 0.34][j])),
      ),
    ];
    return tr;
  });
  // Demonstrate each articulation on a fresh copy without changing existing drafts.
  const melody = q.tracks[0].clips[0].ns;
  for (const [t, ticks, kind, i, step] of [
    [0, 8, 'hold', 0],
    [12, 10, 'fade', 2],
    [30, 7, 'repeat', 0, 3],
    [45, 8, 'fade', 2],
  ]) {
    const n = melody.find((n) => n.t === t);
    n.i = i;
    n.tail = { kind, ticks };
    if (step) n.tail.step = step;
  }
  return q;
}
