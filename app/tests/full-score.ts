import { blank, clip, note, track, uid } from '../domain/score.js';
import { noteIndex } from '../ui/engineering-data.ts';
import type { CircuitBlock } from '../domain/circuit.ts';

// Independent oracle: two identical voices must still sound twice on every beat.
// The final silent onset cuts off one automatic pulse, the clip hides the last note.
export function fullScore() {
  const expected: (ReturnType<typeof note> & { r: number })[] = [];
  const tracks = [0, 1, 2, 3].map((r) => {
    const ns = Array.from({ length: 140 }, (_, j) => {
      const n = {
        ...note(j * 6, j % 2, j % 25, 0.8 - r / 10),
        tail: { kind: 'repeat', ticks: 5, step: 2 },
      };
      if (r < 2)
        for (const offset of j === 139 ? [0, 2] : [0, 2, 4]) {
          const hit = { ...n, r, t: n.t + offset };
          expected.push(hit);
        }
      return n;
    });
    return {
      ...track('声部' + r, 0),
      solo: r < 3,
      mute: r === 2,
      clips: [clip(0, 840, [...ns, note(838, 1, 14, 0), note(840, 0, 0)])],
    };
  });
  const project = { ...blank(), gameVersion: '26.1.2', revision: uid(), tracks };
  expected.sort((a, b) => a.t - b.t);
  return { project, expected };
}

export function blockEvents(blocks: CircuitBlock[]) {
  return noteIndex(blocks).notes.map(({ noteId, t, r, i, k }) => [noteId, t, r, i, k]);
}
