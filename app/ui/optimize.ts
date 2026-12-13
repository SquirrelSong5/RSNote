import { bindDisclosures, disclosure } from './disclosure.ts';
import { audibleScore, budgetSettings, optimize } from '../domain/optimize.ts';
import { supportsFor, supportError } from '../domain/support.ts';
import { recommendedWidth } from '../domain/circuit.ts';
import type { CircuitLayout, CircuitRouting } from '../domain/circuit.ts';
import { state } from './session.js';
import { dlg, esc, ic, modal, tip } from './dom.js';
import { pause, audition } from './audio.js';
import { update } from './history.js';
import { label } from './engineering-data.ts';
import { validate } from '../domain/validate.js';

const routes: Record<CircuitRouting, string> = {
  track: '按音轨',
  compact: '同刻复用',
  instrument: '按音色',
  group: '按分组',
};
const layouts: Record<CircuitLayout, string> = { snake: '折返', straight: '直线' };

function options(labels: Record<string, string>) {
  return Object.entries(labels)
    .map(([id, name]) => `<option value="${id}">${esc(name)}</option>`)
    .join('');
}

function cost({ removed, naturalized }: { removed: number; naturalized: number }) {
  return [
    removed ? '删 ' + removed + ' 音' : '不删音',
    naturalized ? '取消 ' + naturalized + ' 处延音' : removed ? '保留其余延音' : '保留延音',
  ].join('，');
}

type Comparison = ReturnType<typeof optimize>;

// Matching counts alone don't imply matching notes. All reduced plans
// strip unprotected tails, while protected notes are shared unchanged.
function samePlans(result: Comparison) {
  const groups: Comparison['report']['candidates'][] = [];
  for (const c of result.report.candidates) {
    const group = groups.find(([other]) => {
      if (other.removed !== c.removed || other.naturalized !== c.naturalized) return false;
      const tracks = result.preview(other.id).tracks;
      return result.preview(c.id).tracks.every((tr, r) =>
        tr.clips.every((clip, k) => {
          const ns = tracks[r].clips[k].ns;
          return ns.length === clip.ns.length && ns.every((n, i) => n.id === clip.ns[i].id);
        }),
      );
    });
    if (group) group.push(c);
    else groups.push([c]);
  }
  return groups
    .filter((group) => group.length > 1)
    .map((group) => group.map((c) => c.label).join('、') + '的音符与延音相同')
    .join(' · ');
}

function planTable({ candidates, recommended }: Comparison['report'], commonReasons: string[]) {
  const headers = [
    '音符盒（个）',
    '删音（个）',
    '取消延音（处）',
    '总方块（块）',
    '宽 × 深（格）',
    '预算与结构',
  ];
  return `<table aria-label="方案比较"><thead><tr><th scope="col">方案</th>
    ${headers.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>
    ${candidates
      .map(({ id, label, stats: s, removed, naturalized, reasons, feasible }) => {
        const values = [
          s?.noteBlocks ?? '—',
          removed,
          naturalized,
          s?.totalBlocks ?? '—',
          s ? s.size.x + ' × ' + s.size.z : '—',
          feasible
            ? '达标'
            : reasons.filter((reason) => !commonReasons.includes(reason)).join(' / ') || '未达标',
        ];
        return `<tr class="${feasible ? '' : 'op-over'}">
        <th scope="row"><label class="choice-row"><input type="radio" name="op-plan" value="${id}" ${id === (recommended ?? 'full') ? 'checked' : ''}>
        ${label}${id === recommended ? '<span>推荐</span>' : ''}</label></th>
        ${values.map((value, i) => `<td data-heading="${headers[i]}" class="${i === 1 ? 'op-cost' : ''}">${esc(value)}</td>`).join('')}
      </tr>`;
      })
      .join('')}</tbody></table>`;
}

