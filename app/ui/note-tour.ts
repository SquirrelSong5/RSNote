import { ic } from './icons.ts';
import { voices } from '../domain/catalog.js';
import { midi } from '../domain/score.js';
import { modeTable } from './mode-guide.ts';
import { state } from './session.js';
type Card = [
  label: string,
  block: string,
  name: string,
  result: string,
  adjust: string,
  sound: string,
  key: number,
  head?: boolean,
];
const pages: {
  title: string;
  copy: string;
  cards: Card[];
  legend: string;
  foot: string;
  demo: string;
  melody: number[];
}[] = [
  {
    title: '为什么竖琴弹不到 C7？',
    copy: '音符盒下方的方块叫<strong>底座</strong>，它决定你听到哪种乐器。每种乐器只有 <strong>25 档调音</strong>，覆盖不了 88 个琴键。以竖琴为例，从最低音 F♯3 右键点 24 次就到了最高音 F♯5。',
    cards: [
      ['竖琴 · 常用音', 'dirt', '泥土', '竖琴 C4', '右键 6 次', 'harp', 60],
      ['竖琴 · 最高音', 'dirt', '泥土', '竖琴 F♯5', '右键 24 次', 'harp', 78],
      ['换成金块', 'gold_block', '金块', '钟琴 C7', '右键 18 次', 'bell', 96],
    ],
    legend: 'C7 超出竖琴音域',
    foot: 'Java 26.1 起有 20 种底座音色，之前有 16 种。换成金块就能弹到 C7，但听到的是钟琴。想保留竖琴声，可以试试「资源包扩展音域」。',
    demo: '听原版竖琴',
    melody: [60, 64, 67, 72, 76, 78],
  },
  {
    title: '竖琴弹不到的高音，怎么补上？',
    copy: '假如曲子里没用到电子琴，RSNote 就能借用它的<strong>荧石底座</strong>。右边两个音符盒都放在荧石上，调了 24 次。启用随曲导出的资源包，<strong>电子琴就变成了高音竖琴</strong>。',
    cards: [
      ['原版竖琴', 'dirt', '泥土', '竖琴 C4', '右键 6 次', 'harp', 60],
      ['未启用资源包', 'glowstone', '荧石', '电子琴 F♯5', '右键 24 次', 'pling', 78],
      ['启用资源包', 'glowstone', '荧石', '竖琴 C7', '右键 24 次', 'harp', 96],
    ],
    legend: '荧石补出的高音',
    foot: 'Java 1.16.5 起，也能这样补低音。可借用的音色有限，启用这个资源包后，世界里其他使用电子琴音色的音符盒也会变声。',
    demo: '听扩展后的竖琴',
    melody: [60, 64, 67, 72, 76, 79, 84, 88, 91, 96],
  },
  {
    title: '同样是泥土底座，为什么能弹出三种声音？',
    copy: '三个音符盒上方各有一个<strong>自定义玩家头颅</strong>。三个头颅外观相同，写入的声音数据各不相同。红石触发时，<strong>头颅决定音色和音高</strong>，换底座也不会改变。',
    cards: [
      ['第一个音符盒', 'dirt', '泥土', '竖琴 C4', '玩家头颅', 'harp', 60, true],
      ['第二个音符盒', 'dirt', '泥土', '电子琴 E5', '玩家头颅', 'pling', 76, true],
      ['第三个音符盒', 'dirt', '泥土', '钟琴 C7', '玩家头颅', 'bell', 96, true],
    ],
    legend: '三个头颅各自指定的音',
    foot: 'Java 1.20 起，头颅要放在音符盒上，保留声音数据并启用配套资源包。单放头颅不会响。',
    demo: '依次试听',
    melody: [60, 76, 96],
  },
];

const names = ['原版音符盒', '资源包扩展音域', '头颅独立发声'];
function range(current: number) {
  let white = 0,
    html = '',
    marks = '';
  for (let k = 21; k <= 108; k++) {
    const black = [1, 3, 6, 8, 10].includes(k % 12);
    let color = '';
    if (current === 2) color = pages[current].cards.some((c) => c[6] === k) ? 'green' : '';
    else if (k >= 54 && k <= 78) color = 'blue';
    else if (current === 1 && k > 78 && k <= 96) color = 'green';
    else if (k === 96) color = 'gold';
    const mark = [60, 96].includes(k) || (current === 2 && k === 76);
    html +=
      '<i data-key="' +
      k +
      '" class="key ' +
      (black ? 'black ' : '') +
      color +
      (mark ? ' mark' : '') +
      '" style="' +
      (black ? 'left:' + (white / 52) * 100 + '%' : '') +
      '"></i>';
    if (mark)
      marks +=
        '<span style="left:' +
        ((white + 0.5) / 52) * 100 +
        '%;color:var(--' +
        color +
        ');font-weight:600">' +
        (k === 60 ? 'C4' : k === 76 ? 'E5' : 'C7') +
        '</span>';
    if (!black) white++;
  }
  return (
    '<div class="legend"><b>88 键音域</b>' +
    (current === 2 ? '' : '<span><i style="background:var(--blue)"></i>竖琴原有的 25 个音</span>') +
    '<span><i style="background:var(--' +
    (current ? 'green' : 'gold') +
    ')"></i>' +
    pages[current].legend +
    '</span></div><div class="keys">' +
    html +
    '</div><div class="ticks"><span>A0</span>' +
    marks +
    '<span>C8</span></div>'
  );
}

