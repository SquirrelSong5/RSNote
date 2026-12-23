import { buildCircuit, type CircuitOptions, type CircuitProject, type CircuitPosition as Point } from '../domain/circuit.ts';
import {
  composeSpatialLayout, emptySpatialLayout, exampleSpatialLayout, spatialKinds, spatialPorts,
  type SpatialDirection, type SpatialLayout, type SpatialModule, type SpatialPiece,
} from '../domain/spatial-layout.ts';
import { readSpatialStructure } from '../domain/spatial-structure.ts';
import type { layoutLibrary, Request } from '../native/layout-library.ts';
import { esc, ic } from './dom.js';
import { optionTags } from './choices.js';
import { viewer } from './engineering-view.ts';
import type { LayoutRule } from '../domain/layout-rule.ts';

const sideNames = { east: '东', south: '南', west: '西', north: '北' };
const op = (action: string, label: string, icon?: string) =>
  `<button type="button" data-spatial="${action}">${icon ? ic(icon) : ''}${label}</button>`;
const kinds = Object.entries(spatialKinds).filter(([key]) => key !== 'custom');
const uid = () => crypto.randomUUID();
const rotation = { east: 0, south: 1, west: 2, north: 3 };
const pointKey = ({ x, y, z }: Point) => [x, y, z].join(',');
const portSteps = { east: [1, 0], south: [0, 1], west: [-1, 0], north: [0, -1] };
type Project = Omit<CircuitProject, 'tracks'> & {
  tracks: (CircuitProject['tracks'][number] & { name: string })[];
  buildSupport?: string;
};
type Snapshot = { spatial?: SpatialLayout; rule?: LayoutRule };
const savedKey = 'saved:';
type Tool = 'select' | 'place' | 'move' | 'connect';

function nameOf(m: SpatialModule, index: number) {
  return (index + 1) + ' · ' + (m.piece?.name ?? spatialKinds[m.kind]);
}
async function structureBytes(file: File) {
  if (file.size > 2 * 1024 * 1024) throw Error('结构文件超过 2 MiB。');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] !== 31 || bytes[1] !== 139) return bytes;
  const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const out = new Uint8Array(2 * 1024 * 1024);
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return out.subarray(0, length);
      if (length + value.length > out.length) throw Error('解压后的结构超过 2 MiB。');
      out.set(value, length);
      length += value.length;
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}

