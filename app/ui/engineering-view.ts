import { clamp } from '../domain/score.js';
import { coord, label } from './engineering-data.ts';
import { followPath, followStep, followTarget, sample } from './engineering-follow.ts';

import type { CircuitPosition as Point, CircuitBlock as Block } from '../domain/circuit.ts';
type Face = {
  b: Block;
  x: number;
  y: number;
  a: number;
  d: number;
  e: number;
  f: number;
  det: number;
};
type Texture = HTMLImageElement | HTMLCanvasElement;
type FetchTextures = (game: string, ids: string[]) => Promise<Record<string, string[]>>;
export async function loadTextures<T>(
  game: string,
  ids: string[],
  fetchTextures: FetchTextures,
  decode: (url: string) => Promise<T>,
) {
  const images = new Map<string, T[]>(),
    missing: string[] = [];
  let urls: Record<string, string[]> = {};
  try {
    if (game && ids.length) urls = await fetchTextures(game, ids);
  } catch {
    /* cache unavailable */
  }
  const cache = new Map<string, Promise<T>>();
  await Promise.all(
    ids.map(async (id) => {
      const faces = await Promise.all(
        [0, 1, 2].map((i) => {
          const url = urls?.[id]?.[i];
          if (!url) return null;
          if (!cache.has(url))
            cache.set(
              url,
              decode(url).catch(() => null),
            );
          return cache.get(url);
        }),
      );
      if (faces.some((f) => !f)) missing.push(id);
      images.set(id, faces);
    }),
  );
  return { images, missing };
}