export function optimizeDialog() {
  const p = state.p;
  if (!p || state.trial) return tip('请先打开工程并结束试改');
  pause();
  const revision = p.revision,
    cursor = state.cursor,
    initial = budgetSettings(p);
  const supports = Object.fromEntries(supportsFor(p.gameVersion).map(({ id }) => [id, label(id)]));
  if (supportError(initial.support, p.gameVersion))
    supports[initial.support] = label(initial.support) + '（版本不兼容）';
  modal(
    '音乐预算与方案比较',
    `<div id="optimize">
 <div class="op-line op-budget">
 <label>音符盒上限<input id="op-blocks" type="number" required min="0" value="512"></label>
 <label>保护轨<select id="op-track"><button type="button"><selectedcontent></selectedcontent></button><option value="0">不保护</option>${p.tracks.map((tr, i) => `<option value="${i + 1}" ${i === state.focus ? 'selected' : ''}>${i + 1} · ${esc(tr.name)}</option>`).join('')}</select></label>
 <button type="button" class="light" id="op-run">重新比较</button></div>
 ${disclosure(
   'op-structure',
   '结构设置',
   `
 <div class="op-line">
 <label>分线<select id="op-routing">${options(routes)}</select></label>
 <label>布局<select id="op-layout">${options(layouts)}</select></label>
 <label>宽度上限<input id="op-width" type="number" required min="1" max="360000"></label>
 <button type="button" id="op-recommend" data-tip="恢复推荐宽度，随分线调整"></button>
 <label>支撑<select id="op-support">${options(supports)}</select></label>
 <button type="button" id="op-restore">沿用工程设置</button>
 </div>
 直线也按实际宽度检查。应用时保存这四项设置。
 `,
   'op-settings',
 )}
 <div id="op-result" role="status"></div>
 <div id="op-scope"></div>
 <section aria-label="方案比较"></section>
 <div id="op-equal"></div>
 <div id="op-warnings"></div>
 <div id="op-estimate"></div>
 <div class="op-line op-actions">
 <div class="btn-row" role="group" aria-label="试听">
 <button type="button" id="op-a">${ic('speaker', 14)}试听原谱</button>
 <button type="button" id="op-b">${ic('speaker', 14)}试听所选</button>
 <button type="button" id="op-stop">停止</button>
 </div>
 <button type="button" id="op-copy" data-tip="复制 AI 方案和材料统计">复制方案 JSON</button>
 </div>
 <output role="status"></output></div>`,
  );
  const root = dlg.querySelector('#optimize') as HTMLElement;
  bindDisclosures(root);
  const form = root.closest('form');
  const foot = form.querySelector('.dfoot');
  foot.innerHTML = `
    <label><input type="checkbox" role="switch" id="op-build">应用后进入结构编辑器</label>
    <span id="op-cost" aria-live="polite"></span>
    <button type="button" class="white" id="op-apply" aria-describedby="op-cost">应用所选</button>`;
  const get = (id: string) => form.querySelector('#op-' + id) as HTMLInputElement;
  const list = root.querySelector('section'),
    status = root.querySelector('output');
  let result: ReturnType<typeof optimize>,
    chosen: string,
    serial = 0,
    player: { stop(): void },
    timer: ReturnType<typeof setTimeout>;
  const active = () =>
    root.isConnected && dlg.open && state.p === p && p.revision === revision && !state.trial;
  function stop() {
    serial++;
    clearTimeout(timer);
    player?.stop();
    player = null;
    get('stop').disabled = true;
    for (const side of ['a', 'b']) get(side).setAttribute('aria-pressed', 'false');
    status.textContent = '';
  }
  dlg.addEventListener('close', stop, { once: true });
  function reset() {
    stop();
    // Keep the controls under the pointer while stale results are cleared.
    if (result) form.style.height = form.getBoundingClientRect().height + 'px';
    result = null;
    list.replaceChildren();
    for (const id of ['scope', 'equal', 'warnings', 'cost', 'estimate']) get(id).textContent = '';
    get('apply').textContent = '应用所选';
    get('result').textContent = '设置已更改，请重新比较';
    for (const id of ['apply', 'copy', 'a', 'b']) get(id).disabled = true;
  }
  function describe() {
    get('settings').textContent = [
      routes[get('routing').value],
      layouts[get('layout').value],
      '宽度上限 ' + (get('width').value || '—') + ' 格',
      supports[get('support').value],
    ].join(' · ');
  }
  let autoWidth: boolean;
  function suggest(
    width = recommendedWidth(p, {
      routing: get('routing').value as CircuitRouting,
      layout: get('layout').value as CircuitLayout,
    }),
  ) {
    get('recommend').hidden = get('layout').value !== 'snake';
    get('recommend').textContent = '推荐 ' + width;
    if (autoWidth) get('width').value = String(width);
  }
  function restore() {
    for (const [id, value] of Object.entries(initial)) get(id).value = String(value);
    autoWidth = p.buildWidth === undefined;
    suggest(autoWidth ? initial.width : undefined);
    describe();
    compare();
  }
  get('restore').onclick = restore;
  get('recommend').onclick = () => {
    autoWidth = true;
    suggest();
    describe();
    compare();
  };
  for (const id of ['blocks', 'track', 'routing', 'layout', 'width', 'support'])
    get(id).oninput = () => {
      if (id === 'width') autoWidth = false;
      if (id === 'routing' || id === 'layout') suggest();
      reset();
      describe();
    };
  function choose(id: string) {
    stop();
    chosen = id;
    const c = result.report.candidates.find((c) => c.id === id);
    const s = c.stats;
    get('estimate').innerHTML = `<div class="op-materials">
      <strong>已选 · ${c.label}</strong>
      ${
        s
          ? `<span>音符盒 <b>${s.noteBlocks}</b></span>
         <span>中继器 <b>${s.materials.repeater ?? 0}</b></span>
         <span>红石粉 <b>${s.materials.redstone_wire ?? 0}</b></span>
         <span>${esc(supports[s.support])} <b>${s.materials[s.support] ?? 0}</b></span>
         ${c.saved ? `<span>比原谱省 ${c.saved} 个音符盒</span>` : ''}`
          : '未生成电路'
      }
      </div><div class="op-method">${esc(c.method)}</div>`;
    get('apply').disabled = !c.feasible;
    get('cost').textContent = cost(c);
    get('apply').textContent = c.feasible ? '应用' + c.label : c.label + '未达标';
  }
  function compare() {
    reset();
    try {
      if (!active()) throw Error('工程已变化，请重新打开');
      result = optimize(p, {
        blocks: get('blocks').valueAsNumber,
        width: get('width').valueAsNumber,
        routing: get('routing').value as CircuitRouting,
        layout: get('layout').value as CircuitLayout,
        support: get('support').value,
        protect: +get('track').value,
      });
      const { recommended, message, protectedHits, candidates, excludedTracks, zeroNotes, budget } =
        result.report;
      const original = candidates[0].stats;
      const commonReasons = candidates[0].reasons.filter((reason) =>
        candidates.every((c) => c.reasons.includes(reason)),
      );
      get('result').textContent = recommended
        ? ''
        : [(!commonReasons.length || protectedHits > budget.blocks) && message, ...commonReasons]
            .filter(Boolean)
            .join(' · ');
      get('scope').textContent = [
        '全曲',
        original && '原谱 ' + original.hits + ' 次触发',
        budget.protect && '保护轨 ' + protectedHits + ' 次触发',
        excludedTracks.length ? '跳过第 ' + excludedTracks.join('、') + ' 轨' : '所有轨均可听',
        zeroNotes && '忽略零力度 ' + zeroNotes + ' 音',
      ]
        .filter(Boolean)
        .join(' · ');
      const warnings = new Map<string, string[]>();
      for (const c of candidates) {
        for (const issue of c.issues) {
          if (issue.level !== 'warning') continue;
          if (!warnings.has(issue.message)) warnings.set(issue.message, []);
          const labels = warnings.get(issue.message);
          if (!labels.includes(c.label)) labels.push(c.label);
        }
      }
      if (excludedTracks.includes(budget.protect)) warnings.set('保护轨当前不可听', []);
      get('warnings').innerHTML = [...warnings]
        .map(
          ([msg, labels]) =>
            `<div>${labels.length && labels.length < candidates.length ? labels.join('、') + ' · ' : ''}${esc(msg)}</div>`,
        )
        .join('');
      list.innerHTML = planTable(result.report, commonReasons);
      get('equal').textContent = candidates.some((c) => c.stats) ? samePlans(result) : '';
      for (const row of list.querySelectorAll('tbody tr')) {
        const radio = row.querySelector('input');
        radio.onchange = () => choose(radio.value);
        row.addEventListener('click', (event) => {
          if ((event.target as Element).closest('label')) return;
          radio.focus({ preventScroll: true });
          radio.click();
        });
      }
      for (const id of ['copy', 'a', 'b']) get(id).disabled = false;
      choose(recommended ?? 'full');
      form.style.height = '';
    } catch (e) {
      get('result').textContent = e.message;
    }
  }
  get('run').onclick = compare;
  get('stop').onclick = stop;
  function bind(id: string, fn: () => unknown) {
    get(id).onclick = async () => {
      stop();
      const ticket = serial;
      try {
        if (!active() || !result) throw Error('工程或条件已变化，请重新比较');
        await fn();
      } catch (e) {
        if (serial !== ticket) return;
        stop();
        status.textContent = e.message;
      }
    };
  }
  for (const side of ['a', 'b'])
    bind(side, async () => {
      const ticket = serial,
        q = result.preview(side === 'a' ? 'full' : chosen);
      get('stop').disabled = false;
      get(side).setAttribute('aria-pressed', 'true');
      const next = await audition(audibleScore(q), cursor);
      if (ticket !== serial || !active()) return next.stop();
      player = next;
      status.textContent =
        '正在从光标试听 ' + (side === 'a' ? 'A · 原谱' : 'B · 所选') + ' · 最多 15 秒';
      timer = setTimeout(stop, 15000);
    });
  bind('copy', async () => {
    const ticket = serial;
    await navigator.clipboard.writeText(
      JSON.stringify({ ...result.report, selected: chosen }, null, 2),
    );
    if (ticket === serial) status.textContent = '已复制方案和材料统计，未包含原曲与音符数据';
  });
  bind('apply', () => {
    const q = result.select(chosen);
    validate({ format: 'RSNote-prototype-1', project: q });
    update('应用音乐预算方案', () => {
      p.tracks = q.tracks;
      p.buildWidth = q.buildWidth;
      p.buildRouting = q.buildRouting;
      p.buildLayout = q.buildLayout;
      p.buildSupport = q.buildSupport;
      if (chosen !== 'full') state.selected = [];
    });
    if (p.revision !== revision) {
      if (get('build').checked)
        dlg.addEventListener(
          'close',
          async () => {
            try {
              const { engineering } = await import('./engineering.ts');
              if (p === state.p && !dlg.open) engineering();
            } catch (e) {
              tip('已应用，无法打开结构编辑器 · ' + e.message);
            }
          },
          { once: true },
        );
      dlg.close();
      tip('已应用方案和结构设置，可撤销');
    }
  });
  restore();
}
