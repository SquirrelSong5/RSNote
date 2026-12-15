import type { XYZ } from './show.ts';
import { add, centre, dot, sampleShow, type Camera, type ShowScene } from './show-scene.ts';
import { screenAxes, videoSample } from './show-video.ts';

export const frameWidth = 480,
  frameHeight = 270;
export const estimate = '几何估算 · 方块包围盒和不透明圆点，不含游戏材质、客户端粒子裁减或实际帧率';
const W = frameWidth,
  H = frameHeight,
  N = W * H,
  near = 0.05;
const lens = (c: Camera) => H / 2 / Math.tan((c.fov * Math.PI) / 360);
export function project(c: Camera, p: XYZ): XYZ {
  const v = add(p, c.eye, -1),
    z = dot(v, c.forward),
    f = lens(c) / Math.max(z, near);
  return [W / 2 + dot(v, c.right) * f, H / 2 - dot(v, c.up) * f, z];
}
// Clip in camera space at the near plane, then in pixel space against the viewport.
function clip(poly: XYZ[], axis: number, bound: number, sign: number) {
  const out: XYZ[] = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length],
      x = (a[axis] - bound) * sign,
      y = (b[axis] - bound) * sign;
    if (x >= 0) out.push(a);
    if (x >= 0 !== y >= 0) out.push(add(a, add(b, a, -1), x / (x - y)));
  });
  return out;
}
function area(poly: XYZ[]) {
  return (
    Math.abs(
      poly.reduce((sum, a, i) => {
        const b = poly[(i + 1) % poly.length];
        return sum + a[0] * b[1] - a[1] * b[0];
      }, 0),
    ) / 2
  );
}
function screenClip(points: XYZ[]) {
  const full = area(points);
  if (!full || points.some((p) => p[2] <= near)) return null;
  for (const [axis, n, s] of [
    [0, 0, 1],
    [0, W, -1],
    [1, 0, 1],
    [1, H, -1],
  ])
    points = clip(points, axis, n, s);
  return Math.max(0, 1 - area(points) / full);
}
const material = (id: string, active: boolean) => {
  if (id === 'note_block') return active ? 0xffe28b : 0xd88a54;
  if (id === 'repeater') return 0xda6673;
  if (id === 'redstone_wire') return 0xbb334c;
  return 0x6887a3;
};
function shade(rgb: number, f: number) {
  return [0, 8, 16].reduce((v, i) => v | (Math.round(((rgb >> i) & 255) * f) << i), 0);
}
export function renderShow(scene: ShowScene, seatId: string, t: number, probes = false) {
  const seat = scene.views.find((v) => v.id === seatId);
  if (!seat) throw Error('未知观众视角');
  const { camera: c, dots } = sampleShow(scene, seat, t);
  const depth = new Float64Array(N).fill(Infinity),
    plane = depth.slice(),
    pixels = new Uint32Array(N);
  pixels.fill(0x101b2d);
  const f = lens(c);
  let work = 0;
  // Rasterise convex faces by scanline, interpolating inverse depth in screen space.
  function face(
    points: XYZ[],
    rgb: number,
    screen = false,
    texture?: (x: number, y: number, z: number) => number,
  ) {
    if (points.every((p) => p[2] < near)) return;
    if (points.some((p) => p[2] < near)) {
      const local = points.map(([x, y, z]): XYZ => [
        (x - W / 2) * Math.max(z, near),
        (y - H / 2) * Math.max(z, near),
        z,
      ]);
      points = clip(local, 2, near, 1).map(([x, y, z]) => [W / 2 + x / z, H / 2 + y / z, z]);
    }
    const ys = points.map((p) => p[1]);
    const end = Math.min(H, Math.ceil(Math.max(...ys) - 0.5));
    for (let y = Math.max(0, Math.ceil(Math.min(...ys) - 0.5)); y < end; y++) {
      let left = Infinity,
        right = -Infinity,
        u = 0,
        v = 0;
      for (let j = 0; j < points.length; j++) {
        const a = points[j],
          b = points[(j + 1) % points.length];
        if (y + 0.5 < a[1] === y + 0.5 < b[1]) continue;
        const k = (y + 0.5 - a[1]) / (b[1] - a[1]),
          x = a[0] + (b[0] - a[0]) * k,
          z = (1 - k) / a[2] + k / b[2];
        if (x < left) {
          left = x;
          u = z;
        }
        if (x > right) {
          right = x;
          v = z;
        }
      }
      const last = Math.min(W, Math.ceil(right - 0.5));
      for (let x = Math.max(0, Math.ceil(left - 0.5)); x < last; x++) {
        work++;
        const i = y * W + x,
          z = 1 / (u + ((v - u) * (x + 0.5 - left)) / (right - left));
        if (z >= depth[i]) continue;
        if (screen) plane[i] = z;
        depth[i] = z;
        pixels[i] = texture ? texture(x + 0.5, y + 0.5, z) : rgb;
      }
    }
  }
  const screen = scene.show.screen;
  const video = videoSample(screen?.video, t);
  let clipFraction: number | null = null;
  if (screen) {
    const axes = screenAxes(screen.rotate);
    const corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([x, y]) => {
      const horizontal = add(screen.at, axes.right, (x * screen.width) / 2);
      return project(c, add(horizontal, axes.up, (y * screen.height) / 2));
    });
    clipFraction = screenClip(corners);
    let texture: (x: number, y: number, z: number) => number;
    if (video) {
      const [left, top, cropW, cropH] = screen.crop ?? [0, 0, 1, 1];
      const { width, height } = screen.video;
      const relative = add(c.eye, screen.at, -1);
      // The depth buffer gives the intersection distance along each view ray.
      const coefficients = (axis: XYZ) => [
        dot(relative, axis),
        dot(c.forward, axis),
        dot(c.right, axis) / f,
        -dot(c.up, axis) / f,
      ];
      const right = coefficients(axes.right), up = coefficients(axes.up);
      texture = (x, y, z) => {
        const px = x - W / 2,
          py = y - H / 2;
        const u = 0.5 + (right[0] + z * (right[1] + px * right[2] + py * right[3])) / screen.width;
        const v = 0.5 - (up[0] + z * (up[1] + px * up[2] + py * up[3])) / screen.height;
        const column = Math.max(0, Math.min(width - 1, Math.floor((left + u * cropW) * width)));
        const row = Math.max(0, Math.min(height - 1, Math.floor((top + v * cropH) * height)));
        const i = 3 * (row * width + column);
        return (
          (video.rgb.charCodeAt(i) << 16) |
          (video.rgb.charCodeAt(i + 1) << 8) |
          video.rgb.charCodeAt(i + 2)
        );
      };
    }
    face(corners, parseInt(screen.color.slice(1), 16), true, texture);
  }
  const signs = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  for (const b of scene.plan.blocks) {
    const pos = centre(b);
    const height = b.id === 'redstone_wire' ? 0.06 : b.id === 'repeater' ? 0.2 : 1;
    pos[1] += (height - 1) / 2;
    const [x, y, z] = project(c, pos);
    if (
      z < near - 1 ||
      ((Math.abs(x - W / 2) > W / 2 + (2 * f) / (z - 1) ||
        Math.abs(y - H / 2) > H / 2 + (2 * f) / (z - 1)) &&
        z > 1)
    )
      continue;
    const rgb = material(b.id, b.t === Math.floor(t / 2));
    const size = [0.5, height / 2, 0.5];
    for (let a = 0; a < 3; a++) {
      const delta = c.eye[a] - pos[a];
      if (Math.abs(delta) <= size[a]) continue;
      const h = (a + 1) % 3,
        k = (a + 2) % 3;
      const points = signs.map(([i, j]) => {
        const p: XYZ = [...pos];
        p[a] += Math.sign(delta) * size[a];
        p[h] += i * size[h];
        p[k] += j * size[k];
        return project(c, p);
      });
      face(points, shade(rgb, [0.62, 1, 0.82][a]));
    }
  }
  let inFrame = 0,
    blocked = 0;
  for (let i = 0; i < N; i++)
    if (plane[i] < Infinity) {
      inFrame++;
      if (depth[i] < plane[i]) blocked++;
    }
  const raw = new Uint16Array(N),
    back = new Uint8Array(N),
    top = new Int32Array(N).fill(-1);
  let overlap = 0,
    behind = 0,
    front = 0,
    union = 0,
    noPixel = 0;
  const structureWork = work;
  const positions = dots.map((p) => project(c, p.pos));
  for (const [j, p] of dots.entries()) {
    const [x, y, z] = positions[j];
    if (z < near) {
      noPixel++;
      continue;
    }
    const radius = (f * p.r) / z;
    let any = false;
    for (let b = Math.max(0, Math.floor(y - radius)); b < Math.min(H, Math.ceil(y + radius)); b++)
      for (
        let a = Math.max(0, Math.floor(x - radius));
        a < Math.min(W, Math.ceil(x + radius));
        a++
      ) {
        if (++work - structureWork > 6000000) throw Error('演出点集采样过多，请调整镜头或点集');
        if ((a + 0.5 - x) ** 2 + (b + 0.5 - y) ** 2 > radius * radius) continue;
        any = true;
        const i = b * W + a;
        if (++raw[i] === 2) overlap++;
        if (z >= plane[i] && !back[i]) {
          back[i] = 1;
          behind++;
        }
        if (z >= depth[i]) continue;
        if (top[i] < 0) {
          union++;
          if (plane[i] < Infinity && plane[i] === depth[i]) front++;
        }
        depth[i] = z;
        pixels[i] = p.rgb;
        top[i] = j;
      }
    if (!any) noPixel++;
  }
  const seen = new Set<number>(),
    rgba = new Uint8ClampedArray(N * 4);
  for (let i = 0; i < N; i++) {
    if (top[i] >= 0) seen.add(top[i]);
    rgba[4 * i] = pixels[i] >> 16;
    rgba[4 * i + 1] = (pixels[i] >> 8) & 255;
    rgba[4 * i + 2] = pixels[i] & 255;
    rgba[4 * i + 3] = 255;
  }
  const stats = {
    t,
    seat: seat.id,
    eye: c.eye,
    actor: c.at,
    missing: scene.missing,
    conflicts: scene.conflicts,
    screen: screen
      ? {
          clipFraction,
          ...(screen.video ? { video: video && { frame: video.index, tick: video.tick } } : {}),
          inFrame,
          solidBlockedPx: blocked,
          frontDotPx: front,
          behindDotPx: behind,
          visibleFraction: inFrame ? (inFrame - blocked - front) / inFrame : null,
        }
      : null,
    active: dots.length,
    visible: seen.size,
    noPixel,
    occluded: dots.length - noPixel - seen.size,
    unionPx: union,
    overlapPx: overlap,
    work,
  };
  return {
    rgba,
    stats,
    points: probes
      ? dots.map((p, i) => ({ ...p, xyDepth: positions[i], visible: seen.has(i) }))
      : undefined,
  };
}