export function editSpatialLayout(q: Project, opts: CircuitOptions, commit: (snapshot: Snapshot) => boolean) {
  const root = document.createElement('dialog');
  root.id = 'spatial-editor';
  root.setAttribute('aria-labelledby', 'spatial-title');
  root.innerHTML = `
    <header class="spatial-row"><h2 id="spatial-title">布局库</h2><span class="fill"></span>
      ${op('close', '关闭', 'close')}</header>
    <section class="spatial-row spatial-library" aria-label="布局模板">
      <select aria-label="布局" id="spatial-library"></select>${op('blank', '空白自建', 'plus')}
      <input aria-label="布局名称" id="spatial-name" placeholder="布局名称" maxlength="60">
      ${op('save', '保存到本机', 'save')}
    </section>
    <div class="spatial-work">
      <section class="spatial-viewport">
        <div class="spatial-stage">
          <canvas tabindex="0" aria-label="三维布局。方向键移动模块，Page Up 和 Page Down 调整高度"></canvas>
          <canvas aria-hidden="true"></canvas>
          <div class="spatial-row spatial-camera">${op('fit', '全景')}${op('overhead', '俯视')}
            <label>摆放层 <input type="number" id="spatial-level" min="-62" max="318" value="2"></label>
          </div>
          <div class="spatial-tool" aria-live="polite"></div>
        </div>
        <div class="spatial-row spatial-palette">
          <select id="spatial-kind" aria-label="要放置的模块"></select>
          ${op('place', '放置', 'plus')}${op('import', '导入结构', 'import')}
          <input type="file" hidden id="spatial-file" accept=".nbt">
        </div>
      </section>
      <aside class="spatial-panel" aria-label="模块属性">
        <label>场景模块 <select id="spatial-selected"></select></label>
        <div class="spatial-properties"></div>
        <div class="spatial-diagnostics" aria-live="polite"></div>
      </aside>
    </div>
    <footer class="spatial-row"><span role="status" id="spatial-status"></span><span class="fill"></span>
      ${op('reset', '恢复内置')}${op('check', '检查乐谱')}${op('apply', '应用到工程', 'save')}
    </footer>`;
  document.body.append(root);
  root.showModal();
  const get = <T extends HTMLElement>(id: string) => root.querySelector<T>('#spatial-' + id);
  const button = (action: string) => root.querySelector<HTMLButtonElement>(`[data-spatial="${action}"]`);
  const list = get<HTMLSelectElement>('library'), kind = get<HTMLSelectElement>('kind');
  const level = get<HTMLInputElement>('level'), name = get<HTMLInputElement>('name');
  const select = get<HTMLSelectElement>('selected'), status = get<HTMLElement>('status');
  const file = get<HTMLInputElement>('file');
  const props = root.querySelector<HTMLElement>('.spatial-properties');
  const diagnostics = root.querySelector<HTMLElement>('.spatial-diagnostics');
  const guide = root.querySelector<HTMLElement>('.spatial-tool');
  const [canvas, overlay] = root.querySelectorAll('canvas');
  let draft = emptySpatialLayout();
  // 自动布局和旧式平面布局只能看、能选用，不能在这里改。
  let fixed = false, rule: LayoutRule;
  let library: ReturnType<typeof layoutLibrary> = { revision: '', entries: [] };
  let choice = '', savedName = '', selected = '', tool: Tool = 'select', importPiece: SpatialPiece;
  let armedPort: ReturnType<typeof spatialPorts>['outputs'][number];
  let checking = false, busy = false;
  let pickedByCell = new Map<string, string>();
  const scene = viewer(canvas, overlay, (b, p) => useScene(b && pickedByCell.get(pointKey(b)), p), () => {}, true);
  const current = () => draft.modules.find(m => m.id === selected);
  const label = (m: SpatialModule) => nameOf(m, draft.modules.indexOf(m));
  const support = opts.support ?? q.buildSupport ?? 'stone';
  const pieces = new Map<string, SpatialPiece>();
  root.onclose = () => { scene.close(); root.remove(); };

  const toolLabels: Record<Tool, string> = {
    select: '点击选择模块 · 拖动旋转 · Shift 拖动平移 · 滚轮缩放',
    place: '在网格上点击摆放模块 · Esc 取消摆放',
    move: '点击网格移动所选模块 · Esc 取消移动',
    connect: '点击目标模块接入 · Esc 取消连接',
  };
  function setTool(next: Tool) {
    tool = next;
    guide.textContent = toolLabels[next];
    button('place').setAttribute('aria-pressed', String(next === 'place'));
  }
  function renderFixed() {
    const plan = buildCircuit(q, { ...opts, spatial: null, ...(rule ? { rule } : {}) });
    const failure = plan.issues.find(i => i.level === 'error');
    pickedByCell.clear();
    scene.set(plan.blocks, new Map());
    if (plan.blocks.length) scene.fit();
    scene.mark(undefined);
    status.textContent = failure?.message ?? '';
    button('apply').disabled = !rule || !!failure;
    button('reset').disabled = !q.buildSpatial && !q.buildRule;
  }
  function render(fit = false) {
    root.classList.toggle('spatial-fixed', fixed);
    if (fixed) return renderFixed();
    const active = current();
    const preview = composeSpatialLayout(draft, support, q.gameVersion);
    pickedByCell = new Map(preview.blocks.map((b, i) => [pointKey(b), preview.owners[i]]));
    scene.grid(Number(level.value) || 0);
    scene.set(preview.blocks, new Map());
    if (fit && preview.blocks.length) scene.fit();
    scene.mark(active);
    select.innerHTML = optionTags([['', '选择场景中的模块'], ...draft.modules.map(m => [m.id, label(m)])], selected);
    const blocked = preview.issues.filter(i => i.level === 'error');
    button('apply').disabled = !!blocked.length || !preview.arrivals.length;
    button('check').disabled = !!blocked.length || !preview.arrivals.length;
    button('reset').disabled = !q.buildSpatial && !q.buildRule;
    const first = preview.arrivals.reduce((min, a) => Math.min(min, a.tick), Infinity);
    const arrival = preview.arrivals.find(a => a.module === active || a.module.id === selected);
    const rows = new Set(preview.blocks.map(b => b.y));
    diagnostics.innerHTML = `<strong>${preview.blocks.length} 块 · ${rows.size} 层 · ${preview.arrivals.length} 个音符端</strong>` +
      preview.issues.slice(0, 6).map(i => `<div class="${i.level === 'error' ? 'spatial-error' : ''}">${esc(i.message)}</div>`).join('');
    if (!active) {
      props.innerHTML = '<p>选择模块以移动、旋转、连接或设定声部。</p>';
      return;
    }
    const outputs = spatialPorts(active).outputs;
    const incoming = draft.links.find(l => l.to === active.id);
    const source = incoming && draft.modules.find(m => m.id === incoming.from);
    props.innerHTML = `
      <h3>${esc(label(active))}</h3>
      <div class="spatial-row">${op('move', '移动', 'arrow')}${op('rotate', '旋转', 'redo')}
        ${op('copy', '复制', 'copy')}${op('remove', '移除')}</div>
      <div class="spatial-row">${op('lower', '降一层', 'down')}${op('higher', '升一层', 'up')}
        <span>模块高度 · Y = ${active.y}</span></div>
      ${active.delay === undefined && !active.piece ? '' :
        `<label>延迟（红石刻） <input id="spatial-delay" type="number" min="1" max="${active.piece ? 128 : 4}" value="${active.piece?.delay ?? active.delay}"></label>`}
      ${active.kind === 'note' ? `<label>绑定声部<select id="spatial-track">${optionTags(
        [['', '同刻任意轨'], ...q.tracks.map((track, i) => [String(i), track.name])],
        active.track === undefined ? '' : String(active.track),
      )}</select></label><div>${arrival ? '相对首音第 ' + (arrival.tick - first) + ' 刻' : '等待连接输入'}</div>` : ''}
      ${active.piece ? `<label>输出方向<select id="spatial-piece-direction">${optionTags(
        Object.entries(sideNames).filter(([side]) => {
          const { x, y, z } = active.piece.output;
          const [dx, dz] = portSteps[side];
          return !active.piece.blocks.some(b => b.x === x + dx && b.y === y && b.z === z + dz);
        }), active.piece.direction,
      )}</select></label>` : ''}
      ${active.kind !== 'start' ? `<div class="spatial-row">输入 ${source ? esc(label(source)) + op('disconnect', '断开') : '未连接'}</div>` : ''}
      ${outputs.length ? `<label>输出<select id="spatial-port">${optionTags(outputs.map(p => {
        const link = draft.links.find(l => l.from === active.id && l.port === p.name);
        return [p.name, sideNames[p.facing] + ' · ' + (link ? '已连接' : '可接入')];
      }), active.piece?.direction ?? outputs[0]?.name ?? '')}</select></label>
      <div class="spatial-row">${op('append', '从输出放置', 'plus')}${op('connect', '连接现有模块')}</div>
      <select id="spatial-target" aria-label="连接目标">${optionTags(
        [['', '在画面选择目标'], ...draft.modules.filter(m => m.id !== active.id && m.kind !== 'start').map(m => [m.id, label(m)])], '',
      )}</select>` : ''}`;
  }
  function update(fit = false) {
    checking = false;
    status.textContent = '';
    render(fit);
  }
  function position(p: Point, m: SpatialModule) {
    if ([p.x, p.y, p.z].some(n => !Number.isSafeInteger(n) || Math.abs(n) > 512) || p.y < -62 || p.y > 318) {
      status.textContent = '工作层或位置超出可施工空间。';
      return false;
    }
    Object.assign(m, p);
    return true;
  }
  function make(p: Point, facing = 0) {
    const piece = pieces.get(kind.value);
    const type = piece ? 'custom' : kind.value as SpatialModule['kind'];
    const m: SpatialModule = { id: uid(), kind: type, x: 0, y: 2, z: 0, rotation: facing,
      ...(piece ? { piece: structuredClone(piece) } : type === 'start' ? {} : { delay: 1 }) };
    if (!room(m)) return;
    if (!position(p, m)) return;
    draft.modules.push(m);
    selected = m.id;
    return m;
  }
  function room(m: SpatialModule) {
    const blocks = draft.modules.reduce((count, part) => count + (part.piece?.blocks.length ?? 8), 0);
    if (draft.modules.length < 2048 && blocks + (m.piece?.blocks.length ?? 8) <= 40000) return true;
    status.textContent = '布局已达到模块或方块数量上限。';
    return false;
  }
  function connect(target: string) {
    const source = current(), m = draft.modules.find(m => m.id === target);
    const input = m && spatialPorts(m).input;
    if (!source || !input || !armedPort || target === source.id ||
        pointKey(armedPort.target) !== pointKey(input.position) ||
        pointKey(armedPort.position) !== pointKey(input.from)) {
      status.textContent = '请让目标的输入贴在输出旁边，并朝向输出。';
      return;
    }
    if (draft.links.some(l => l.to === target || (l.from === selected && l.port === armedPort.name))) {
      status.textContent = '端口已连接。请先断开原有连接。';
      return;
    }
    draft.links.push({ from: selected, port: armedPort.name, to: target });
    setTool('select');
    update();
  }
  function useScene(hit?: string, p?: Point) {
    if (fixed) return;
    const active = current();
    if (tool === 'connect') { if (hit) connect(hit); return; }
    if (tool === 'place' && p && make(p)) {
      setTool('select'); update(); return;
    }
    if (tool === 'move' && p && active && position(p, active)) {
      setTool('select'); update(); return;
    }
    if (tool === 'select') {
      selected = hit ?? '';
      render();
    }
  }
  function step(dx: number, dy: number, dz: number) {
    const m = current();
    if (!m || !position({ x: m.x + dx, y: m.y + dy, z: m.z + dz }, m)) return;
    if (dy) level.value = String(m.y);
    update();
  }
  function findPort() {
    const value = get<HTMLSelectElement>('port')?.value as SpatialDirection;
    return current() && spatialPorts(current()).outputs.find(p => p.name === value);
  }
  function refreshLibrary() {
    const local = library.entries.filter(entry => entry.spatial);
    list.innerHTML = optionTags([['', '这首歌现在的样子'], ['example', '跨层模板'],
      ...(choice === 'blank' ? [['blank', '空白自建']] : []),
      ...library.entries.map(entry => [savedKey + entry.name, entry.name])], choice);
    pieces.clear();
    if (importPiece) pieces.set('imported', importPiece);
    for (const entry of local) for (const m of entry.spatial.modules) {
      if (m.piece) pieces.set(entry.name + '/' + m.id, m.piece);
    }
    kind.innerHTML = optionTags([...kinds, ...Array.from(pieces, ([id, p]) => [id, p.name])], kind.value || 'start');
  }
  async function request(req: Request) {
    const api = window.desktop?.layoutLibrary;
    if (!api) throw Error('本机布局库需要桌面程序。');
    library = await api(req);
    refreshLibrary();
  }
  function show(flat?: LayoutRule) {
    fixed = true;
    rule = flat;
    selected = '';
    refreshLibrary();
    setTool('select');
    guide.textContent = '拖动旋转 · Shift 拖动平移 · 滚轮缩放';
    render();
  }
  function choose(value: string) {
    choice = value;
    const entry = library.entries.find(e => savedKey + e.name === value);
    if (value === 'blank') load(emptySpatialLayout());
    else if (value === 'example') load(exampleSpatialLayout());
    else if (entry?.spatial) load(entry.spatial, entry.name);
    else if (entry) show(entry.rule);
    else if (q.buildSpatial) load(q.buildSpatial);
    else show();
  }
  function load(layout: SpatialLayout, entryName = '') {
    fixed = false;
    rule = undefined;
    draft = structuredClone(layout);
    savedName = entryName;
    name.value = entryName;
    selected = '';
    level.value = '2';
    refreshLibrary();
    setTool('select');
    update(true);
    if (!draft.modules.length) scene.focus({ x: 0, y: 2, z: 0 });
  }
  function checkScore() {
    if (checking) return;
    checking = true;
    const score = buildCircuit(q, { ...opts, spatial: draft });
    const failure = score.issues.find(i => i.level === 'error');
    status.textContent = failure ? (failure.r === undefined ? '' :
      (q.tracks[failure.r]?.name ?? '第 ' + (failure.r + 1) + ' 轨') + (failure.t === undefined ? ' · ' : ' · 第 ' + failure.t + ' 刻 · ')) +
      failure.message : '已匹配 ' + score.hits + ' 次触发 · 启动 ' + score.latency + ' 刻';
  }
  root.onchange = async event => {
    const target = event.target as HTMLInputElement | HTMLSelectElement;
    const active = current();
    if (target === list) choose(list.value);
    if (target === select) {
      selected = target.value;
      render();
    }
    if (target === level && level.validity.valid) scene.grid(Number(level.value));
    if (target === get('delay') && active && target.validity.valid && target.value) {
      if (active.piece) active.piece.delay = Number(target.value);
      else active.delay = Number(target.value);
      update();
      get('delay')?.focus();
    }
    if (target === get('track') && active) {
      active.track = target.value === '' ? undefined : Number(target.value);
      update();
      get('track')?.focus();
    }
    if (target === get('piece-direction') && active?.piece) {
      active.piece.direction = target.value as SpatialDirection;
      update();
      get('piece-direction')?.focus();
    }
    if (target === file) {
      const chosen = file.files?.[0];
      file.value = '';
      if (!chosen) return;
      try {
        importPiece = readSpatialStructure(await structureBytes(chosen), chosen.name.replace(/\.nbt$/i, '').slice(0, 60));
        refreshLibrary();
        kind.value = 'imported';
        setTool('place');
        status.textContent = '结构已载入。请放置模块并核对端口和延迟。';
      } catch (error) { status.textContent = error.message; }
    }
  };
  root.onkeydown = event => {
    if (event.key === 'Escape' && tool !== 'select') {
      event.preventDefault();
      setTool('select');
      return;
    }
    if (event.target !== canvas || fixed) return;
    const delta = ({ ArrowLeft: [-1, 0, 0], ArrowRight: [1, 0, 0], ArrowUp: [0, 0, -1],
      ArrowDown: [0, 0, 1], PageUp: [0, 1, 0], PageDown: [0, -1, 0] } as Record<string, [number, number, number]>)[event.key];
    if (delta) { event.preventDefault(); step(...delta); }
    if (event.key === 'Enter' && tool === 'place') {
      event.preventDefault();
      useScene(undefined, { x: 0, y: Number(level.value), z: 0 });
    }
  };
  root.onclick = async event => {
    const trigger = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-spatial]');
    if (!trigger || busy) return;
    const action = trigger.dataset.spatial, active = current();
    switch (action) {
      case 'close': root.close(); break;
      case 'blank': choose('blank'); break;
      case 'fit': scene.fit(); break;
      case 'overhead': scene.overhead(); break;
      case 'place': setTool(tool === 'place' ? 'select' : 'place'); if (tool === 'place') canvas.focus(); break;
      case 'move': setTool('move'); canvas.focus(); break;
      case 'import': file.click(); break;
      case 'higher': step(0, 1, 0); button('higher')?.focus(); break;
      case 'lower': step(0, -1, 0); button('lower')?.focus(); break;
      case 'rotate': active.rotation = (active.rotation + 1) % 4; update(); button('rotate')?.focus(); break;
      case 'copy':
        if (!room(active)) break;
        {
          const copy = structuredClone(active);
          copy.id = uid();
          if (!position({ x: copy.x, y: copy.y + 4, z: copy.z }, copy)) break;
          draft.modules.push(copy);
          selected = copy.id;
          level.value = String(copy.y);
          update(true);
          button('copy')?.focus();
        }
        break;
      case 'remove':
        draft.modules = draft.modules.filter(m => m !== active);
        draft.links = draft.links.filter(l => l.from !== selected && l.to !== selected);
        selected = '';
        setTool('select'); update(); select.focus();
        break;
      case 'disconnect': draft.links = draft.links.filter(l => l.to !== selected); update(); select.focus(); break;
      case 'append':
        armedPort = findPort();
        if (!armedPort) break;
        if (draft.links.some(l => l.from === selected && l.port === armedPort.name)) {
          status.textContent = '该输出已经连接。请选择空闲输出。';
          break;
        }
        if (kind.value === 'start') kind.value = 'delay';
        {
          const from = selected;
          const m = make(armedPort.target, rotation[armedPort.facing]);
          if (!m) break;
          if (m.piece) {
            const input = spatialPorts(m).input.position;
            if (!position({ x: 2 * m.x - input.x, y: 2 * m.y - input.y, z: 2 * m.z - input.z }, m)) {
              draft.modules.pop();
              selected = from;
              break;
            }
          }
          draft.links.push({ from, port: armedPort.name, to: m.id });
          level.value = String(m.y);
          setTool('select'); update(true); select.focus();
        }
        break;
      case 'connect':
        armedPort = findPort();
        if (!armedPort) break;
        if (get<HTMLSelectElement>('target')?.value) connect(get<HTMLSelectElement>('target').value);
        else { setTool('connect'); canvas.focus(); }
        break;
      case 'save':
        busy = true;
        try {
          const entered = name.value.trim();
          if (savedName && entered === savedName) await request({ action: 'replace', name: entered, spatial: draft, revision: library.revision });
          else await request({ action: 'save', name: entered, spatial: draft });
          savedName = library.entries.find(e => e.name.toLowerCase() === entered.normalize('NFKC').toLowerCase())?.name ?? entered;
          name.value = savedName;
          choice = savedKey + savedName;
          refreshLibrary();
          status.textContent = '已保存到本机。';
        } catch (error) { status.textContent = error.message; }
        finally { busy = false; }
        break;
      case 'check': checkScore(); break;
      case 'apply': if (commit(fixed ? { rule: structuredClone(rule) } : { spatial: structuredClone(draft) })) root.close(); break;
      case 'reset': if (commit({})) root.close(); break;
    }
  };
  choose('');
  request({ action: 'list' }).catch(error => { status.textContent = error.message; });
}
