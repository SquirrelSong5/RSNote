import { blank, track, groupNotes, note } from './score.js';
export function sampleProject(D) {
  let q = blank();
  q.name = '天龙八部之宿敌 · 副本';
  q.bpm = 97;
  q.ref = { name: '许嵩 · 天龙八部之宿敌', sample: true };
  q.lyrics = D.lyrics;
  q.tracks =
    '主旋律 长笛 和声 拨弦 贝斯 底鼓 小鼓 踩镲 钟琴 风铃 延音1 延音2 延音3 延音4 延音5 延音6'
      .split(' ')
      .map((name, r) => {
        let tr = track(name, [1, 2, 0, 3, 4, 7, 8, 9, 5, 6][r] ?? 0);
        tr.aux = r >= 10;
        tr.clips = groupNotes(
          D.notes.filter((n) => n[1] === r).map(([t, , i, k, a]) => note(t, i, k, a)),
        );
        return tr;
      });
  return q;
}
