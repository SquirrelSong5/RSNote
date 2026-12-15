import type { Plan, Block } from './build-plan.ts';
type Textures = Record<string, string[]>;
type Scene = Pick<Plan, 'name' | 'gameVersion' | 'blocks' | 'size' | 'trackNames'> & {
  textures: Textures;
  wiring: string;
};
type Face = { x: number; y: number; a: number; g: number; e: number; f: number; b: Block };
// Serialized into the standalone page. Keep this function free of module dependencies.
function viewer({ name, gameVersion, blocks, size, textures, wiring, trackNames }: Scene) {
  const $ = (id: string) => document.getElementById(id);
  const layerSelect = $('layer') as HTMLSelectElement;
  const canvas = $('scene') as HTMLCanvasElement,
    ctx = canvas.getContext('2d');
  $('title').textContent = name;
  $('version').textContent =
    'Java ' +
    gameVersion +
    ' · ' +
    blocks.length +
    ' 块 · ' +
    [size.x, size.y, size.z].join(' × ') +
    ' · ' +
    wiring;
  const images = new Map<string, HTMLImageElement>();
  for (const url of new Set(Object.values(textures).flat())) {
    const img = new Image();
    img.src = url;
    images.set(url, img);
  }
  const levels = [...new Set(blocks.map((b) => b.y))].sort((a, b) => a - b);
  for (const y of levels) layerSelect.add(new Option('Y = ' + y, String(y)));
  const describe = (b: Block) =>
    [
      b.id,
      '(' + [b.x, b.y, b.z].join(', ') + ')',
      b.t != null ? '刻 ' + b.t : '',
      b.r != null ? '音轨 ' + (trackNames[b.r] ?? '#' + (b.r + 1)) : '',
      b.k != null ? '调音 ' + (b.sound?.clicks??b.k) : '',
      ...Object.entries(b.props || {}).map(([k, v]) => k + '=' + v),
    ]
      .filter(Boolean)
      .join('   ');
  let angle: number,
    tilt: number,
    zoom: number,
    panX: number,
    panY: number,
    drag: { x: number; y: number; move: boolean; moved: boolean } | null,
    faces: Face[] = [],
    pending = false;
  function reset() {
    angle = 0.63;
    tilt = 0.65;
    zoom = 1;
    panX = panY = 0;
    request();
  }
  function request() {
    if (!pending) requestAnimationFrame(draw);
    pending = true;
  }
  function draw() {
    pending = false;
    const w = (canvas.width = canvas.clientWidth),
      h = (canvas.height = canvas.clientHeight);
    ctx.imageSmoothingEnabled = false;
    const c = Math.cos(angle),
      s = Math.sin(angle),
      u = Math.sin(tilt),
      v = Math.cos(tilt);
    const scale =
      zoom *
      0.89 *
      Math.min(
        w / (size.x * Math.abs(c) + size.z * Math.abs(s)),
        h / ((size.x * Math.abs(s) + size.z * Math.abs(c)) * u + size.y * v),
      );
    // Camera basis in screen X, screen Y and depth (toward viewer).
    const X = [c * scale, s * u * scale, s * v],
      Y = [0, -v * scale, u],
      Z = [-s * scale, c * u * scale, c * v];
    const visible = [];
    const layer = layerSelect.value;
    for (const b of blocks) {
      if (layer !== '' && b.y !== Number(layer)) continue;
      const x = b.x + 0.5 - size.x / 2,
        y = b.y + 0.5 - size.y / 2,
        z = b.z + 0.5 - size.z / 2;
      const px = w / 2 + panX + X[0] * x + Z[0] * z,
        py = h / 2 + panY + X[1] * x + Y[1] * y + Z[1] * z;
      if (px >= -scale && px <= w + scale && py >= -scale && py <= h + scale)
        visible.push({ b, px, py, d: x * X[2] + y * Y[2] + z * Z[2] });
    }
    visible.sort((a, b) => a.d - b.d);
    faces = [];
    for (const { b, px, py } of visible) {
      const [side, top, front] = textures[b.id];
      const height =
        { repeater: 0.125, comparator: 0.125, redstone_wire: 0.02, stone_button: 0.2 }[b.id] ?? 1;
      const span = b.id === 'stone_button' ? 0.44 : 1;
      function face(
        normal: number[],
        A: number[],
        B: number[],
        sa: number,
        sb: number,
        offset: number,
        url: string,
        shade: number,
      ) {
        if (shade && b.id === 'redstone_wire') return;
        sa *= span;
        if (shade) offset *= span;
        else sb *= span;
        const a = A[0] * sa,
          g = A[1] * sa,
          e = B[0] * sb,
          f = B[1] * sb;
        if (Math.abs(a * f - g * e) < 1e-6) return;
        const x = px + normal[0] * offset - (a + e) / 2,
          y = py + normal[1] * offset - (g + f) / 2 + (Y[1] * (height - 1)) / 2;
        ctx.setTransform(a, g, e, f, x, y);
        const img = images.get(url),
          n = Math.min(img.width, img.height);
        if (b.id === 'redstone_wire') {
          // Rotate the cached vanilla half-line into the connected directions.
          ctx.translate(0.5, 0.5);
          for (const dir of ['north', 'east', 'south', 'west']) {
            if (b.props[dir] === 'side') ctx.drawImage(img, 0, 0, n, n * 0.56, -0.5, -0.5, 1, 0.56);
            ctx.rotate(Math.PI / 2);
          }
        } else ctx.drawImage(img, 0, 0, n, n, 0, 0, 1, 1);
        if (shade) {
          ctx.fillStyle = 'rgba(0,0,0,' + shade + ')';
          ctx.fillRect(0, 0, 1, 1);
        }
        faces.push({ x, y, a, g, e, f, b });
      }
      const dir = b.props?.facing || 'south';
      face(
        X,
        Z,
        Y,
        s > 0 ? -1 : 1,
        -height,
        s > 0 ? 0.5 : -0.5,
        dir === (s > 0 ? 'east' : 'west') ? front : side,
        0.25,
      );
      face(
        Z,
        X,
        Y,
        c > 0 ? 1 : -1,
        -height,
        c > 0 ? 0.5 : -0.5,
        dir === (c > 0 ? 'south' : 'north') ? front : side,
        0.12,
      );
      const swap = dir === 'east' || dir === 'west';
      const sign = (dir === 'south' || dir === 'west') && b.id === 'repeater' ? -1 : 1;
      face(Y, swap ? Z : X, swap ? X : Z, sign, swap ? -sign : sign, height / 2, top, 0);
    }
  }
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, move: e.shiftKey || e.button !== 0, moved: false };
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    drag.moved ||= !!(dx || dy);
    if (drag.move) {
      panX += dx;
      panY += dy;
    } else {
      angle -= dx * 0.009;
      tilt = Math.max(0.04, Math.min(Math.PI / 2, tilt + dy * 0.009));
    }
    request();
  };
  canvas.onpointerup = (e) => {
    if (drag && !drag.moved) {
      $('info').textContent = '';
      for (let i = faces.length - 1; i >= 0; i--) {
        const { x, y, a, g, e: k, f, b } = faces[i],
          dx = e.offsetX - x,
          dy = e.offsetY - y,
          det = a * f - k * g;
        const u = (dx * f - dy * k) / det,
          v = (dy * a - dx * g) / det;
        if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
          $('info').textContent = describe(b);
          break;
        }
      }
    }
    drag = null;
  };
  canvas.onpointercancel = () => (drag = null);
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onwheel = (e) => {
    e.preventDefault();
    const next = Math.min(1e5, Math.max(0.2, zoom * Math.exp(-e.deltaY * 0.0015)));
    panX += (e.offsetX - canvas.width / 2 - panX) * (1 - next / zoom);
    panY += (e.offsetY - canvas.height / 2 - panY) * (1 - next / zoom);
    zoom = next;
    request();
  };
  $('reset').onclick = reset;
  layerSelect.onchange = () => {
    $('info').textContent = '';
    request();
  };
  Promise.all([...images.values()].map((img) => img.decode()))
    .then(() => {
      window.onresize = request;
      reset();
    })
    .catch(() => ($('info').textContent = '原版材质解码失败，请检查版本缓存'));
}

