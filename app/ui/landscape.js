// The cover is painted once per size/theme. Only a narrow reflection on
// the lake is animated, and only while the pointer is over the artwork.
const host = document.querySelector('#landscape');
const panel = host.parentElement;
const still = document.createElement('canvas'),
  water = document.createElement('canvas');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const { sin, cos, PI } = Math;
host.append(still, water);
const g = still.getContext('2d'),
  glints = water.getContext('2d');
let w,
  h,
  d,
  light,
  shore,
  sun,
  radius,
  depth,
  frame = 0,
  prev = 0,
  started = 0;
let aim = 0,
  drift = 0;
const ripples = [];
function rand(i) {
  const v = sin(i * 387.41 + 7) * 7225;
  return v - Math.floor(v);
}
function gradient(y, bottom, colors) {
  const fill = g.createLinearGradient(0, y, 0, bottom);
  colors.forEach((c, i) => fill.addColorStop(i / (colors.length - 1), c));
  return fill;
}
// Square samples form solid ridges; no animated terrain or contour paths.
function ridge(profile, shade, base, seed) {
  const unit = Math.max(5, Math.round(w / 116));
  for (let x = 0; x < w; x += unit) {
    const t = (x / w) * (profile.length - 1),
      i = Math.floor(t);
    const noise = sin(t * 6 + seed) * 0.008 + cos(t * 13 + seed) * 0.004;
    const top =
      Math.round((h * (profile[i] + (t - i) * (profile[i + 1] - profile[i]) + noise)) / unit) *
      unit;
    for (let y = top; y < base; y += unit) {
      const fade = Math.max(0, 1 - (y - top) / (h * 0.28));
      const v = Math.round(shade + (rand(x * 3 + y + seed) - 0.5) * 20 * fade);
      g.fillStyle = `rgb(${v} ${v} ${v})`;
      g.fillRect(x, y, unit - 1, unit - 1);
    }
  }
}
function paint() {
  const y = h * 0.32,
    ink = light ? '#333333' : '#dddddd';
  g.fillStyle = light ? '#f2f2f2' : '#141414';
  g.fillRect(0, 0, w, h);
  // A quiet reference grid and a small, fixed code inscription.
  g.fillStyle = ink;
  g.globalAlpha = 0.035;
  for (let x = 0; x < w; x += 32) g.fillRect(x, h * 0.17, 1, h * 0.43);
  for (let y = Math.round(h * 0.17); y < h * 0.6; y += 32) g.fillRect(0, y, w, 1);
  g.globalAlpha = 0.24;
  for (let i = 0; i < 32; i++) g.fillRect(rand(i) * w, h * (0.18 + rand(i + 7) * 0.31), 2, 2);
  g.globalAlpha = 1;
  // The moon itself is sampled on the same square grid as the hills.
  const unit = Math.max(4, Math.round(w / 145));
  for (let yy = -radius; yy <= radius; yy += unit) {
    for (let xx = -radius; xx <= radius; xx += unit) {
      if (xx * xx + yy * yy > radius * radius) continue;
      const v = Math.round((light ? 142 : 223) - (46 * (yy / radius + 1)) / 2);
      g.fillStyle = `rgb(${v} ${v} ${v})`;
      g.fillRect(sun + xx, y + yy, unit - 0.6, unit - 0.6);
    }
  }
  g.fillStyle = ink;
  g.globalAlpha = 0.38;
  g.font = '10px Consolas, monospace';
  g.fillText('0x01 / valley', w * 0.08, h * 0.245);
  g.fillText('[ 24 : 08 ]', w * 0.78, h * 0.43);
  g.globalAlpha = 1;
  ridge(
    [0.49, 0.43, 0.37, 0.4, 0.49, 0.53, 0.5, 0.46, 0.4, 0.42, 0.48],
    light ? 193 : 65,
    shore,
    1,
  );
  ridge(
    [0.51, 0.46, 0.43, 0.48, 0.53, 0.55, 0.5, 0.45, 0.39, 0.44, 0.49],
    light ? 164 : 89,
    shore,
    2,
  );
  g.fillStyle = gradient(shore, h * 0.86, light ? ['#dedede', '#f2f2f2'] : ['#222222', '#141414']);
  g.fillRect(0, shore, w, h - shore);
  g.fillStyle = ink;
  for (let i = 0; i < 170; i++) {
    g.globalAlpha = 0.025 + 0.055 * rand(i);
    g.fillRect(
      rand(2 * i) * w,
      shore + h * 0.24 * rand(i + 10) ** 1.6,
      rand(3 * i) * w * 0.035 + 2,
      1,
    );
  }
  g.globalAlpha = 1;
  ridge([0.48, 0.5, 0.56, 0.6, 0.65, 0.68, 0.68, 0.62, 0.57, 0.53, 0.5], light ? 130 : 114, h, 3);
  ridge(
    [0.62, 0.65, 0.68, 0.73, 0.8, 0.84, 0.85, 0.79, 0.71, 0.66, 0.63],
    light ? 102 : 76,
    h * 0.91,
    4,
  );
  ripples.length = 0;
  for (let i = 0; i < 96; i++) {
    const q = rand(i + 87);
    ripples.push({
      x: (rand(i) - 0.5) * radius * (0.9 + q * 0.88),
      y: q * q * depth,
      q,
      width: (0.04 + rand(i + 45) * 0.23) * radius,
      alpha: (0.12 + rand(i + 654) * 0.38) * (1 - q * q),
      phase: rand(i + 4) * PI * 2,
    });
  }
  reflect(0, 0);
}
function reflect(t, amount) {
  glints.clearRect(0, 0, 4 * radius, depth);
  glints.fillStyle = light ? '#777777' : '#dddddd';
  for (const p of ripples) {
    const phase = p.phase + t * (1 + p.q) + p.q * 9;
    const x = 2 * radius + p.x + amount * radius * (drift * p.q * 0.45 + 0.075 * sin(phase));
    glints.globalAlpha = p.alpha * (0.72 + amount * 0.27 * cos(phase));
    glints.fillRect(
      x - p.width / 2,
      p.y,
      p.width * (1 + amount * 0.32 * sin(phase)),
      1 + p.q * 0.95,
    );
  }
}
function animate(now) {
  if (reduced.matches) still.dataset.motion = 'off';
  if (document.hidden || host.closest('[hidden]') || reduced.matches) return stop();
  if (!started) prev = started = now;
  drift += (aim - drift) * (1 - Math.exp((prev - now) / 140));
  prev = now;
  const t = (now - started) / 1000;
  reflect(t, Math.min(1, t * 3));
  frame = requestAnimationFrame(animate);
}
function stop() {
  if (!frame) return;
  cancelAnimationFrame(frame);
  frame = started = drift = 0;
  reflect(0, 0);
}
function hover(e) {
  still.dataset.motion = reduced.matches ? 'off' : 'on';
  if (
    reduced.matches ||
    document.hidden ||
    !w ||
    e.target.closest('button, .featureCaption') ||
    document.querySelector('dialog[open]')
  )
    return stop();
  aim = (2 * (e.clientX - host.getBoundingClientRect().left)) / w - 1;
  if (!frame) frame = requestAnimationFrame(animate);
}
export function drawLandscape() {
  still.dataset.motion = reduced.matches ? 'off' : 'on';
  if (!host.clientWidth || document.hidden) return stop();
  const scale = Math.min(devicePixelRatio, 2);
  const day = document.documentElement.dataset.theme === 'light';
  if (reduced.matches) stop();
  if (w === host.clientWidth && h === host.clientHeight && light === day && scale === d) return;
  w = host.clientWidth;
  h = host.clientHeight;
  d = scale;
  light = day;
  shore = Math.round(h * 0.534);
  sun = Math.round(w * 0.63);
  radius = Math.round(Math.min(w, h) * 0.094);
  depth = Math.round(h * 0.13);
  still.width = Math.ceil(w * d);
  still.height = Math.ceil(h * d);
  water.width = Math.ceil(4 * radius * d);
  water.height = Math.ceil(depth * d);
  Object.assign(water.style, {
    position: 'absolute',
    left: sun - 2 * radius + 'px',
    top: shore + 'px',
    width: 4 * radius + 'px',
    height: depth + 'px',
  });
  for (const ctx of [g, glints]) ctx.setTransform(d, 0, 0, d, 0, 0);
  paint();
}
panel.addEventListener('pointermove', hover);
panel.addEventListener('pointerenter', hover);
panel.addEventListener('pointerleave', stop);
window.addEventListener('blur', stop);
document.addEventListener('visibilitychange', drawLandscape);
reduced.addEventListener('change', drawLandscape);
const observer = new MutationObserver(() => {
  if (document.querySelector('dialog[open]') || host.closest('[hidden]')) stop();
  else drawLandscape();
});
observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
observer.observe(document.querySelector('#home'), {
  attributes: true,
  attributeFilter: ['hidden'],
});
observer.observe(document.querySelector('dialog'), { attributes: true, attributeFilter: ['open'] });
