import { voices } from '../domain/catalog.js';
import { recordingRequest, selectRecording } from '../domain/recording-layers.ts';
import { hits, vis } from '../domain/score.js';
import type { Sample } from '../domain/samples.ts';
import { hush, listenNote, pause, playing } from './audio.js';
import { $, esc, ic, modal, tip } from './dom.js';
import { bindDisclosures, disclosure } from './disclosure.ts';
import { update } from './history.js';
import { voiceName } from './instruments.js';
import { targets } from './selection.js';
import { state } from './session.js';

type Note = Parameters<typeof recordingRequest>[0] & { id: string; t: number };
type Target = { n: Note; j: number };
const percent = (value: number) => Math.round(value * 100) + '%';
const articulations = new Map([
  ['natural', '自然奏法'], ['legacy', '旧模式'],
  ['pizz', '拨弦'], ['pizzicato', '拨弦'], ['staccato', '断奏'],
  ['sustain', '持续音'], ['legato', '连奏'], ['tremolo', '震音'],
]);

export function articulationLabel(value: string) {
  return articulations.get(value.toLowerCase()) ?? value;
}

export function recordingDiagnostic(message: string) {
  return message.replace(/( · MIDI \d+ · )([^·]+?)( · 力度)/u,
    (_, before, technique, after) => before + articulationLabel(technique) + after)
    .replace(/(\d) ms\b/g, '$1 毫秒');
}

export function recordingTiming(request?: number, actual?: number) {
  return [
    request === undefined ? '谱面自然尾音' : `谱面 ${request} 毫秒`,
    actual === undefined ? '录音时长未知' : `录音 ${Math.round(actual)} 毫秒`,
  ].join(' · ');
}

export function sampleLabel(sample: Partial<Sample>) {
  const layer = sample.layer;
  const [min, max] = layer?.durationMs ?? [];
  const timing = min === undefined ? '适用自然尾音'
    : `适用谱面 ${min === max ? min : min + ' 至 ' + max} 毫秒`;
  return [sample.file, layer ? '力度层 ' + layer.velocity.map(percent).join('–') : '',
    layer ? timing : '', layer?.source ?? sample.source,
  ].filter(Boolean).join(' · ');
}

export function noteRecording(n: Note) {
  return selectRecording<Sample>(state.p.samples, n.i, recordingRequest(n));
}

export function usesRecording(n: Note) {
  return n.tail?.kind === 'recording' || noteRecording(n).kind !== 'legacy';
}

export function recordingHits(n: Note, match: ReturnType<typeof noteRecording>, span?: number) {
  if (match.kind === 'legacy') return hits(n, span);
  return match.kind === 'recording' ? [{ offset: 0, level: 1 }] : [];
}

function matchLabel(n: Note, match: ReturnType<typeof noteRecording>, next: number) {
  if (n.a === 0) return '静音';
  if (match.kind === 'missing') {
    const reason = /^缺实录层（([^）]+)）/.exec(match.diagnostic)?.[1];
    return reason ? `缺样（${reason}）` : '缺样';
  }
  const sample = match.sample;
  if (match.kind === 'legacy') return sample
    ? (match.shift ? '近似 · 移调 ' + match.shift + ' 半音' : '旧模式 · 工程录音')
    : '旧模式 · 原版采样或合成试听';
  if (!sample) return '缺样';
  const duration = sample.recordedDurationMs;
  const overlap = duration > (next - n.t) * 100
    ? ' · 音尾越过同轨下一起音 ' + Math.round(duration - (next - n.t) * 100) + ' 毫秒' : '';
  return '原样 · ' + articulationLabel(sample.layer.articulation) + ' · ' +
    recordingTiming(recordingRequest(n).durationMs, duration) + overlap;
}

function nextOnsets(items: Target[]) {
  const tracks = new Map<number, number[]>();
  for (const { j } of items) {
    if (tracks.has(j)) continue;
    const times: number[] = [];
    for (const c of state.p.tracks[j].clips)
      for (const n of c.ns) if (n.a > 0 && vis(c, n)) times.push(n.t);
    tracks.set(j, times.sort((a, b) => a - b));
  }
  return items.map(({ n, j }) => {
    const times = tracks.get(j);
    let low = 0, high = times.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (times[mid] <= n.t) low = mid + 1;
      else high = mid;
    }
    return times[low] ?? Infinity;
  });
}