// Original pixel art for offline use. The game cache only provides block textures.
function pixelArt(rows: string[], colors: string[]) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = rows.length;
  const g = canvas.getContext('2d');
  rows.forEach((row, y) =>
    [...row].forEach((v, x) => {
      g.fillStyle = '#' + colors[+v];
      g.fillRect(x, y, 1, 1);
    }),
  );
  return canvas.toDataURL();
}
const hair = ['362319', '472e1b', '5e3c28', 'bd805c', 'e4aa79', 'fff1de', '61579c', '8c4d37'];
const art = {
  dirt: pixelArt(
    [
      '212013320123',
      '130221210230',
      '221312031201',
      '022103212231',
      '311202140112',
      '220311221330',
      '012123320122',
      '230113211203',
      '102201223110',
      '223142101321',
      '211301322202',
      '320122102131',
    ],
    ['68472e', '825939', '956846', 'ae8359', '8d8073'],
  ),
  gold_block: pixelArt(
    [
      '11111111',
      '14432231',
      '14322321',
      '13223221',
      '12232221',
      '12322211',
      '13222111',
      '11111111',
    ],
    ['995913', 'c69122', 'f9cd35', 'ffea68', 'fffbbc'],
  ),
  portrait: pixelArt(
    [
      '10121201',
      '11011012',
      '24344341',
      '34333443',
      '45633654',
      '34377343',
      '43233234',
      '33277233',
    ],
    hair,
  ),
  hair: pixelArt(
    [
      '12101201',
      '01121100',
      '21011121',
      '11001210',
      '40131102',
      '34321001',
      '33412110',
      '34340012',
    ],
    hair,
  ),
  crown: pixelArt(
    [
      '10111201',
      '01221000',
      '21010122',
      '10112010',
      '01121102',
      '10121001',
      '11012110',
      '21000112',
    ],
    hair,
  ),
  note_block: pixelArt(
    [
      '000000000000',
      '011111111110',
      '012323232310',
      '013434343210',
      '012343434310',
      '013434343210',
      '012343434310',
      '013434343210',
      '012343434310',
      '013232323210',
      '011111111110',
      '000000000000',
    ],
    ['2b2119', '533324', 'a46446', '5e3827', 'bd7853'],
  ),
  glowstone: pixelArt(
    [
      '02131002',
      '31002410',
      '03211320',
      '14320011',
      '21101342',
      '00113230',
      '12420211',
      '01310132',
    ],
    ['774323', 'ae7039', 'efb553', 'ffe481', 'fff6cc'],
  ),
};
function materials(root: HTMLElement, game: string) {
  const set = (id: string, url: string) => root.style.setProperty('--' + id, 'url("' + url + '")');
  for (const [id, url] of Object.entries(art)) set(id, url);
  if (game)
    void window.desktop
      .textures(game, ['dirt', 'gold_block', 'glowstone', 'note_block'])
      .then((images) => {
        for (const [id, url] of Object.entries(images)) set(id, url[0]);
      })
      .catch(() => {}); // The illustrated blocks stay in place when the cache is unavailable.
}
function cube(type: string, y: number) {
  return `<div class="cube ${type}" style="bottom:${y}px"><div class="face front"></div><div class="face side"></div><div class="face top"></div></div>`;
}
function card([label, block, name, result, adjust, , , head]: Card, special: boolean) {
  return `<article class="${special ? 'special' : ''}">
 <div class="label">${special ? ic('check') : ''}${label}</div>
 <div class="object"><div class="model" role="img" aria-label="${name}上的音符盒${head ? '和玩家头颅' : ''}">
 ${cube(block, 96)}${cube('note_block', 148)}${head ? cube('head', 177) : '<span class="particle">' + ic('note', 19) + '</span>'}
 </div></div>
 <button type="button" class="listen" aria-label="试听${result}">${ic('speaker')}${result}</button>
 <div class="caption"><i class="chip ${block}"></i>${name} · ${adjust}</div></article>`;
}
const headVisibility = `<div class="head-visibility">
  <label><input type="checkbox" role="switch" aria-describedby="tour-visibility">隐藏头颅</label>
  <p id="tour-visibility">此开关只影响图解。隐藏后声音不变，头颅仍占上方一格。</p>
  <p>Java 1.21.9 起，在「放进游戏」里打开「隐藏头颅」，导出的资源包就会隐藏头颅。若按默认外观导出，在游戏里把交付包中的 transparent-heads.zip 放到 resources.zip 上方并启用，也能隐藏。</p>
</div>`;
export function openTour(container: HTMLElement, selector: string, close: () => void) {
  const picker = document.querySelector('#' + selector);
  const scheme = (picker instanceof HTMLSelectElement ? picker.value
    : picker?.querySelector<HTMLInputElement>('input:checked')?.value) ?? '';
  const game: string =
    selector === 'new-mode'
      ? document.querySelector<HTMLElement>('#game [aria-pressed=true]')?.dataset.choice
      : state.p?.gameVersion;
  container.innerHTML = `<div class="tour">
 <header><b>音符盒发声图解</b><span></span><button type="button" class="tour-close" aria-label="关闭图解">${ic('close', 21)}</button></header>
 <nav aria-label="发声方式">${names.map((name, i) => `<button type="button"><i class="${['chip note_block', 'chip glowstone', 'portrait'][i]}"></i>${name}</button>`).join('')}</nav>
 <section aria-live="polite"></section>${modeTable(scheme)}</div>`;
  const root = container.querySelector<HTMLElement>('.tour');
  root.querySelector('header span').textContent = 'Minecraft Java ' + (game ?? '');
  root.querySelector<HTMLButtonElement>('.tour-close').onclick = close;
  materials(root, game);
  const tabs = root.querySelectorAll('nav button');
  const view = root.querySelector('section');
  let token = 0,
    source: AudioBufferSourceNode,
    bank: Promise<AudioBuffer[]>;
  function clear() {
    view.querySelectorAll('.active,.hot').forEach((n) => n.classList.remove('active', 'hot'));
  }
  function stop() {
    token++;
    source?.stop();
    source = undefined;
    clear();
  }
  function show(current: number) {
    stop();
    container.scrollTop = 0;
    tabs.forEach((b, i) => b.setAttribute('aria-pressed', String(i === current)));
    const p = pages[current];
    view.innerHTML = `<h1>${p.title}</h1><p>${p.copy}</p><div class="scene">${p.cards.map((c, i) => card(c, current === 1 && i === 2)).join('')}</div>${current === 2 ? headVisibility : ''}${range(current)}
 <div class="foot"><p>${p.foot}</p><button type="button">${ic('play')}${p.demo}</button></div>`;
    const demo = view.querySelector<HTMLButtonElement>('.foot button');
    const cards = view.querySelectorAll('article');
    async function play(index?: number) {
      const cancel = index === undefined && demo.dataset.running === 'yes';
      stop();
      demo.dataset.running = 'no';
      demo.innerHTML = ic('play') + p.demo;
      if (cancel) return;
      const id = token;
      const seq = index === undefined ? p.melody : [p.cards[index][6]];
      if (index === undefined) {
        demo.innerHTML = ic('pause') + '停止试听';
        demo.dataset.running = 'yes';
      }
      try {
        const { ctx, decodeBank } = await import('./audio.js');
        if (id !== token) return;
        await ctx.resume();
        bank ??= window.desktop
          .media(game)
          .then((m) => decodeBank([], m))
          .catch(() => decodeBank([], { bank: null }));
        const buffers = await bank;
        for (const key of seq) {
          if (id !== token) return;
          const i =
            index ??
            (current === 2
              ? p.cards.findIndex((c) => c[6] === key)
              : key > 78
                ? 2
                : current === 0 && key === 78
                  ? 1
                  : 0);
          const slot = voices.findIndex((v) => v.id === p.cards[i][5]);
          clear();
          cards[i].classList.add('active');
          view.querySelector('[data-key="' + key + '"]').classList.add('hot');
          const voice = ctx.createBufferSource(),
            gain = ctx.createGain();
          voice.buffer = buffers[slot];
          voice.playbackRate.value = 2 ** ((key - midi(12, slot)) / 12);
          gain.gain.value = 0.36;
          voice.connect(gain).connect(ctx.destination);
          source = voice;
          const duration = seq.length === 1 ? 1.3 : seq.length === 3 ? 0.78 : 0.38;
          voice.start();
          gain.gain.setTargetAtTime(0.0001, ctx.currentTime + duration - 0.1, 0.024);
          voice.stop(ctx.currentTime + duration);
          await new Promise((r) => setTimeout(r, duration * 1000));
        }
      } catch {
        if (id === token)
          view.querySelector('.foot p').textContent = '暂时无法试听，请检查音频输出。';
      } finally {
        if (id === token) {
          stop();
          demo.dataset.running = 'no';
          demo.innerHTML = ic('play') + p.demo;
        }
      }
    }
    cards.forEach((b, i) => (b.onclick = () => play(i)));
    demo.onclick = () => play();
  }
  tabs.forEach((b: HTMLButtonElement, i) => (b.onclick = () => show(i)));
  show(scheme === 'heads' ? 2 : 0);
  return stop;
}
