import { sampleRoot, selectSample } from '../domain/multisample.ts';
import { keyFor, midi } from '../domain/pitch.ts';
import { voices } from '../domain/catalog.js';
import { defaultVelocity } from '../domain/score.js';
import type { Sample } from '../domain/samples.ts';
import { slotUsage } from '../domain/voice-slots.ts';
import { btn, dlg, esc, modal, tip, tool } from './dom.js';
import { state } from './session.js';
import { update } from './history.js';
import { pause, preview, replaceBank } from './audio.js';
import { cube, voiceName } from './instruments.js';

const midpoint = ([min, max]: [number, number]) => (min + max) / 2;

/** 这首歌用到的录音：每种乐器一行，看来源和授权，试听或删除。换声音在「换音色」。 */
export function samplesDialog() {
  pause();
  const project = state.p;
  const list: Sample[] = project.samples ?? [];
  const used = voices.flatMap((v, i) => {
    const zones = list.filter((s) => s.id === v.id);
    return zones.length ? [{ i, zones }] : [];
  });
  const credit = (zones: Sample[]) =>
    [...new Set(zones.map((s) => (s.source || s.name) + ' · ' + (s.license || '没写授权')))]
      .map((line) => '<small>' + esc(line) + '</small>').join('');
  modal('这首歌用到的录音', used.length
    ? '<ul id="samples">' + used.map(({ i, zones }) =>
        '<li>' + cube(i) + '<div><strong>' + esc(voiceName(i)) + '</strong>' + credit(zones) + '</div>' +
        tool({ 'data-preview': i }, '', { icon: 'speaker', hint: '试听' + voiceName(i) }) +
        tool({ 'data-drop': i }, '', { icon: 'close', hint: '删除' + voiceName(i) + '，换回游戏原声' }) +
        '</li>').join('') + '</ul>'
    : '<p>这首歌还没有用到录音。</p>');
  const root = dlg.querySelector('#samples') as HTMLElement;
  if (!root) return;
  root.onclick = async (e) => {
    const b = (e.target as Element).closest('button[data-preview],button[data-drop]') as HTMLButtonElement;
    if (!b || root.inert) return;
    const i = Number(b.dataset.preview ?? b.dataset.drop);
    const { zones } = used.find((row) => row.i === i);
    if (b.dataset.preview) {
      const sample = selectSample(zones, i, midi(12, i)).sample ?? zones[0];
      const pitch = sampleRoot(sample);
      const { layer } = sample;
      return preview(i, keyFor(pitch, i), {
        pitch,
        velocity: layer ? midpoint(layer.velocity) : defaultVelocity,
        articulation: layer?.articulation ?? 'legacy',
        durationMs: layer?.durationMs && midpoint(layer.durationMs),
      });
    }
    const name = voiceName(i);
    const next = list.filter((s) => s.id !== voices[i].id);
    root.inert = true;
    try {
      // Decode first. A closed dialog must never publish a stale bank.
      await replaceBank(next, () => {
        if (!root.isConnected || !dlg.open || state.p !== project || project.samples !== list) return false;
        update('删除录音', () => (project.samples = next));
        return project.samples === next;
      });
      if (project.samples !== next || state.p !== project) return;
      const { notes } = slotUsage(project.tracks, i);
      samplesDialog();
      tip('已删除「' + name + '」' + (notes ? '，' + notes + ' 个音换回游戏原声' : ''));
    } catch (error) {
      tip(error.message);
    } finally {
      root.inert = false;
    }
  };
}
