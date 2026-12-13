// Static dot matrices are rasterized once per size. Moving a ridge only
// changes its compositor transform. No continuous repaint while idle.
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const host = document.querySelector('#landscape');
const panel = host.parentElement;
const ridges = [];
const ground = (x, i) =>
  0.48 +
  0.075 * Math.sin(x * 6 + i * 0.32) -
  0.12 * Math.cos(x * 4.9 + 1 + i * 1.1) +
  0.025 * Math.sin(13 * x + i * 2) +
  0.016 * Math.sin(22 * x - i * 1.4) +
  0.007 * Math.cos(48 * x + i * 2) +
  i * 0.084;
let w = 0,
  h = 0,
  scale = 0;
function canvas() {
  const node = document.createElement('canvas');
  node.width = Math.ceil((w + 48) * scale);
  node.height = Math.ceil((h + 48) * scale);
  const g = node.getContext('2d');
  g.scale(scale, scale);
  g.translate(24, 24);
  host.append(node);
  return g;
}
export function drawLandscape() {
  if (!host.clientWidth || !host.clientHeight) return;
  const d = Math.min(1.5, devicePixelRatio);
  if (host.clientWidth === w && host.clientHeight === h && d === scale) return;
  scale = d;
  w = host.clientWidth;
  h = host.clientHeight;
  host.replaceChildren();
  ridges.length = 0;
  const sky = canvas(),
    radius = Math.min(w, h) * 0.085,
    cx = w * 0.67,
    cy = h * 0.29;
  sky.save();
  sky.beginPath();
  sky.arc(cx, cy, radius, 0, Math.PI * 2);
  sky.clip();
  for (let y = 0; y < radius * 2; y += 2.4) {
    sky.fillStyle = 'rgba(246,246,241,' + (0.96 - (y / (radius * 2)) * 0.32) + ')';
    sky.fillRect(cx - radius, cy - radius + y, radius * 2, 2);
  }
  sky.restore();
  for (let i = -1; i < 4; i++) {
    const g = canvas(),
      step = 5 + i * 0.45;
    ridges.push({ step, layer: g.canvas });
    for (let j = -6; j * step < w + 24; j++) {
      const x = j * step,
        y = Math.round((h * ground(x / w, i)) / step) * step;
      g.fillStyle = '#141414';
      g.fillRect(x, y, step + 1, h + 48);
      g.fillStyle = '#eee';
      for (let k = 0; k < 45; k++) {
        g.globalAlpha =
          (1 - k / 45) ** 2 * (0.58 + i * 0.1) * (0.72 + 0.25 * Math.cos(x / 28 + k * 0.18 + i));
        g.fillRect(x, y + k * step, step - 1.4, step - 1.5);
      }
      g.globalAlpha = 1;
    }
  }
  center();
}
function move(x, y) {
  if (!ridges.length) return;
  host.firstElementChild.style.transform = 'translate3d(' + -4 * x + 'px,' + -3 * y + 'px,0)';
  ridges.forEach(({ layer }, i) => {
    layer.style.transform = 'translate3d(' + (i + 1) * 3 * x + 'px,' + (i + 1) * 2 * y + 'px,0)';
  });
}
function center() {
  move(0, 0);
}
function pulse(r, x, music = false) {
  if (!ridges.length || motion.matches || panel.querySelectorAll('.glint').length > 28) return;
  const { step, layer } = ridges[r];
  const node = document.createElement('i');
  node.className = 'glint';
  const px = Math.round(x / step) * step;
  const py = Math.round((h * ground(px / w, r - 1)) / step) * step;
  node.style.left = px + 'px';
  node.style.top = py + 'px';
  node.style.width = node.style.height = step - 1.4 + 'px';
  node.style.transform = layer.style.transform;
  host.append(node);
  const distance = music ? 44 : 20;
  node.animate(
    [
      { opacity: 0, translate: '0 0' },
      { opacity: 1, translate: '0 -4px', offset: 0.16 },
      { opacity: 0, translate: '0 -' + distance + 'px' },
    ],
    { duration: music ? 1250 : 820, easing: 'ease-out' },
  ).onfinish = () => node.remove();
}
let last = 0;
panel.addEventListener('pointermove', (e) => {
  if (motion.matches || !w) return;
  const rect = panel.getBoundingClientRect(),
    x = e.clientX - rect.x,
    y = e.clientY - rect.y;
  move((x / w) * 2 - 1, (y / h) * 2 - 1);
  if (e.timeStamp - last > 80 && y < h * 0.8) {
    last = e.timeStamp;
    pulse(y < h * 0.5 ? 1 : 3, x);
  }
});
panel.addEventListener('pointerleave', center);
motion.addEventListener('change', center);
export function lightNote(n) {
  const x = w * (0.1 + (0.8 * n.k) / 24);
  pulse(n.r === 0 ? 4 : 2, x, true);
  if (n.r === 0) pulse(3, x + 14, true);
}
export function clearLights() {
  for (const n of host.querySelectorAll('.glint')) n.remove();
  center();
}
