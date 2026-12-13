// A height field drawn from back to front. Each row masks the rows behind it.
// The note envelopes displace the field at the sounding pitch and voice.
const host = document.querySelector('#landscape');
const panel = host.parentElement;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const screen = document.createElement('canvas'),
  sky = document.createElement('canvas');
host.append(screen);
const g = screen.getContext('2d', { alpha: false });
const tau = Math.PI * 2,
  { sin, cos, exp } = Math;
let w,
  h,
  d,
  light,
  raf,
  last = 0,
  previous = 0,
  accent,
  ink,
  bg,
  moon;
const signals = [];
const pointer = { x: 0.5, y: 0.5, active: false, power: 0 };
const code = '01.:+=*#/<>ABCDEF';
function hash(i) {
  const a = sin(i * 34.37 + 1.47) * 4751;
  return a - Math.floor(a);
}
function line(c, x, y, X, Y) {
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(X, Y);
  c.stroke();
}
function background() {
  const c = sky.getContext('2d');
  c.setTransform(d, 0, 0, d, 0, 0);
  c.fillStyle = bg;
  c.fillRect(0, 0, w, h);
  const { x, y, r } = moon;
  const halo = c.createRadialGradient(x, y, r * 0.2, x, y, r * 2.5);
  halo.addColorStop(0, accent + '50');
  halo.addColorStop(1, accent + '00');
  c.fillStyle = halo;
  c.fillRect(0, 0, w, h);
  c.fillStyle = ink + '30';
  for (let i = 0; i < 160; i++) c.fillRect(hash(i) * w, hash(i + 3) * h * 0.58, 1, 1);
  c.strokeStyle = ink + '13';
  c.lineWidth = 0.7;
  for (let i = 1; i <= 7; i++) line(c, (i * w) / 8, h * 0.16, (i * w) / 8, h * 0.58);
  for (let i = 2; i < 7; i++) line(c, 0, (i * h) / 12, w, (i * h) / 12);
  c.strokeStyle = accent + '55';
  c.beginPath();
  c.arc(x, y, r * 1.14, 0, tau);
  c.stroke();
  for (let i = 0; i < 96; i++) {
    const a = (i * tau) / 96,
      b = r * 1.19;
    const len = i % 8 ? 2 : 7;
    line(c, x + b * cos(a), y + b * sin(a), x + (b + len) * cos(a), y + (b + len) * sin(a));
  }
  const sun = c.createLinearGradient(0, y - r, 0, y + r);
  sun.addColorStop(0, light ? '#ff765e' : '#ffaea1');
  sun.addColorStop(0.45, '#ff4654');
  sun.addColorStop(1, '#9c1534');
  c.fillStyle = sun;
  for (let j = -r; j < r; j += 3) {
    const width = Math.sqrt(r * r - j * j);
    c.fillRect(x - width, y + j, width * 2, 3.1 - (j / r + 1) ** 2 * 0.56);
  }
  c.fillStyle = ink + '88';
  c.font = '10px Consolas, monospace';
  for (let i = 0; i < 4; i++) {
    const x = w * (i % 2 ? 0.92 : 0.08),
      y = h * (i > 1 ? 0.74 : 0.18);
    c.fillRect(x - 4, y, 9, 1);
    c.fillRect(x, y - 4, 1, 9);
  }
}
function draw(time) {
  const t = time / 1000;
  g.drawImage(sky, 0, 0, w, h);
  const { x, y, r } = moon;
  const strength = signals.reduce((v, n) => Math.max(v, n.energy), 0);
  g.strokeStyle = accent;
  g.lineWidth = 1.5;
  const a = t * 0.32;
  g.beginPath();
  g.arc(x, y, 1.14 * r, a, a + 0.55 + strength * 0.6);
  g.stroke();
  g.beginPath();
  g.arc(x, y, 1.14 * r, a + 3.14, a + 3.22);
  g.stroke();
  // Subtle hexadecimal streams, clipped at the horizon.
  g.font = '10px Consolas, monospace';
  g.textAlign = 'center';
  for (let j = 0; j < 22; j++) {
    const X = hash(j + 7) * w,
      Y = ((hash(j) + t * (0.035 + 0.035 * hash(j + 2))) % 1) * h * 0.64;
    if (Math.abs(X - x) < r * 1.24 || Y < h * 0.22) continue;
    for (let k = 0; k < 8; k++) {
      if (Y - 12 * k < h * 0.16) break;
      g.fillStyle = k ? ink : accent;
      g.globalAlpha = (1 - k / 8) * (k ? 0.19 : 0.67);
      g.fillText(
        code[Math.floor(hash(j * 7 + k + Math.floor(t * 2)) * code.length)],
        X,
        Y - 12 * k,
      );
    }
  }
  g.globalAlpha = 1;
  const rows = 42,
    cols = Math.min(164, Math.ceil(w / 6)),
    step = w / cols;
  const ys = new Float32Array(cols + 1);
  const sweep = (t * 0.085) % 1;
  for (let j = 0; j < rows; j++) {
    const z = j / rows;
    const glow = exp(-(((z - sweep) * 32) ** 2));
    const channel = signals
      .map((s) => ({ ...s, weight: s.energy * exp(-(((z - s.z) * 6) ** 2)) }))
      .filter((s) => s.weight > 0.01);
    const peak = 0.48 + 0.35 * z + 0.024 * cos(z * 9 + t * 0.42);
    const scale = 0.12 + 0.04 * sin(z * 11 + t * 0.29);
    const focus = pointer.power * exp(-(((z - pointer.y) * 4) ** 2));
    const stroke = glow > 0.4 ? accent : ink;
    const alpha = 0.12 + 0.21 * (0.5 + 0.5 * sin(z * 20 - t * 0.52)) + 0.48 * glow;
    g.beginPath();
    for (let i = 0; i <= cols; i++) {
      const u = i / cols;
      const p = u * 8 + z * 4 + t * 0.27;
      let height =
        sin(p + sin(1.8 * p + z * 8) * 0.32) * 0.57 +
        cos(u * 12 - z * 7 - t * 0.33) * 0.34 +
        sin(u * 23 + z * 9 + t * 0.25) * 0.17;
      height += 0.042 * sin(p * 7 - z * 15) + 0.02 * sin(p * 16 + z * 13);
      height += focus * exp(-(((u - pointer.x) * 6) ** 2)) * 1.05;
      for (const s of channel) height += s.weight * exp(-(((u - s.x) * 10) ** 2)) * 0.68;
      const Y = (ys[i] = h * (peak - scale * height));
      g.lineTo(i * step, Y);
    }
    g.lineTo(w, h);
    g.lineTo(0, h);
    g.closePath();
    g.fillStyle = bg;
    g.fill();
    g.lineWidth = 0.74;
    g.strokeStyle = stroke;
    g.globalAlpha = alpha;
    g.stroke();
    g.globalAlpha = 1;
    g.font = '10px Consolas, monospace';
    for (let i = 0; i <= cols; i++) {
      const v = hash(j * 93 + i),
        u = i / cols;
      const near = focus > 0.1 && Math.abs(pointer.x - u) < 0.12;
      if (v < 0.2 && !near) continue;
      const lit =
        near || glow > 0.45 || channel.some((s) => s.weight > 0.22 && Math.abs(s.x - u) < 0.075);
      g.fillStyle = lit ? accent : ink;
      g.globalAlpha = lit ? 0.94 : Math.min(1, (alpha + 0.12) * (0.6 + v));
      const index =
        (Math.floor(v * code.length) + Math.floor(t * (lit ? 7 : 0.52) + i * 0.06)) % code.length;
      if (j % 3 === 0 || lit) g.fillText(code[index], i * step, ys[i] + 10);
      else g.fillRect(i * step, ys[i], 1.55, 1.55);
    }
    g.globalAlpha = 1;
  }
  if (pointer.power > 0.06) {
    const X = w * pointer.x,
      Y = h * (pointer.y * 0.54 + 0.2);
    g.globalAlpha = pointer.power;
    g.strokeStyle = accent;
    g.lineWidth = 1;
    line(g, X - 9, Y, X + 9, Y);
    line(g, X, Y - 9, X, Y + 9);
    g.font = '11px Consolas, monospace';
    g.fillStyle = accent;
    g.fillText(
      '0x' +
        Math.floor(pointer.x * 255)
          .toString(16)
          .padStart(2, '0')
          .toUpperCase(),
      Math.min(w - 23, X + 30),
      Y - 9,
    );
    g.globalAlpha = 1;
  }
}
function frame(now) {
  if (document.hidden || !host.clientWidth || reduced.matches) {
    raf = 0;
    return;
  }
  raf = requestAnimationFrame(frame);
  if (now - last < (signals.length || pointer.active ? 32 : 63)) return;
  last = now;
  const dt = Math.min(120, now - previous);
  previous = now;
  pointer.power += (Number(pointer.active) - pointer.power) * (1 - exp(-dt / 100));
  for (let j = signals.length - 1; j >= 0; j--) {
    signals[j].energy *= exp(-dt / 430);
    if (signals[j].energy < 0.025) signals.splice(j, 1);
  }
  draw(now);
}
export function drawLandscape() {
  if (!host.clientWidth || document.hidden) return;
  w = host.clientWidth;
  h = host.clientHeight;
  d = Math.min(1.5, devicePixelRatio);
  light = document.documentElement.dataset.theme === 'light';
  bg = light ? '#f0f2f5' : '#101013';
  ink = light ? '#2e3849' : '#eee8e5';
  accent = light ? '#c2213b' : '#ff5363';
  moon = { x: w * 0.63, y: h * 0.32, r: Math.min(w, h) * 0.114 };
  for (const c of [screen, sky]) {
    c.width = Math.round(w * d);
    c.height = Math.round(h * d);
  }
  g.setTransform(d, 0, 0, d, 0, 0);
  background();
  if (reduced.matches) {
    clearLights();
    pointer.power = 0;
  }
  screen.dataset.motion = reduced.matches ? 'off' : 'on';
  draw(reduced.matches ? 0 : performance.now());
  if (!raf && !reduced.matches) raf = requestAnimationFrame(frame);
}
panel.addEventListener('pointermove', (e) => {
  if (!w || reduced.matches) return;
  const rect = host.getBoundingClientRect();
  pointer.x = (e.clientX - rect.left) / w;
  pointer.y = ((e.clientY - rect.top) / h - 0.2) / 0.54;
  pointer.active = pointer.y >= 0 && pointer.y <= 1;
});
panel.addEventListener('pointerleave', () => (pointer.active = false));
document.addEventListener('visibilitychange', drawLandscape);
reduced.addEventListener('change', drawLandscape);
new MutationObserver(drawLandscape).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['data-theme'],
});
export function lightNote(n) {
  if (reduced.matches) return;
  signals.push({
    x: 0.08 + (0.84 * n.k) / 24,
    z: 0.12 + n.r * 0.092,
    energy: Math.min(1, n.a * 2 + 0.25),
  });
}
export function clearLights() {
  signals.length = 0;
  pointer.active = false;
}