export function projection(yaw: number, pitch: number) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw),
    u = Math.sin(pitch),
    v = Math.cos(pitch);
  return {
    c,
    s,
    u,
    v,
    project(x: number, y: number, z: number) {
      const d = x * s + z * c;
      return [x * c - z * s, d * u - y * v, d * v + y * u];
    },
    ground(x: number, y: number) {
      return [x * c + (y * s) / u, -x * s + (y * c) / u];
    },
  };
}
export function spatial(b: Point, center: Point, yaw: number) {
  const dx = b.x - center.x,
    dz = b.z - center.z,
    d = Math.hypot(dx, b.y - center.y, dz);
  return {
    gain: 1 / (1 + d / 20),
    pan: (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / Math.max(6, d),
  };
}
const turns = { north: 0, east: 1, south: 2, west: 3 };
// The cache supplies one grayscale line. Compose its half-segments from
// the four connections on the actual block and tint the nontransparent pixels.
function wireTexture(source: HTMLImageElement, props: Block['props']) {
  const tile = document.createElement('canvas');
  const n = (tile.width = tile.height = source.naturalWidth);
  const brush = tile.getContext('2d');
  brush.translate(n / 2, n / 2);
  for (const side of Object.keys(turns)) {
    if (props[side] === 'side')
      brush.drawImage(source, 0, 0, n, n / 2 + 1, -n / 2, -n / 2, n, n / 2 + 1);
    brush.rotate(Math.PI / 2);
  }
  brush.globalCompositeOperation = 'source-atop';
  brush.fillStyle = '#b51414df';
  brush.fillRect(-n / 2, -n / 2, n, n);
  return tile;
}
function height(b: Block) {
  if (b.id === 'repeater') return 0.15;
  if (b.id === 'redstone_wire') return 0.035;
  if (b.id.endsWith('_button')) return 0.16;
  return 1;
}
function blockRenderer(
  g: CanvasRenderingContext2D,
  images: Map<string, HTMLImageElement[]>,
  P: ReturnType<typeof projection>,
  scale: number,
  wires: Map<string, HTMLCanvasElement>,
  faces?: Face[],
) {
  function face(
    b: Block,
    x: number,
    y: number,
    a: number,
    d: number,
    e: number,
    f: number,
    image: Texture,
    shade: string,
    turn = 0,
  ) {
    const det = a * f - d * e;
    if (Math.abs(det) < 0.001) return;
    faces?.push({ b, x, y, a, d, e, f, det });
    g.save();
    g.transform(a, d, e, f, x, y);
    if (turn) g.rotate((turn * Math.PI) / 2);
    if (image) {
      g.drawImage(image, 0, 0, image.width, Math.min(image.width, image.height), -0.5, -0.5, 1, 1);
    } else {
      // Hide occluded edges without substituting a different material.
      g.clearRect(-0.5, -0.5, 1, 1);
      g.strokeStyle = b.id === 'note_block' ? '#fdcd86' : '#94adc6';
      g.lineWidth = 1 / scale;
      g.strokeRect(-0.5, -0.5, 1, 1);
      g.restore();
      return;
    }
    if (shade) {
      g.fillStyle = shade;
      g.fillRect(-0.5, -0.5, 1, 1);
    }
    if (!shade && b.id === 'repeater' && scale >= 14) {
      g.fillStyle = '#791d15';
      g.fillRect(-0.09, 0.22, 0.18, 0.18);
      g.fillRect(-0.09, -0.08 - 0.09 * (+b.props.delay - 1), 0.18, 0.18);
    }
    if (scale >= 12) {
      g.strokeStyle = '#1114';
      g.lineWidth = 0.65 / scale;
      g.strokeRect(-0.5, -0.5, 1, 1);
    }
    g.restore();
  }
  function cube({ b, x, y }: { b: Block; x: number; y: number }) {
    const { s, c, u, v } = P,
      tx = images.get(b.id) ?? [],
      facing = b.props?.facing ?? 'south';
    const high = height(b),
      size = b.id.endsWith('_button') ? scale * 0.46 : scale;
    const dy = scale * high * v;
    y += ((1 - high) * scale * v) / 2;
    const sx = Math.sign(s),
      sz = Math.sign(c);
    const front = (side) => (facing === side ? tx[2] : tx[0]);
    face(
      b,
      x + (sx * c * size) / 2,
      y + (sx * s * u * size) / 2,
      sx * s * size,
      -sx * c * u * size,
      0,
      dy,
      front(s > 0 ? 'east' : 'west'),
      '#0005',
    );
    face(
      b,
      x - (sz * s * size) / 2,
      y + (sz * c * u * size) / 2,
      sz * c * size,
      sz * s * u * size,
      0,
      dy,
      front(c > 0 ? 'south' : 'north'),
      '#0002',
    );
    let top: Texture = tx[1];
    if (top && b.id === 'redstone_wire') {
      const key = Object.keys(turns)
        .filter((k) => b.props[k] === 'side')
        .join();
      if (!wires.has(key)) wires.set(key, wireTexture(top, b.props));
      top = wires.get(key);
    }
    face(
      b,
      x,
      y - dy / 2,
      c * size,
      s * u * size,
      -s * size,
      c * u * size,
      top,
      null,
      b.id === 'repeater' ? turns[facing] : 0,
    );
  }

  return cube;
}

// Render once per material using the same projection, wire shapes and faces as the scene.
export function blockIcons(blocks: Block[], images: Map<string, HTMLImageElement[]>) {
  const icons = new Map<string, string>();
  const tile = document.createElement('canvas');
  tile.width = tile.height = 64;
  const g = tile.getContext('2d');
  g.imageSmoothingEnabled = false;
  const p = projection(Math.PI / 4, 0.62);
  const draw = blockRenderer(g, images, p, 37, new Map());
  for (const b of blocks) {
    if (icons.has(b.id) || !images.get(b.id)?.every(Boolean)) continue;
    g.clearRect(0, 0, 64, 64);
    draw({ b, x: 32, y: 32 - ((1 - height(b)) * 37 * p.v) / 2 });
    icons.set(b.id, tile.toDataURL());
  }
  return icons;
}

export function viewer(
  canvas: HTMLCanvasElement,
  overlay: HTMLCanvasElement,
  onPick: (b?: Block) => void,
  onMove: () => void,
) {
  const g = canvas.getContext('2d'),
    h = overlay.getContext('2d');
  const wires = new Map<string, HTMLCanvasElement>();
  let blocks: Block[] = [],
    images = new Map<string, HTMLImageElement[]>(),
    yaw: number,
    pitch: number,
    scale: number,
    center: Point,
    P: ReturnType<typeof projection>,
    w: number,
    H: number,
    ratio: number,
    drag: { x: number; y: number; pan: boolean; moved: boolean },
    frame: number,
    faces: Face[] = [],
    selected: Point,
    active: Block[] = [],
    hover: Block;
  const screen = (b: Point) => {
    const [x, y, d] = P.project(b.x - center.x, b.y - center.y, b.z - center.z);
    return [w / 2 + scale * x, H / 2 + scale * y, d];
  };
  function reset() {
    yaw = 0.55;
    pitch = 0.62;
    center = { x: 0, y: 0, z: 0 };
    scale = 32;
    P = projection(yaw, pitch);
  }
  reset();
  function fit(list: Block[]) {
    if (!list.length) return;
    let left = Infinity,
      right = -Infinity,
      top = Infinity,
      bottom = -Infinity;
    for (const b of list) {
      const [x, y] = P.project(b.x, b.y, b.z);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    const y = list[0].y,
      [x, z] = P.ground((left + right) / 2, (top + bottom) / 2 + y * P.v);
    center = { x, y, z };
    scale = Math.min(88, (w - 40) / (right - left + 2), (H - 40) / (bottom - top + 2));
    invalidate();
  }
  function focus(b: Point, zoom = true) {
    center = { x: b.x, y: b.y, z: b.z };
    if (zoom) scale = Math.max(32, scale);
    invalidate();
  }
  function pan(dx: number, dy: number) {
    const [x, z] = P.ground(dx, dy);
    center.x -= x;
    center.z -= z;
  }
  function zoom(f: number, x = w / 2, y = H / 2) {
    const next = clamp(scale * f, Math.min(scale, 0.01), 164);
    pan((x - w / 2) * (1 / next - 1 / scale), (y - H / 2) * (1 / next - 1 / scale));
    scale = next;
    invalidate();
  }
  function outline(b: Point, color: string, playing = false) {
    const [x, y] = screen(b),
      r = Math.max(6, scale * 0.79);
    h.strokeStyle = color;
    h.lineWidth = 2;
    h.beginPath();
    h.arc(x, y, r, 0, Math.PI * 2);
    if (playing) {
      h.fillStyle = '#ffe87372';
      h.fill();
    }
    h.stroke();
  }
  function highlights() {
    h.clearRect(0, 0, w, H);
    if (selected) outline(selected, '#50e8ff');
    if (hover) outline(hover, '#fff');
    for (const b of active) outline(b, '#ffdf48', true);
  }
  let groups: Map<number, Point[]>,
    path: ReturnType<typeof followPath>,
    clock: (() => number) | number,
    offsetY = 0,
    lastFrame = 0,
    dirty = false;
  // A fixed tick is a one-shot seek. A live clock keeps tracking until stopped.
  function follow(read?: (() => number) | number) {
    clock = read;
    lastFrame = performance.now();
    if (clock != null && !frame) frame = requestAnimationFrame(draw);
  }
  function advance(now: number) {
    const source = clock;
    const seeking = typeof source === 'number';
    const tick = seeking ? source : source();
    const dt = (now - lastFrame) / 1000;
    lastFrame = now;
    if (tick == null || drag || !w || !H || dt <= 0) return;
    if (!groups.size) {
      if (seeking) follow();
      return;
    }
    path ??= followPath(groups, P.project);
    const target = seeking ? sample(path, tick) : followTarget(path, tick, dt);
    // The inspector and side panel are outside the canvas grid cell.
    const [x, y] = P.project(center.x, center.y, center.z);
    const step = followStep((target.x - x) * scale, (target.y - y) * scale - offsetY, dt, w, scale);
    if (!step) {
      if (seeking) follow();
      return;
    }
    pan(-step.x / scale, -step.y / scale);
    dirty = true;
  }
  function draw(now: number) {
    frame = 0;
    if (clock != null) advance(now);
    if (clock != null) frame = requestAnimationFrame(draw);
    if (!dirty) return;
    dirty = false;
    g.clearRect(0, 0, w, H);
    faces = [];
    const visible = [];
    for (const b of blocks) {
      const [x, y, d] = screen(b);
      if (x >= -scale && x <= w + scale && y >= -scale && y <= H + scale)
        visible.push({ b, x, y, d });
    }
    visible.sort((a, b) => a.d - b.d);
    const cube = blockRenderer(g, images, P, scale, wires, faces);
    for (const item of visible) cube(item);
    g.lineWidth = 1.5;
    g.font = 'bold 11px Consolas';
    for (const [axis, color, x, y, z] of [
      ['X', '#fa876d', 1, 0, 0],
      ['Y', '#82d48b', 0, 1, 0],
      ['Z', '#6bb5ff', 0, 0, 1],
    ] as const) {
      const [dx, dy] = P.project(x, y, z);
      g.strokeStyle = g.fillStyle = color;
      g.beginPath();
      g.moveTo(46, H - 46);
      g.lineTo(46 + dx * 25, H - 46 + dy * 25);
      g.stroke();
      g.fillText(axis, 43 + dx * 35, H - 43 + dy * 35);
    }
    highlights();
  }
  function invalidate() {
    dirty = true;
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function resize() {
    w = canvas.clientWidth;
    H = canvas.clientHeight;
    ratio = window.devicePixelRatio;
    for (const c of [canvas, overlay]) {
      c.width = w * ratio;
      c.height = H * ratio;
      const context = c.getContext('2d');
      context.scale(ratio, ratio);
      context.imageSmoothingEnabled = false;
    }
    invalidate();
  }
  resize();
  // Reserve the bands occupied by floating controls. Read layout only on resize.
  const panels = canvas.parentElement.querySelectorAll<HTMLElement>(
    '.eng-tools, #eng-texture, .eng-guide, #eng-count',
  );
  const observer = new ResizeObserver((entries) => {
    if (entries.some((e) => e.target === canvas)) resize();
    let top = 0,
      bottom = H;
    for (const panel of panels) {
      if (!panel.offsetHeight) continue;
      if (panel.offsetTop < H / 2) top = Math.max(top, panel.offsetTop + panel.offsetHeight);
      else bottom = Math.min(bottom, panel.offsetTop);
    }
    offsetY = clamp((top + bottom - H) / 2, -H * 0.08, H * 0.08);
  });
  observer.observe(canvas);
  for (const panel of panels) observer.observe(panel);
  function pick(event: PointerEvent) {
    const x = event.offsetX,
      y = event.offsetY;
    for (let i = faces.length - 1; i >= 0; i--) {
      const face = faces[i],
        dx = x - face.x,
        dy = y - face.y;
      if (
        Math.abs(dx * face.f - dy * face.e) <= Math.abs(face.det) / 2 &&
        Math.abs(dy * face.a - dx * face.d) <= Math.abs(face.det) / 2
      )
        return face.b;
    }
  }
  function hint(b: Block) {
    if (b === hover) return;
    hover = b;
    canvas.title = b ? label(b.id) + ' · ' + coord(b) : '';
    highlights();
  }
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button !== 0, moved: false };
    hint(null);
  };
  canvas.onpointermove = (e) => {
    if (!drag) return hint(pick(e));
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    drag.moved = true;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (drag.pan) pan(dx / scale, dy / scale);
    else {
      yaw -= dx * 0.008;
      pitch = clamp(pitch + dy * 0.008, 0.09, Math.PI / 2);
      P = projection(yaw, pitch);
    }
    path = undefined;
    follow();
    onMove();
    invalidate();
  };
  canvas.onpointerup = (e) => {
    if (drag && !drag.moved && !drag.pan) onPick(pick(e));
    drag = null;
  };
  canvas.onpointercancel = () => (drag = null);
  canvas.onpointerleave = () => hint(null);
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoom(Math.exp(clamp(-e.deltaY * 0.002, -1, 1)), e.offsetX, e.offsetY);
  };
  return {
    follow,
    zoom,
    focus,
    fit() {
      fit(blocks);
    },
    overhead() {
      path = undefined;
      yaw = 0;
      pitch = Math.PI / 2;
      P = projection(yaw, pitch);
      invalidate();
    },
    set(list: Block[], triggers: Map<number, Point[]>, initial = false) {
      groups = triggers;
      path = undefined;
      blocks = list;
      hover = null;
      active = [];
      selected = null;
      if (initial) {
        reset();
        fit(list);
        if (scale < 14) {
          focus(list.find((b) => b.id === 'note_block') ?? list[0]);
          pan((-w * 0.21) / scale, (-H * 0.06) / scale);
        }
      }
      invalidate();
    },
    textures(map: Map<string, HTMLImageElement[]>) {
      wires.clear();
      images = map;
      invalidate();
    },
    mark(b: Point) {
      selected = b;
      highlights();
    },
    play(list: Block[]) {
      active = list;
      highlights();
    },
    sound(b: Point) {
      return spatial(b, center, yaw);
    },
    close() {
      observer.disconnect();
      cancelAnimationFrame(frame);
    },
  };
}
