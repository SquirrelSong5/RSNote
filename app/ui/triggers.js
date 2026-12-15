import { tuning } from './roll-pitch.ts';
import { triggers, fmt, base, heard } from '../domain/score.js';
import { state } from './session.js';
import { $, modal, esc } from './dom.js';
import { pause } from './audio.js';
import { drumKey } from './workspace.js';
import { cube, voiceName } from './instruments.js';

// Use the same pulse expansion as export. A held note is several triggers,
// not one continuously powered note block.
export function showTriggers() {
  pause();
  let tick = Math.floor(state.cursor);
  const p = state.p;
  modal(
    '同刻触发明细',
    `<div class="pulse-browse"><button type="button" id="previous-hit">上一组</button>
 <b id="hit-time"></b><button type="button" id="next-hit">下一组</button></div>
 <div id="hit-list"></div><p>每刻 0.1 秒。包含所有音轨和延音补触发，灰色行表示当前未参与试听。调音次数从新放置的音符盒算起。</p>`,
  );
  function show() {
    const rows = [];
    let prev = -1,
      next = Infinity,
      count = 0;
    for (const n of triggers(p)) {
      if (n.t < tick) prev = Math.max(prev, n.t);
      else if (n.t > tick) next = Math.min(next, n.t);
      else {
        count++;
        if (rows.length < 256)
          rows.push(
            `<div class="hit-row${heard(n.r, p) ? '' : ' muted'}"><span>${esc(p.tracks[n.r].name)}</span>${cube(n.i)}<span>${base[n.i]} · ${esc(voiceName(n.i))}</span><b>${[7, 8, 9].includes(n.i) ? '打击乐' : drumKey(n.k, n.i)}</b><span>${tuning(n.k,n.i)}</span></div>`,
          );
      }
    }
    $('#hit-time').textContent = fmt(tick) + '　' + count + ' 次触发';
    $('#hit-list').innerHTML =
      (rows.join('') || '<p>这一刻没有音符盒触发</p>') +
      (count > rows.length ? '<p>仅显示前 256 次触发。</p>' : '');
    $('#previous-hit').disabled = prev < 0;
    $('#next-hit').disabled = !Number.isFinite(next);
    $('#previous-hit').onclick = () => {
      tick = prev;
      show();
    };
    $('#next-hit').onclick = () => {
      tick = next;
      show();
    };
  }
  show();
}
