import { buildCircuit, type CircuitOptions, type CircuitProject } from '../domain/circuit.ts';
import { exampleLayout, readLayoutRule, type LayoutRule } from '../domain/layout-rule.ts';
import type { layoutLibrary, Request } from '../native/layout-library.ts';
import { optionTags } from './choices.js';
import { esc, ic } from './dom.js';
import { output } from './projects.js';
import { layoutPreview } from './layout-preview.ts';

const routes = [
  ['track', '按轨'],
  ['compact', '同刻复用'],
  ['instrument', '按音色'],
  ['group', '按分组'],
];
const directions = [
  ['east', '东'],
  ['south', '南'],
  ['west', '西'],
  ['north', '北'],
];
function field(label: string, id: string, value: number, min = 0, step = 1) {
  return `<label>${label}<input type="number" required data-field="${id}" value="${value}" min="${min}" step="${step}"></label>`;
}
function button(id: string, text: string, icon = '') {
  return `<button data-op="${id}">${icon ? ic(icon) : ''}${text}</button>`;
}
function form() {
  return `<div class="ly-row ly-head"><b id="ly-title">布局库</b><span>仅保存在本机</span>
 <span class="fill"></span>${button('new', '新建', 'plus')}${button('cancel', '关闭', 'close')}</div>
 <div class="ly-store">
 <div class="ly-row"><select id="ly-list" aria-label="本机布局"></select>${button('load', '载入')}${button('refresh', '刷新')}
 <input id="ly-name" placeholder="布局名称" aria-label="布局名称" maxlength="60">
 ${button('save', '保存', 'save')}${button('copy', '另存为')}</div>
 <div class="ly-row">${button('rename', '重命名')}${button('delete', '删除')}
 <input type="file" id="ly-file" accept=".json" hidden>
 ${button('import', '导入草稿', 'open')}${button('export', '导出草稿', 'out')}
 <span id="ly-status" role="status"></span></div></div>
 <div class="ly-work">
 <section class="ly-view"><div id="ly-map"></div>
 <small>北向上 · 拖动绿色终点或橙色预留区。黄点为音符，红圈为冲突。</small>
 <strong id="ly-count"></strong>
 <div id="ly-issues" role="status" tabindex="0"></div></section>
 <section class="ly-form">
 <div class="ly-row">朝向 <div class="segmented" role="group" aria-label="朝向">${directions.map(([id, name]) => `<label><input type="radio" value="${id}" name="ly-facing">${name}</label>`).join('')}</div></div>
 <div id="ly-size" class="ly-row"></div>
 <small>坐标随布局旋转，入口 Z 从 2 起，每次加 4。终点 X 为偶数，先增后减交替。</small>
 <div class="ly-row"><b>分区</b><select id="ly-zone" aria-label="当前分区"></select>${button('add', '插入', 'plus')}${button('remove', '移除')}</div>
 <div id="ly-details"></div>
 <div class="ly-row"><b>预留区</b>${button('reserve', '添加', 'plus')}</div>
 <div id="ly-areas"></div>
 <b>本曲映射</b><small>核对轨名和顺序。末区 * 接收所有未分配轨。</small>
 <div id="ly-tracks"></div>
 </section></div>
 <div class="ly-row ly-foot">${button('reset', '恢复内置', 'undo')}
 <span class="fill"></span><label><input type="checkbox" role="switch" id="ly-check">已核对本曲映射</label>
 <button class="white" data-op="apply">确认应用到工程</button></div>`;
}
export function editLayout(
  q: { tracks: { name: string }[]; buildSupport?: string } & CircuitProject,
  options: CircuitOptions,
  commit: (rule?: LayoutRule) => boolean,
) {
  const root = document.createElement('dialog');
  root.id = 'layout-editor';
  root.setAttribute('aria-labelledby', 'ly-title');
  root.innerHTML = form();
  document.body.append(root);
  root.onclose = () => root.remove();
  const get = (id: string) => root.querySelector<HTMLInputElement>('#ly-' + id);
  const op = (id: string) => root.querySelector<HTMLButtonElement>(`[data-op="${id}"]`);
  const zone = root.querySelector<HTMLSelectElement>('#ly-zone'),
    list = root.querySelector<HTMLSelectElement>('#ly-list');
  const name = get('name'),
    check = get('check'),
    status = get('status');
  let draft = q.buildRule ? readLayoutRule(q.buildRule) : exampleLayout(),
    index = 0;
  let library: ReturnType<typeof layoutLibrary> = { entries: [], revision: '' };
  let loadedRevision = '';
  let loaded = '',
    pending = '';
  const part = () => draft.zones[index];
  function clear() {
    pending = '';
    status.textContent = '';
    check.checked = false;
  }
  function render() {
    clear();
    for (const input of root.querySelectorAll<HTMLInputElement>('[name=ly-facing]'))
      input.checked = input.value === draft.facing;
    get('size').innerHTML =
      field('宽', 'width', draft.width, 3) + field('深', 'depth', draft.depth, 4);
    zone.innerHTML = optionTags(
      draft.zones.map((z, i) => [String(i), i + 1 + ' 区' + (z.tracks === '*' ? ' · 余轨' : '')]),
      String(index),
    );
    const { tracks, segments, z, routing } = part();
    op('remove').disabled = tracks === '*';
    op('add').disabled = draft.zones.length >= 256;
    get('details').innerHTML = `<div class="ly-row">${field('入口 Z', 'z', z, 2, 4)}
    <label>分线<select id="ly-route">${optionTags(routes, routing)}</select></label></div>
    <div class="ly-row">${tracks === '*' ? '* · 自动接收余轨' : `<label>轨号<input id="ly-ids" value="${tracks.map((r) => r + 1).join(',')}" placeholder="1,3"></label> 从 1 起，逗号分隔`}</div>
    ${segments
      .map(
        (
          s,
          j,
        ) => `<div class="ly-row"><span>${j + 1} 段</span>${field('终点 X', 'to:' + j, s.to, 2, 2)}
    ${
      j === segments.length - 1
        ? ''
        : `<label>折返间距<select data-gap="${j}">${optionTags(
            [
              ['4', '4'],
              ['8', '8'],
            ],
            String(s.gap ?? 4),
          )}</select></label>`
    }</div>`,
      )
      .join('')}
    <div class="ly-row">${button('extend', '加一段', 'plus')}${button('shorten', '删末段', 'minus')}</div>`;
    op('extend').disabled = segments.length >= 256;
    op('shorten').disabled = segments.length <= 1;
    op('reserve').disabled = draft.reserved.length >= 64;
    get('areas').innerHTML = draft.reserved
      .map(
        (a, i) =>
          `<div class="ly-row"><b>${i + 1}</b>${(['x', 'z', 'width', 'depth'] as const).map((k, j) => field(['X', 'Z', '宽', '深'][j], k + ':' + i, a[k], j >= 2 ? 1 : 0)).join('')}${button('drop:' + i, '移除')}</div>`,
      )
      .join('');
    preview();
  }
  function preview() {
    op('apply').disabled = true;
    get('map').replaceChildren();
    get('count').textContent = '待校验';
    const assignments = new Map<number, number>();
    draft.zones.forEach(({ tracks }, i) => {
      if (tracks !== '*') for (const r of tracks) assignments.set(r, i + 1);
    });
    get('tracks').innerHTML = q.tracks
      .map(
        (tr, r) =>
          `<div>${r + 1} · ${esc(tr.name)} 分配到 ${assignments.get(r) ?? draft.zones.length} 区${assignments.has(r) ? '' : ' *'}</div>`,
      )
      .join('');
    const issues = get('issues');
    issues.classList.add('ly-error');
    try {
      const rule = readLayoutRule(draft);
      const plan = buildCircuit(q, { rule, spatial: null, support: q.buildSupport });
      get('map').innerHTML = layoutPreview(rule, plan, index);
      get('count').textContent =
        `全曲 · ${plan.lanes.length} 条线 · ${plan.blocks.length} 块 · 延迟 ${plan.latency} 刻${plan.blocks.length > 24000 ? ' · 抽样显示' : ''}`;
      const missing = [...assignments.keys()].filter((r) => r >= q.tracks.length);
      const bad = !!missing.length || plan.issues.some((i) => i.level === 'error');
      issues.classList.toggle('ly-error', bad);
      issues.textContent =
        [
          missing.length
            ? '本曲缺少轨号 ' + missing.map((r) => r + 1).join(', ') + '，请改配或移除分区。'
            : '',
          ...new Set(
            plan.issues
              .slice(0, 100)
              .map((i) =>
                [i.message, Number.isFinite(i.t) ? i.t + ' 刻' : '']
                  .filter(Boolean)
                  .join(' · '),
              ),
          ),
        ]
          .filter(Boolean)
          .join('\n') || '空间与时序检查通过';
      op('apply').disabled = bad || !check.checked;
      return bad ? null : rule;
    } catch (e) {
      issues.textContent = e.message;
      return null;
    }
  }
  function reset(rule: LayoutRule, source = '') {
    draft = readLayoutRule(rule);
    index = 0;
    loadedRevision = library.revision;
    loaded = source;
    name.value = source;
    render();
  }
  function libraryView(result: typeof library, selected: string) {
    library = result;
    list.innerHTML =
      '<option value="">选择本机布局</option>' +
      optionTags(
        result.entries.filter(e => e.rule).map((e) => [e.name, e.name]),
        selected,
      );
  }
  async function request(req: Request, selected = '') {
    const result = await window.desktop.layoutLibrary(req);
    libraryView(result, selected);
  }
  root.oninput = (e) => {
    const el = e.target as HTMLInputElement;
    if (el === check) {
      preview();
      return;
    }
    pending = '';
    status.textContent = '';
    if (el === name || el.id === 'ly-list' || el === get('file')) return;
    clear();
    if (el.id === 'ly-zone') {
      index = +el.value;
      render();
      return;
    }
    const [key, n] = el.dataset.field?.split(':') ?? [];
    if (el.name === 'ly-facing') draft.facing = el.value as LayoutRule['facing'];
    else if (el.id === 'ly-route') part().routing = el.value as ReturnType<typeof part>['routing'];
    else if (el.id === 'ly-ids')
      part().tracks = el.value
        .split(/[,，]/)
        .map((v) => (/^\d+$/.test(v.trim()) ? Number(v) - 1 : -1));
    else if (el.dataset.gap) part().segments[+el.dataset.gap].gap = +el.value as 4 | 8;
    else if (key) {
      const v = el.valueAsNumber;
      if (key === 'to') part().segments[+n].to = v;
      else if (n !== undefined) draft.reserved[+n][key] = v;
      else if (key === 'z') part().z = v;
      else draft[key] = v;
    }
    preview();
  };

  const map = get('map');
  map.onpointerdown = (e) => {
    const target = (e.target as Element).closest<SVGGraphicsElement>('[data-end],[data-area]');
    if (!target || e.button !== 0 || !e.isPrimary) return;
    const inverse = target.closest<SVGGElement>('[data-local]').getScreenCTM().inverse();
    const point = (ev: PointerEvent) =>
      new DOMPoint(ev.clientX, ev.clientY).matrixTransform(inverse);
    const start = point(e);
    map.setPointerCapture(e.pointerId);
    let dx = 0,
      dz = 0;
    const area = draft.reserved[Number(target.dataset.area)],
      end = Number(target.dataset.end);
    const segment = part().segments[end];
    map.onpointermove = (ev) => {
      const p = point(ev);
      if (area) {
        dx = Math.max(
          -area.x,
          Math.min(draft.width - area.x - area.width, Math.round(p.x - start.x)),
        );
        dz = Math.max(
          -area.z,
          Math.min(draft.depth - area.z - area.depth, Math.round(p.y - start.y)),
        );
      } else {
        const candidate = segment.to + 2 * Math.round((p.x - start.x) / 2);
        const copy = structuredClone(draft);
        copy.zones[index].segments[end].to = candidate;
        try {
          readLayoutRule(copy);
          dx = candidate - segment.to;
        } catch {
          return;
        }
      }
      target.setAttribute('transform', `translate(${dx} ${dz})`);
    };
    map.onpointerup = () => {
      if (area) {
        area.x += dx;
        area.z += dz;
      } else segment.to += dx;
      if (dx || dz) render();
    };
    map.onlostpointercapture = () => {
      map.onpointermove = map.onpointerup = null;
      target.removeAttribute('transform');
    };
  };
  function confirmAction(action: string, message: string) {
    if (pending === action) {
      pending = '';
      return true;
    }
    pending = action;
    status.textContent = message + '，再次点击确认';
    return false;
  }
  const file = get('file');
  file.onchange = async () => {
    const item = file.files[0];
    file.value = '';
    if (!item) return;
    try {
      if (item.size > 8 * 1024 * 1024) throw Error('文件不得超过 8 MiB');
      reset(readLayoutRule(JSON.parse((await item.text()).replace(/^\uFEFF/, ''))));
      status.textContent = '已导入草稿，命名并保存可加入本机库';
    } catch (e) {
      status.textContent = e.message;
    }
  };
  async function handle(action: string) {
    if (action !== pending) pending = '';
    const source = list.value,
      target = name.value.normalize('NFKC').trim(),
      revision = library.revision;
    const { segments } = part();
    if (action.startsWith('drop:')) draft.reserved.splice(+action.slice(5), 1);
    else
      switch (action) {
        case 'cancel':
          root.close();
          return;
        case 'apply': {
          const rule = preview();
          if (rule && check.checked && commit(rule)) root.close();
          else status.textContent = '未能应用，请核对映射、建造提示或结束试改';
          return;
        }
        case 'reset': {
          const plan = buildCircuit(q, { ...options, rule: null });
          const error = plan.issues.find((i) => i.level === 'error');
          if (
            !confirmAction(
              action,
              '将移除工程自定义布局，恢复内置布线' + (error ? '（' + error.message + '）' : ''),
            )
          )
            return;
          if (commit()) root.close();
          else status.textContent = '未能恢复，请先结束试改';
          return;
        }
        case 'new':
          reset(exampleLayout());
          return;
        case 'refresh':
          await request({ action: 'list' }, source);
          status.textContent = '已刷新';
          return;
        case 'load': {
          const item = library.entries.find((e) => e.name === source);
          if (!item) throw Error('请先选择本机布局');
          reset(item.rule, source);
          return;
        }
        case 'save':
        case 'copy': {
          const rule = readLayoutRule(draft);
          if (action === 'save' && loaded && target === loaded) {
            if (!confirmAction(action, '将更新本机布局「' + loaded + '」')) return;
            await request(
              { action: 'replace', name: loaded, revision: loadedRevision, rule },
              loaded,
            );
          } else await request({ action: 'save', name: target, rule }, target);
          loadedRevision = library.revision;
          loaded = target;
          status.textContent = '已保存到本机';
          return;
        }
        case 'delete':
        case 'rename': {
          if (!source) throw Error('请先选择本机布局');
          if (action === 'delete' && !confirmAction(action, '将删除本机布局「' + source + '」'))
            return;
          const next = action === 'rename' ? target : '';
          await request({ action, name: source, target, revision }, next);
          if (loadedRevision === revision) loadedRevision = library.revision;
          if (source === loaded) {
            loaded = next;
            if (next) name.value = next;
          }
          status.textContent = next ? '已重命名' : '已删除，工程快照不变';
          return;
        }
        case 'import':
          file.click();
          return;
        case 'export': {
          const rule = readLayoutRule(draft);
          status.textContent = (await output(
            'rsnote-layout.json',
            new TextEncoder().encode(JSON.stringify(rule, null, 2) + '\n'),
          ))
            ? '已导出'
            : '已取消';
          return;
        }
        case 'add': {
          const z = part().z;
          const taken = new Set(draft.zones.flatMap((z) => (z.tracks === '*' ? [] : z.tracks)));
          const r = q.tracks.findIndex((_, r) => !taken.has(r));
          if (r < 0) throw Error('本曲没有未分配的音轨');
          for (const zone of draft.zones.slice(index)) zone.z += 4;
          draft.depth += 4;
          draft.zones.splice(index, 0, {
            z,
            routing: 'track',
            tracks: [r],
            segments: [{ to: Math.floor((draft.width - 1) / 2) * 2 }],
          });
          break;
        }
        case 'remove':
          draft.zones.splice(index, 1);
          break;
        case 'extend':
          segments.push({ to: segments.length % 2 ? 4 : Math.floor((draft.width - 3) / 2) * 2 });
          break;
        case 'shorten':
          segments.pop();
          delete segments.at(-1).gap;
          break;
        case 'reserve':
          draft.reserved.push({ x: Math.max(0, draft.width - 3), z: 0, width: 3, depth: 2 });
          break;
        default:
          return;
      }
    render();
    (op(action)?.disabled === false ? op(action) : zone).focus();
  }
  let busy = false;
  root.onclick = async (e) => {
    const action = (e.target as Element).closest<HTMLButtonElement>('[data-op]')?.dataset.op;
    if (!action || busy) return;
    busy = true;
    try {
      await handle(action);
    } catch (e) {
      status.textContent = e.message;
    } finally {
      busy = false;
    }
  };
  op('reset').disabled = !q.buildRule;
  render();
  root.showModal();
  request({ action: 'list' }).catch((e) => (status.textContent = e.message));
}