export function recordingDialog() {
  const items: Target[] = targets();
  if (!items.length || state.trial) return tip('请先选择要编辑的音符');
  if (playing) pause();
  hush();
  const voicesUsed = new Set(items.map(({ n }) => voices[n.i].id));
  const names = new Set<string>(['natural', 'legacy']);
  for (const sample of state.p.samples ?? [])
    if (sample.layer && voicesUsed.has(sample.id)) names.add(sample.layer.articulation);
  for (const { n } of items) if (n.articulation) names.add(n.articulation);
  const articulation = items.every(({ n }) => n.articulation === items[0].n.articulation)
    ? items[0].n.articulation ?? 'auto' : '';
  const velocity = items.every(({ n }) => n.a === items[0].n.a) ? items[0].n.a * 100 : '';
  const next = nextOnsets(items);
  let editVelocity = false;
  modal('奏法与力度 · ' + items.length + ' 个音符', `
    <div class="durationFields" id="recording-fields">
      <label>奏法<select id="recording-articulation">
        <option value="">保留各音符设置</option><option value="auto">自动</option>
        ${[...names].map(name => `<option value="layer:${esc(name)}" title="${esc(name)}">${esc(articulationLabel(name))}</option>`).join('')}
      </select></label>
      <label>力度<input id="recording-velocity" type="number" min="0" max="100" step="any"
        placeholder="保持原力度" value="${velocity}">%</label>
    </div>
    <p id="recording-status" role="status"></p>
    <div id="recording-results" class="planList"></div>`,
  () => {
    if (!level.validity.valid) return false;
    if (items.some(({ n }) => draft(n).articulation !== n.articulation || draft(n).a !== n.a))
      update('设置奏法与力度', () => {
        for (const { n } of items) {
          const changed = draft(n);
          if (changed.articulation === undefined) delete n.articulation;
          else n.articulation = changed.articulation;
          n.a = changed.a;
        }
      });
  }, '应用');
  const style = $('#recording-articulation') as HTMLSelectElement;
  const level = $('#recording-velocity') as HTMLInputElement;
  const results = $('#recording-results');
  style.value = articulation && items[0].n.articulation ? 'layer:' + articulation : articulation;
  function draft(n: Note) {
    return {
      ...n,
      articulation: style.value.startsWith('layer:') ? style.value.slice(6)
        : style.value === 'auto' ? undefined : n.articulation,
      a: editVelocity && level.value && level.validity.valid ? level.valueAsNumber / 100 : n.a,
    };
  }
  function draw() {
    hush();
    const notes = items.map(({ n }) => draft(n));
    const matches = notes.map(noteRecording);
    const audible = matches.filter((_, i) => notes[i].a > 0);
    const count = (kind: typeof matches[number]['kind']) => audible.filter(match => match.kind === kind).length;
    const approximate = audible.filter(match => match.kind === 'legacy' && match.sample && match.shift).length;
    $('#recording-status').textContent = [
      count('recording') + ' 原样', approximate + ' 近似', count('legacy') - approximate + ' 旧模式',
      count('missing') + ' 缺样',
      notes.length > audible.length ? notes.length - audible.length + ' 静音' : '',
      notes.length > 100 ? '显示前 100 音' : '',
    ].filter(Boolean).join(' · ');
    results.innerHTML = notes.slice(0, 100).map((n, i) => `
      <div><span>${n.t} 刻 · ${esc(voiceName(n.i))} · 力度 ${percent(n.a)}</span>
        <span>${esc(matchLabel(n, matches[i], next[i]))}</span>
        <button type="button" data-preview="${i}" aria-label="试听第 ${i + 1} 音"
          ${n.a === 0 || matches[i].kind === 'missing' ? 'disabled' : ''}>
          ${ic('speaker', 14)}试听
        </button>
        ${matches[i].sample || matches[i].diagnostic
          ? disclosure('recording-detail-' + i, '录音详情',
            `<small>${esc(matches[i].sample ? sampleLabel(matches[i].sample) :
              recordingDiagnostic(matches[i].diagnostic))}</small>`)
          : ''}
      </div>`).join('');
    bindDisclosures(results);
  }
  results.onclick = event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-preview]');
    if (button) void listenNote(draft(items[+button.dataset.preview].n));
  };
  style.onchange = draw;
  level.oninput = () => {
    editVelocity = true;
    draw();
  };
  draw();
}
