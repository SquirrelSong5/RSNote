import type { CircuitPlan } from '../domain/circuit.ts';
import type { Show } from '../domain/show.ts';
import { sceneFor, type ShowScene } from '../domain/show-scene.ts';
import { frameWidth, frameHeight, renderShow, estimate } from '../domain/show-render.ts';
import { btn, ic, setPressed } from './dom.js';
import { optionTags } from './choices.js';

export const showButton = () =>
  btn(
    { id: 'eng-show' },
    ic('stage') + '演出预览',
    '切换结构与演出预览',
    '',
    false,
    false,
    '演出预览',
  );
export const showTools = `<div id="eng-audience" hidden>
 <label>${ic('eye')}<select id="eng-seat" aria-label="观众视角"></select></label>
 <span id="eng-stats" title="${estimate}"></span>
 <select id="eng-object" aria-label="演出对象"></select>
 <label><input id="eng-locked" type="checkbox" role="switch">锁定</label>
 </div>`;

// Keep both the structure canvas and its ResizeObserver mounted. Only the preview uses perspective.
export function mountShow(
  root: HTMLElement,
  project: { show?: Show },
  clock: () => number,
  follow: () => void,
  lock: (next: Show) => void,
) {
  const canvas = root.querySelector<HTMLCanvasElement>('#eng-frame');
  const button = root.querySelector<HTMLButtonElement>('#eng-show');
  const seat = root.querySelector<HTMLSelectElement>('#eng-seat');
  const stats = root.querySelector<HTMLElement>('#eng-stats');
  const object = root.querySelector<HTMLSelectElement>('#eng-object');
  const locked = root.querySelector<HTMLInputElement>('#eng-locked');
  const controls = root.querySelector<HTMLElement>('#eng-audience');
  const ctx = canvas.getContext('2d');
  canvas.width = frameWidth;
  canvas.height = frameHeight;
  let scene: ShowScene,
    active = false,
    frame = 0,
    last = -1,
    running = false;
  function draw() {
    if (!active || !scene) return;
    const t = Math.floor(clock() * 2);
    if (t === last) return;
    last = t;
    try {
      const error = scene.plan.issues.find((i) => i.level === 'error');
      if (error) throw Error(error.message);
      const { rgba, stats: s } = renderShow(scene, seat.value, t);
      ctx.putImageData(new ImageData(rgba, frameWidth, frameHeight), 0, 0);
      const screen = s.screen;
      const message = ['几何估算', t + ' 游戏刻', s.visible + '/' + s.active + ' 点可见'];
      if (screen)
        message.push(
          screen.visibleFraction === null
            ? '屏幕出框'
            : '屏内可见 ' + Math.round(screen.visibleFraction * 100) + '%',
        );
      if (screen?.clipFraction) message.push('裁切 ' + Math.round(screen.clipFraction * 100) + '%');
      if (screen?.video) message.push('视频帧 ' + screen.video.frame + '（刻 ' + screen.video.tick + '）');
      if (s.missing.length) message.unshift('锚点缺失 ' + s.missing.join('、'));
      if (s.conflicts.length) message.unshift('锚点歧义 ' + s.conflicts.join('、'));
      stats.textContent = message.join(' · ');
      stats.title = stats.textContent + ' · ' + estimate + ' · 屏幕和视频仅预览，图层可在舞台数据包中另选导出';
    } catch (error) {
      ctx.clearRect(0, 0, frameWidth, frameHeight);
      stats.textContent = stats.title = error.message;
    }
  }
  function animate() {
    frame = 0;
    draw();
    if (active && running) frame = requestAnimationFrame(animate);
  }
  function sync() {
    cancelAnimationFrame(frame);
    last = -1;
    animate();
  }
  button.onclick = () => {
    active = !active;
    root.classList.toggle('eng-watching', active);
    setPressed(button, active);
    controls.hidden = canvas.hidden = !active;
    follow();
    sync();
  };
  seat.onchange = sync;
  function reflect() {
    locked.checked = project.show?.locked.includes(object.value) ?? false;
  }
  object.onchange = reflect;
  locked.onchange = () => {
    const show = project.show,
      id = object.value;
    if (!show || !id) return;
    lock({
      ...show,
      locked: locked.checked ? [...show.locked, id] : show.locked.filter((i) => i !== id),
    });
    reflect();
  };
  return {
    get active() {
      return active;
    },
    bind(plan: CircuitPlan) {
      scene = sceneFor(plan, project.show);
      const previous = seat.value;
      seat.innerHTML = optionTags(
        scene.views.map((v) => [v.id, v.id]),
        previous,
      );
      const show = scene.show;
      const names = [...show.layers, ...show.views, ...(show.screen ? [show.screen] : [])].map(
        (o) => [o.id, o.id],
      );
      object.innerHTML = optionTags(names, object.value);
      object.hidden = locked.parentElement.hidden = !names.length;
      reflect();
      last = -1;
    },
    playback(on: boolean) {
      running = on;
      sync();
    },
    draw,
    close() {
      active = false;
      cancelAnimationFrame(frame);
    },
  };
}
