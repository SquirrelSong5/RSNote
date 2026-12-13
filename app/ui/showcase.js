import { sampleProject, sampleTicks } from '../domain/sample.js';
import { all } from '../domain/score.js';
import { $, ic, tip } from './dom.js';
import { audition } from './audio.js';
import { lightNote, clearLights } from './landscape.js';

const demo = sampleProject(),
  notes = all(demo)
    .filter((n) => n.r < 2)
    .sort((a, b) => a.t - b.t);
const button = $('#listen'),
  timer = $('#sample-time'),
  meter = $('#sample-progress');
$('.feature h2').textContent = demo.name;
$('.featureCaption p').textContent =
  demo.tracks.length + ' 条音轨　 ·　' + all(demo).length + ' 个音符';
let player,
  frame,
  offset = 0,
  epoch = 0,
  next = 0;
function clock(tick) {
  return '00:' + String(Math.floor(tick / 10)).padStart(2, '0');
}
function display(tick) {
  meter.style.transform = 'scaleX(' + tick / sampleTicks + ')';
  const text = (!tick && !player ? '' : clock(tick) + ' / ') + clock(sampleTicks);
  if (timer.textContent !== text) timer.textContent = text;
}
function control() {
  button.setAttribute('aria-pressed', String(!!player));
  button.innerHTML =
    ic(player ? 'pause' : 'play', 15) + (player ? '暂停' : offset ? '继续' : '试听');
}
export function stopShowcase(reset = true) {
  epoch++;
  cancelAnimationFrame(frame);
  if (player) {
    offset = player.position();
    player.stop();
    player = null;
  }
  if (reset) offset = 0;
  display(offset);
  control();
  clearLights();
}
function follow() {
  const tick = player.position();
  if (tick >= sampleTicks) return stopShowcase();
  while (next < notes.length && notes[next].t <= tick) {
    const n = notes[next++];
    if (tick - n.t < 1) lightNote(n);
  }
  display(tick);
  frame = requestAnimationFrame(follow);
}
button.onclick = async () => {
  if (player) return stopShowcase(false);
  const token = ++epoch;
  button.disabled = true;
  try {
    const result = await audition(demo, offset);
    if (token !== epoch) {
      result.stop();
      return;
    }
    player = result;
    next = 0;
    control();
    follow();
  } catch (e) {
    tip(e.message);
  } finally {
    button.disabled = false;
  }
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopShowcase(false);
});
display(0);
control();
