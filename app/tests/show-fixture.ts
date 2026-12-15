import { blank, clip, note, uid } from '../domain/score.js';
import { editShow, emptyShow, type ShowPatch, type Cloud, type XYZ } from '../domain/show.ts';

export function rehearsal() {
  const notes = Array.from({ length: 9 }, (_, i) => note(i * 5, 0, 5 + i));
  const q = {
    ...blank(),
    revision: uid(),
    name: '观众试排',
    gameVersion: '26.1.2',
    buildLayout: 'straight' as const,
    stage: [{ kind: 'light', level: 4, t: 2 }],
  };
  q.tracks[0].clips.push(clip(0, 50, notes));
  const layer = (id: string, at: XYZ, color: string): Cloud => ({
    id,
    at,
    color,
    radius: 0.12,
    life: [0, 80],
    points: [[0, 0, 0]],
  });
  const bird: XYZ[] = [];
  const path = [
    [-3, 0.9],
    [-0.5, 0.27],
    [0.2, -0.08],
    [1.7, 0.95],
    [2.24, 0.85],
    [2.74, 0.42],
    [2.08, 0.49],
    [1, -0.57],
    [0.18, -0.99],
    [-0.8, -0.51],
    [-2.62, -0.47],
    [-1.64, -0.07],
    [-3, 0.9],
    [0.18, -0.99],
    [0.2, -0.08],
    [1, -0.57],
    [1.7, 0.95],
  ];
  for (let i = 1; i < path.length; i++) {
    const [x, y] = path[i - 1],
      [u, v] = path[i],
      n = Math.ceil(Math.hypot(u - x, v - y) / 0.14);
    for (let j = 0; j < n; j++) bird.push([x + ((u - x) * j) / n, y + ((v - y) * j) / n, 0]);
  }
  const patch: ShowPatch = {
    version: 1,
    screen: { id: '屏幕', at: [17.25, 2.8, -4], width: 1.1, height: 1.2, color: '#e6817d' },
    views: [
      { id: '正面', position: [{ t: 0, v: [16, 2, 18] }], look: [{ t: 0, v: [0, 6, 0] }], fov: 34 },
      {
        id: '侧面',
        position: [{ t: 0, v: [26, 2, 18] }],
        look: [{ t: 0, v: [-24, 6, 0] }],
        fov: 34,
      },
      {
        id: '移动',
        position: [
          { t: 0, v: [10, 3, 18] },
          { t: 24, v: [14, 3, 18] },
          { t: 32, v: [14, 3, 18] },
          { t: 48, v: [19, 3, 18] },
        ],
        look: [
          { t: 0, v: [10, 4, 0] },
          { t: 48, v: [-6, 4, 0] },
          { t: 64, v: [-18, 5, 0] },
        ],
        offset: [
          { t: 64, v: [0, 0, 0] },
          { t: 80, v: [1, 0.5, 0] },
        ],
        fov: 40,
      },
    ],
    layers: [
      {
        ...layer('折线', [16, 7, 0], '#ffdf91'),
        radius: 0.075,
        points: bird,
        seed: 345,
        pulse: { decay: 8, scatter: [0.85, 0.5, 1] },
        keys: [
          {
            t: 40,
            spin: [0, 0, 0],
            color: '#6effda',
            points: Array.from(
              { length: 100 },
              (_, i) => [i * 0.08 - 4, Math.sin(i * 0.14), Math.cos(i * 0.14)] as XYZ,
            ),
          },
          { t: 79, spin: [0, 0, 0.25] },
        ],
      },
      {
        ...layer('转头', [1, 1.5, -6], '#66bfff'),
        actor: true,
        turn: true,
        points: [
          [0, 0, 0],
          [0.22, 0, 0],
        ],
      },
      { ...layer('随行', [-1, 1.5, -6], '#a7ed68'), actor: true },
      { ...layer('余迹', [0, -1, -5], '#ff75ac'), actor: true, emit: { period: 2, ttl: 14 } },
      { ...layer('锚点', [0, 1, 0], '#ffc05f'), note: { id: notes[5].id, t: 50 } },
      {
        ...layer('线路', [0, 0, 0], '#8e93ff'),
        route: [
          { t: 0, v: [3, 3.5, 1] },
          { t: 80, v: [30, 3.5, 1] },
        ],
      },
    ],
    lock: ['锚点'],
  };
  const show = editShow(emptyShow(), patch);
  return {
    q,
    patch,
    show,
    adjust: {
      version: 1,
      screen: { ...show.screen, at: [16, 4.85, -4], width: 8, height: 1.5 },
    } as ShowPatch,
  };
}