export async function preview(
  plan: Plan,
  profile: string,
  load: (profile: string, version: string, ids: string[]) => Promise<Textures>,
) {
  const { name, gameVersion, blocks, size } = plan;
  if (!gameVersion) throw Error('工程未指定目标游戏版本，无法选择原版材质');
  const ids = [...new Set(blocks.map((b) => b.id))];
  const hint = `请运行 rsnote assets cache ${gameVersion} 补齐 Java 原版材质。`;
  let textures: Textures;
  try {
    textures = await load(profile, gameVersion, ids);
  } catch (err) {
    throw Error(hint + ' · ' + err.message);
  }
  const missing = ids.filter((id) => {
    const set = textures?.[id];
    return (
      !Array.isArray(set) ||
      set.length !== 3 ||
      ![...set].every(
        (url) =>
          typeof url === 'string' && /^data:image\/png;base64,iVBORw0KGgo[\w+/]+=*$/.test(url),
      )
    );
  });
  if (missing.length) throw Error('缺少原版材质 ' + missing.join(', ') + ' · ' + hint);
  const data = JSON.stringify({
    name,
    gameVersion,
    blocks,
    size,
    trackNames: plan.trackNames,
    wiring: (plan.spatial
      ? ['三维模块', plan.spatial.modules.length + ' 个模块', plan.support]
      : [plan.routing, plan.lanes.length + ' 条分线', plan.layout, plan.support])
      .filter(Boolean)
      .join(' · '),
    textures: Object.fromEntries(ids.map((id) => [id, textures[id]])),
  }).replaceAll('<', '\\u003c');
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>RSNote · 红石蓝图</title>
<!-- RSNote viewer only · PolyForm Noncommercial License 1.0.0
https://polyformproject.org/licenses/noncommercial/1.0.0
Required Notice: Copyright (c) 2026 SquirrelSong5
The score and embedded Minecraft textures are separate from the viewer.
Check rights in the music and game assets before sharing. -->
<style>
body{margin:0;background:#11181c;color:#d8e6ed;font:14px/1.6 system-ui;display:flex;flex-direction:column;height:100vh}
header,footer{background:#1b262c;padding:12px 20px;display:flex;gap:14px;align-items:center;flex-wrap:wrap}
strong{color:#76dfbf;letter-spacing:2px}b{max-width:38vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
select,button{background:#273941;color:inherit;padding:6px 12px;border:1px solid #475862;border-radius:6px;cursor:pointer}
canvas{flex:1;width:100%;min-height:0;touch-action:none;cursor:grab}canvas:active{cursor:grabbing}
span,footer{color:#abc0ca}output{color:#ffe098;overflow-wrap:anywhere}
</style><header><strong>RSNOTE</strong><b id="title"></b><span id="version"></span>
<select id="layer" aria-label="分层"><option value="">全部层</option></select><button id="reset">复位</button></header>
<canvas id="scene"></canvas><footer>拖动旋转 · Shift 拖动平移 · 滚轮缩放 · 点选方块 <output id="info"></output></footer>
<script>(${viewer.toString()})(${data})</script></html>`;
}
